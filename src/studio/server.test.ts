// Doc 03 §2-§4: Studio's API on the composition server. Token, origin, save with merge, conflict, events.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { run } from '../cli/main.ts';
import { validateTimeline } from '../compose/timeline.ts';
import { startCompositionServer } from '../compose/server.ts';
import { studioRoutes } from './server.ts';
import { applyAgentOps } from './agent.ts';
import { applyAll } from './core.ts';

const work = mkdtempSync(join(tmpdir(), 'ekorin-studio-'));
const ws = join(work, 'ws');
after(() => rmSync(work, { recursive: true, force: true }));
const STEPS = { format: 'ekorin.steps/1', steps: [{ id: 'open', do: 'goto', value: '/' }, { id: 'search', do: 'fill', target: 'testid=search', value: 'lens' }] };

test('studio API: session token, writes guarded, save merges by id, conflicts write nothing, disk events', async () => {
  assert.equal(await run(['init', 'studio-test', '--dir', ws], { cwd: work, log() {}, error() {} }), 0);
  mkdirSync(join(ws, 'routes', 'route-a'), { recursive: true });
  writeFileSync(join(ws, 'routes', 'route-a', 'steps.json'), JSON.stringify(STEPS));
  assert.equal(await run(['compose', 'route-a'], { cwd: ws, log() {}, error() {} }), 0);
  const ui = join(work, 'ui');
  mkdirSync(ui);
  writeFileSync(join(ui, 'index.html'), '<!doctype html><html><head><title>Studio</title></head><body>ui</body></html>');
  const validate = (tl: never) => validateTimeline(tl, { 'route-a': STEPS as never });
  const studio = studioRoutes({ workspace: ws, uiDir: ui, validate });
  const server = await startCompositionServer({ workspace: ws, devUrl: 'http://127.0.0.1:9', extra: studio.routes });
  const base = server.url;
  const file = join(ws, 'composition', 'timeline.json');
  try {
    assert.equal((await fetch(`${base}/studio/`)).status, 403);
    assert.equal((await fetch(`${base}/studio/?t=nope`, { redirect: 'manual' })).status, 403);
    // As many characters as the token, but more bytes.
    assert.equal((await fetch(`${base}/studio/?t=${'%C3%A9'.repeat(studio.token.length)}`, { redirect: 'manual', signal: AbortSignal.timeout(2000) })).status, 403);
    const login = await fetch(`${base}/studio/?t=${studio.token}`, { redirect: 'manual' });
    assert.equal(login.status, 302);
    assert.equal(login.headers.get('location'), '/studio/');
    const cookie = login.headers.get('set-cookie')!.split(';')[0];
    assert.match(login.headers.get('set-cookie')!, /HttpOnly; SameSite=Strict/);
    const page = await (await fetch(`${base}/studio/`, { headers: { cookie } })).text();
    assert.ok(page.includes(`<meta name="ekorin-token" content="${studio.token}">`));
    assert.equal((await fetch(`${base}/studio/api/state`)).status, 403);
    // No other site may frame Studio, and nothing it sends is guessed to be another type.
    for (const path of ['/studio/', '/studio/api/state', '/studio/missing.js']) {
      const { headers } = await fetch(base + path, { headers: { cookie } });
      assert.equal(headers.get('content-security-policy'), "frame-ancestors 'self'", path);
      assert.equal(headers.get('x-content-type-options'), 'nosniff', path);
    }

    const state = await (await fetch(`${base}/studio/api/state`, { headers: { cookie } })).json();
    assert.deepEqual(state.errors, []);
    const post = (api: string, b: unknown, extra: Record<string, string> = {}) =>
      fetch(`${base}/studio/api/${api}`, { method: 'POST', headers: { cookie, 'x-ekorin-token': studio.token, 'content-type': 'application/json', ...extra }, body: JSON.stringify(b) });
    const edited = applyAll(state.timeline, [{ op: 'add', collection: 'captions', element: { id: 'cap-1', start: 0.5, end: 2, text: 'Find any lens' } }]).timeline;
    // Writes need the header and a same-origin (or no) Origin.
    assert.equal((await fetch(`${base}/studio/api/save`, { method: 'POST', headers: { cookie }, body: JSON.stringify({ base: state.timeline, timeline: edited }) })).status, 403);
    assert.equal((await post('save', { base: state.timeline, timeline: edited }, { origin: 'http://evil.example' })).status, 403);
    assert.deepEqual(await (await post('validate', { timeline: applyAll(edited, [{ op: 'update', id: 'cap-1', set: { end: 0 } }]).timeline })).json(),
      { errors: ['cap-1: start/end must be ordered and inside the video'] });

    const saved = await post('save', { base: state.timeline, timeline: edited });
    assert.equal(saved.status, 200);
    assert.equal((await saved.json()).message, 'studio: add cap-1');
    const git = (...a: string[]) => execFileSync('git', ['-C', ws, ...a], { encoding: 'utf8' }).trim();
    assert.equal(git('log', '-1', '--format=%an|%s'), 'studio|studio: add cap-1');

    // The agent changes another element while Studio is open: an event, and a later save merges it.
    const events = await fetch(`${base}/studio/api/events`, { headers: { cookie } });
    const reader = events.body!.getReader();
    const agent = applyAgentOps(ws, [{ op: 'add', collection: 'captions', element: { id: 'cap-2', start: 2, end: 3, text: 'Agent' } }], validate);
    assert.equal(agent.ok, true);
    let text = '';
    const deadline = Date.now() + 5000;
    while (!text.includes('changed-on-disk') && Date.now() < deadline) text += new TextDecoder().decode((await reader.read()).value);
    assert.match(text, /event: changed-on-disk\ndata: \{"author":"agent","summary":"agent: add cap-2"/);
    await reader.cancel();

    const mine = applyAll(edited, [{ op: 'update', id: 'cap-1', set: { text: 'Any lens' } }]).timeline;
    const merged = await post('save', { base: edited, timeline: mine });
    assert.equal(merged.status, 200);
    const m = await merged.json();
    assert.deepEqual(m.timeline.tracks.captions.map((c: { id: string; text: string }) => [c.id, c.text]), [['cap-1', 'Any lens'], ['cap-2', 'Agent']]);
    assert.equal(m.message, 'studio: edit cap-1 text "Find any lens"→"Any lens"');

    // A file saved half-written is not an event, and Studio goes on: the next valid one is.
    const good = readFileSync(file, 'utf8');
    const later = (await fetch(`${base}/studio/api/events`, { headers: { cookie }, signal: AbortSignal.timeout(8000) })).body!.getReader();
    writeFileSync(file, good.slice(0, 40));
    await new Promise((r) => setTimeout(r, 400));
    writeFileSync(file, good.replace('Any lens', 'By hand'));
    const until = Date.now() + 5000;
    for (text = ''; !text.includes('By hand') && Date.now() < until;) text += new TextDecoder().decode((await later.read()).value);
    assert.match(text, /"author":"disk"/);
    await later.cancel();
    writeFileSync(file, good);

    // Both changed cap-2: 409 with both values, nothing written.
    const before = readFileSync(file, 'utf8');
    applyAgentOps(ws, [{ op: 'update', id: 'cap-2', set: { text: 'Agent v2' } }], validate);
    const disk = readFileSync(file, 'utf8');
    const clash = await post('save', { base: m.timeline, timeline: applyAll(m.timeline, [{ op: 'update', id: 'cap-2', set: { text: 'Studio v2' } }]).timeline });
    assert.equal(clash.status, 409);
    const c = await clash.json();
    assert.deepEqual([c.conflicts[0].id, c.conflicts[0].mine.text, c.conflicts[0].theirs.text], ['cap-2', 'Studio v2', 'Agent v2']);
    assert.equal(readFileSync(file, 'utf8'), disk);
    assert.notEqual(disk, before);
    assert.equal((await post('save', { base: c.disk, timeline: applyAll(c.disk, [{ op: 'update', id: 'cap-2', set: { end: 99 } }]).timeline })).status, 422);
  } finally {
    studio.close();
    await server.close();
  }
});

test('studio API: audio files only from audio/, tools behind the token', async () => {
  mkdirSync(join(ws, 'audio'), { recursive: true });
  writeFileSync(join(ws, 'audio', 'music.mp3'), 'ID3fake');
  writeFileSync(join(ws, 'secret.mp3'), 'no');
  const calls: string[] = [];
  const tools = {
    library: () => ({ audio: [{ src: '../audio/music.mp3', licensed: false }], routes: [], templates: ['intro'] }),
    fragment: (r: string) => { calls.push(`fragment ${r}`); throw new Error(`route ${r} has no evidence`); },
    scene: (t: string, id: string) => { calls.push(`scene ${t} ${id}`); },
    check: async () => ({ ok: true, keyframes: [] }),
    moments: async (t: { scenes: unknown[] }) => [{ id: 'ttl', text: 'One', t: 1, image: `data:${t.scenes.length}`, approved: null }],
    convert: async (id: string) => `converted ${id}`,
    shapes: (id: string, s?: unknown[]) => { calls.push(`shapes ${id} ${s ? s.length : 'read'}`); return { file: {} as never, blocker: null }; },
  };
  const studio = studioRoutes({ workspace: ws, uiDir: join(work, 'ui'), validate: (tl) => (tl.scenes?.some((s) => s.id.includes('/')) ? ['bad scene id'] : []), tools });
  const server = await startCompositionServer({ workspace: ws, devUrl: 'http://127.0.0.1:9', extra: studio.routes });
  try {
    const cookie = (await fetch(`${server.url}/studio/?t=${studio.token}`, { redirect: 'manual' })).headers.get('set-cookie')!.split(';')[0];
    const get = (p: string) => fetch(`${server.url}/studio/api/${p}`, { headers: { cookie } });
    const post = (p: string, body: unknown, token = studio.token) => fetch(`${server.url}/studio/api/${p}`, { method: 'POST', headers: { cookie, 'x-ekorin-token': token, 'content-type': 'application/json' }, body: JSON.stringify(body) });
    const a = await get('audio?src=../audio/music.mp3');
    assert.equal(a.status, 200);
    assert.equal(a.headers.get('content-type'), 'audio/mpeg');
    assert.equal(await a.text(), 'ID3fake');
    for (const src of ['../secret.mp3', '../audio/../secret.mp3', 'C:/x.mp3', '../brief.md']) assert.equal((await get(`audio?src=${encodeURIComponent(src)}`)).status, 404, src);
    assert.equal((await fetch(`${server.url}/studio/api/library`)).status, 403);
    assert.deepEqual((await (await get('library')).json()).templates, ['intro']);
    assert.equal((await post('scene', { template: 'intro', id: 'intro' }, 'bad')).status, 403);
    assert.equal((await post('scene', { template: 'intro', id: 'intro' })).status, 200);
    const f = await post('fragment', { route: 'route-b' });
    assert.equal(f.status, 400);
    assert.match((await f.json()).error, /no evidence/);
    assert.equal((await post('shapes', { id: 'lay-01' })).status, 400, 'shapes is required to write');
    assert.equal((await get('shapes?id=lay-01')).status, 200);
    assert.deepEqual(await (await post('convert', { id: 'lay-01' })).json(), { message: 'converted lay-01' });
    assert.equal((await (await post('moments', { timeline: { scenes: [] } })).json()).moments[0].image, 'data:0');
    assert.equal((await post('moments', { timeline: { scenes: [] } }, 'bad')).status, 403);
    assert.equal((await post('moments', { timeline: { scenes: [{ id: '../x', kind: 'free' }] } })).status, 422);
    const evil = await post('check', { timeline: { scenes: [{ id: '../../x', kind: 'free' }] } });
    assert.equal(evil.status, 422, 'an invalid timeline is never checked');
    assert.deepEqual(calls, ['scene intro intro', 'fragment route-b', 'shapes lay-01 read']);
  } finally {
    studio.close();
    await server.close();
  }
});
