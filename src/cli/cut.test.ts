// ekorin check + ekorin cut on gear route A (doc 02 §7, handoff §9): blockers first, then a failing
// check that must not create a cut, then a passing cut v001. Then doc 03 §6 (E2E 12.4): Studio saves an
// edit, the agent adds a change that does not conflict (and is refused one that does), and cut v002 has both.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join, resolve } from 'node:path';
import { run } from './main.ts';
import { git as filmGit } from './workspace.ts';
import { startCompositionServer } from '../compose/server.ts';
import { studioRoutes } from '../studio/server.ts';
import { applyAll } from '../studio/core.ts';
import { compositionErrors, routeSteps } from './commands/compose.ts';
import { FFMPEG, FFPROBE } from '../tools.ts';

const ROOT = resolve(import.meta.dirname, '..', '..');
const APP = join(ROOT, 'examples', 'gear-catalog-vue');
const work = mkdtempSync(join(tmpdir(), 'ekorin-cut-'));
const ws = join(work, 'projects', 'acme', 'films', 'cut-test'); // inside a project, as in Ekorin's repository
const junction = join(ws, 'target', 'node_modules');
after(() => {
  if (process.platform === 'win32') spawnSync('cmd', ['/c', 'rmdir', junction]);
  else rmSync(junction, { force: true });
  rmSync(work, { recursive: true, force: true });
});

async function cli(...argv: string[]) {
  const out: string[] = [], err: string[] = [];
  const code = await run(argv, { cwd: ws, log: (s) => out.push(s), error: (s) => err.push(s) });
  return { code, out: out.join('\n'), err: err.join('\n') };
}

const STEPS = {
  format: 'ekorin.steps/1',
  steps: [
    { id: 'open', do: 'goto', value: '/' },
    { id: 'all-items', expect: 'text', target: 'testid=result-count', value: '24 items' },
    { id: 'search-lens', do: 'fill', target: 'testid=search', value: 'lens' },
    { id: 'six-lenses', expect: 'text', target: 'testid=result-count', value: '6 items' },
  ],
};

const DECIDED = `video:
  format: "9:16"
  resolution: [1080, 1920]
  fps: 24
  duration_s: null
  language: en
  safe_zone: none
`;

test('check and cut gear route A', async () => {
  execFileSync('node', [join(ROOT, 'scripts', 'export-example.mjs'), 'gear-catalog-vue', join(work, 'repo'), '--route', 'a']);
  execFileSync('git', ['init', '-q', '-b', 'main', work]);
  assert.equal(await run(['init', 'cut-test', '--dir', ws], { cwd: work, log() {}, error() {} }), 0);
  assert.equal((await cli('source', join(work, 'repo'), 'route-a/v1.0', '--dev-command', 'npx vite')).code, 0);
  if (process.platform === 'win32') spawnSync('cmd', ['/c', 'mklink', '/J', junction, join(APP, 'node_modules')]);
  else execFileSync('ln', ['-s', join(APP, 'node_modules'), junction]);
  const route = join(ws, 'routes', 'route-a');
  mkdirSync(route, { recursive: true });
  for (const f of ['api-contract.json', 'seed.json']) cpSync(join(APP, 'contracts', 'route-a', 'v1.0', f), join(route, f));
  writeFileSync(join(route, 'steps.json'), JSON.stringify(STEPS, null, 2));
  assert.equal((await cli('contract', 'approve', 'route-a')).code, 0);
  assert.equal((await cli('compose', 'route-a')).code, 0);

  const tlFile = join(ws, 'composition', 'timeline.json');
  const tl = JSON.parse(readFileSync(tlFile, 'utf8'));
  tl.tracks.captions = [{ id: 'cap-01', start: 0.5, end: 2.5, text: 'Find any lens in a second', important: true }];
  writeFileSync(tlFile, JSON.stringify(tl, null, 2));

  // Blockers: pending brief decisions, no evidence, an important caption without evidence.
  const blocked = await cli('cut');
  assert.equal(blocked.code, 1);
  assert.match(blocked.err, /brief pending: video\.format/);
  assert.match(blocked.err, /route route-a has no evidence/);
  assert.match(blocked.err, /caption cap-01 is important and has no evidence/);

  const briefFile = join(ws, 'brief.md');
  let brief = readFileSync(briefFile, 'utf8').replace(/video:\n(?: {2}.*\n)+/, DECIDED);
  brief = brief.replace('routes: []', 'routes: [route-a]').replace('platforms: null', 'platforms: [youtube]');
  const decisions = ['campaign.platforms', 'video.format', 'video.resolution', 'video.fps', 'video.language', 'video.safe_zone', 'routes', 'style.captions']
    .map((f) => `  ${f}: confirmed`).concat(['video.duration_s', 'style.pace', 'style.camera', 'style.cursor', 'brand.colors', 'brand.logo', 'brand.cta', 'audio.music', 'audio.voice'].map((f) => `  ${f}: delegated`));
  brief = brief.replace('decisions: {}', `decisions:\n${decisions.join('\n')}`).replace('captions: null', 'captions: true');
  writeFileSync(briefFile, brief);
  const v = await cli('verify', 'route-a');
  assert.equal(v.code, 0, v.out + v.err);
  tl.tracks.captions[0].evidence = 'routes/route-a/evidence/verify.json';
  writeFileSync(tlFile, JSON.stringify(tl, null, 2));

  const ok = await cli('check');
  assert.equal(ok.code, 0, ok.out + ok.err);
  assert.match(ok.out, /Safe area: none/);

  // Low-contrast caption: check fails and no cut is created.
  const styles = join(ws, 'composition', 'styles.css');
  const goodStyles = readFileSync(styles, 'utf8');
  writeFileSync(styles, ':root { --caption-bg: #777777; --caption-text: #8a8a8a; }\n');
  const bad = await cli('check');
  assert.equal(bad.code, 1);
  assert.match(bad.out, /contrast caption cap-01/);
  const badCut = await cli('cut');
  assert.equal(badCut.code, 1);
  assert.match(badCut.err, /some checks fail/);
  assert.ok(!existsSync(join(ws, 'film', 'v001')));
  assert.ok(existsSync(join(ws, 'film', 'last-failed-checks')));
  writeFileSync(styles, goodStyles);

  // Music: a licensed tone from 0.5 s, mixed into the cut.
  spawnSync(FFMPEG, ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=5', join(ws, 'audio', 'tone.wav')]);
  const licenses = join(ws, 'audio', 'LICENSES.md');
  writeFileSync(licenses, readFileSync(licenses, 'utf8') + '| tone.wav | generated by the test | CC0 |\n');
  tl.tracks.audio = [{ id: 'aud-1', src: '../audio/tone.wav', start: 0.5, in: 0, out: 3, gain: -3, fadeIn: 0.2, fadeOut: 0.3 }];
  // Free scene: a text scene at the end. Its body is a claim, so nothing renders until it has evidence.
  assert.equal((await cli('scene', 'new', 'text', 'claim')).code, 0);
  assert.match((await cli('scene', 'new', 'text', 'claim')).err, /already exists/);
  tl.video.duration = 5;
  tl.scenes[0].end = 3.5;
  tl.scenes.push({ id: 'claim', kind: 'free', start: 3.5, end: 5 });
  writeFileSync(tlFile, JSON.stringify(tl, null, 2));
  const noEvidence = await cli('check');
  assert.equal(noEvidence.code, 1);
  assert.match(noEvidence.err, /body claims functionality and has no data-evidence/);
  const sceneHtml = join(ws, 'composition', 'scenes', 'claim.html');
  writeFileSync(sceneHtml, readFileSync(sceneHtml, 'utf8').replace('data-evidence=""', 'data-evidence="routes/route-a/evidence/verify.json"'));
  // Layer: the first catalog card enters from below, is converted to shapes (fidelity guard) and edited.
  tl.tracks.layers = [{ id: 'count', scene: 'sc-01', source: '[data-testid="gear-g-001"]', mode: 'live',
    keyframes: [{ t: 0.3, x: 20, y: -260, scale: 1.3, opacity: 0 }, { t: 0.8, x: 20, y: -300, scale: 1.3, opacity: 1, ease: 'outQuint' }] }];
  writeFileSync(tlFile, JSON.stringify(tl, null, 2));
  const conv = await cli('layer', 'convert', 'count');
  assert.equal(conv.code, 0, conv.out + conv.err);
  assert.match((await cli('layer', 'convert', 'count')).err, /already a shape/);
  tl.tracks.layers[0].mode = 'shape';
  const shapePath = join(ws, 'composition', 'shapes', 'count.json');
  const shape = JSON.parse(readFileSync(shapePath, 'utf8'));
  assert.ok(shape.ssim >= 0.99, conv.out);
  assert.ok(Number(conv.out.match(/live clone SSIM ([\d.]+)/)![1]) >= 0.99, conv.out);
  assert.equal(shape.origin.source, '[data-testid="gear-g-001"]');
  assert.ok(shape.shapes.length > 2, 'a card has several shapes');
  const first = shape.shapes.findIndex((s: { type: string }) => s.type === 'text');
  const was = shape.shapes[first].text;
  shape.shapes[first] = { ...shape.shapes[first], fill: '#c00000', text: 'Edited' };
  writeFileSync(shapePath, JSON.stringify(shape, null, 2));
  const changed = await cli('cut');
  assert.equal(changed.code, 1);
  assert.ok(changed.err.includes(`layer count content-changed (text "${was}" -> text "Edited")`), changed.err);
  tl.tracks.layers[0].confirmed = 'Illustrative count, not a product claim';
  writeFileSync(tlFile, JSON.stringify(tl, null, 2));

  const c = await cli('cut', '--workers', '3');
  assert.equal(c.code, 0, c.out + c.err);
  const dir = join(ws, 'film', 'v001');
  for (const f of ['film.mp4', 'frames.sha256', 'report.json', 'storyboard.md', 'source/brief.md', 'source/composition/timeline.json', 'source/routes/route-a/evidence/verify.json'])
    assert.ok(existsSync(join(dir, f)), f);
  const report = JSON.parse(readFileSync(join(dir, 'report.json'), 'utf8'));
  assert.equal(report.format, 'ekorin.report/1');
  assert.equal(report.evidence[0].simulated, true);
  assert.ok(report.checks.keyframes.length >= 3);
  assert.equal(readFileSync(join(dir, 'frames.sha256'), 'utf8').trim().split('\n').length, Math.round(tl.video.fps * tl.video.duration));
  assert.deepEqual(report.audio.map((a: { id: string; file: string }) => [a.id, a.file]), [['aud-1', 'audio/tone.wav']]);
  assert.ok(existsSync(join(dir, 'source', 'audio', 'tone.wav')));
  assert.ok(existsSync(join(dir, 'source', 'composition', 'scenes', 'claim.html')));
  assert.ok(existsSync(join(dir, 'source', 'composition', 'shapes', 'count.json')));
  assert.equal(report.layers[0].confirmed, 'Illustrative count, not a product claim');
  assert.equal(report.layers[0].contentChanged.length, 1);
  assert.ok(report.layers[0].ssim >= 0.99);
  // The card at rest covers the search field when the action types in it: a warning, not a blocker.
  const search = report.checks.keyframes.find((k: { reason: string }) => k.reason === 'act-01 (search-lens)');
  assert.deepEqual(search.checks.filter((c: { check: string }) => c.check === 'occlusion').map((c: { measured: string; result: string }) => [c.measured, c.result]),
    [['covers [data-testid="search"] just before the action', 'warn']]);
  const card = report.checks.keyframes.find((k: { reason: string }) => k.reason === 'layer count at rest');
  assert.ok(card.checks.some((c: { target: string; check: string; result: string }) => c.target === 'layer count "Edited"' && c.check === 'contrast' && c.result === 'pass'));
  const free = report.checks.keyframes.find((k: { reason: string }) => k.reason === 'free scene claim');
  assert.equal(free.t, 4.25);
  assert.deepEqual([...new Set(free.checks.map((x: { target: string }) => x.target))], ['[data-text="title"]', '[data-text="body"]']);
  assert.ok(free.checks.every((x: { result: string }) => x.result === 'pass'), JSON.stringify(free.checks));
  assert.match(readFileSync(join(dir, 'storyboard.md'), 'utf8'), /## Scene claim \(free, 3\.5-5 s\)/);
  const streams = spawnSync(FFPROBE, ['-v', 'error', '-show_entries', 'stream=codec_type', '-of', 'csv=p=0', join(dir, 'film.mp4')], { encoding: 'utf8' }).stdout.trim().split(/\r?\n/);
  assert.deepEqual(streams, ['video', 'audio']);
  const versions = JSON.parse(readFileSync(join(ws, 'film', 'versions.json'), 'utf8'));
  assert.equal(versions.latestVerified, 'v001');
  assert.equal(filmGit(ws, ['log', '-1', '--format=%s']).trim(), 'cut v001');
  assert.equal(filmGit(ws, ['status', '--porcelain']).trim(), '');
  // Nothing versioned with the film, the cut's report included, names a folder of this machine.
  for (const f of filmGit(ws, ['ls-files']).trim().split('\n'))
    assert.ok(!readFileSync(join(ws, f)).includes(basename(work)), f);
  await assert.rejects(fetch('http://localhost:5173'));
});

test('E2E 12.4: Studio and the agent edit the same film, cut v002 has both edits', async () => {
  const tlFile = join(ws, 'composition', 'timeline.json');
  const base = JSON.parse(readFileSync(tlFile, 'utf8'));
  const git = (...a: string[]) => filmGit(ws, a).trim();

  // Studio: the same save the UI makes (POST /studio/api/save), a caption's text and a new camera key.
  const studio = studioRoutes({ workspace: ws, uiDir: work, validate: (t) => compositionErrors(ws, t, routeSteps(ws, t)) });
  const server = await startCompositionServer({ workspace: ws, devUrl: 'http://127.0.0.1:9', extra: studio.routes });
  try {
    const cookie = (await fetch(`${server.url}/studio/?t=${studio.token}`, { redirect: 'manual' })).headers.get('set-cookie')!.split(';')[0];
    const mine = applyAll(base, [
      { op: 'update', id: 'cap-01', set: { text: 'Find any lens in one second' } },
      { op: 'add', collection: 'camera', element: { id: 'cam-02', t: 1.5, x: 0.5, y: 0.45, zoom: 1, ease: 'inOutCubic' } },
    ]).timeline;
    const r = await fetch(`${server.url}/studio/api/save`, { method: 'POST', headers: { cookie, 'x-ekorin-token': studio.token, 'content-type': 'application/json' }, body: JSON.stringify({ base, timeline: mine }) });
    assert.equal(r.status, 200, await r.clone().text());
  } finally {
    studio.close();
    await server.close();
  }
  assert.equal(git('log', '-1', '--format=%an'), 'studio');

  // The agent sees what Studio changed, is refused a change to the same caption, and adds another one.
  assert.match((await cli('compose', 'diff', '--since-agent')).out, /cap-01/);
  const ops = join(work, 'agent-ops.json');
  writeFileSync(ops, JSON.stringify([{ op: 'update', id: 'cap-01', set: { text: 'Lenses, instantly' } }]));
  const refused = await cli('compose', 'apply', ops);
  assert.equal(refused.code, 3, refused.out + refused.err);
  assert.match(refused.err, /cap-01/);
  assert.equal(JSON.parse(readFileSync(tlFile, 'utf8')).tracks.captions[0].text, 'Find any lens in one second');
  writeFileSync(ops, JSON.stringify([{ op: 'add', collection: 'captions', element: { id: 'cap-02', start: 2.6, end: 3.4, text: 'Six lenses, found' } }]));
  const added = await cli('compose', 'apply', ops);
  assert.equal(added.code, 0, added.out + added.err);
  assert.equal(git('log', '-1', '--format=%an'), 'agent');

  const c = await cli('cut', '--workers', '3');
  assert.equal(c.code, 0, c.out + c.err);
  const cut = JSON.parse(readFileSync(join(ws, 'film', 'v002', 'source', 'composition', 'timeline.json'), 'utf8'));
  assert.deepEqual(cut.tracks.captions.map((x: { id: string; text: string }) => [x.id, x.text]), [['cap-01', 'Find any lens in one second'], ['cap-02', 'Six lenses, found']]);
  assert.deepEqual(cut.tracks.camera.find((k: { id: string }) => k.id === 'cam-02'), { id: 'cam-02', t: 1.5, x: 0.5, y: 0.45, zoom: 1, ease: 'inOutCubic' });
  assert.equal(JSON.parse(readFileSync(join(ws, 'film', 'versions.json'), 'utf8')).latestVerified, 'v002');
  // Ekorin's Git would take the last cut, with its MP4 and no captures, and the story of both.
  const seen = execFileSync('git', ['-C', ws, 'ls-files', '-o', '--exclude-standard'], { encoding: 'utf8' }).trim().split('\n');
  assert.deepEqual([...new Set(seen.filter((f) => f.startsWith('film/')).map((f) => f.split('/').slice(0, 3).join('/')))].sort(),
    ['film/v002/film.mp4', 'film/v002/frames.sha256', 'film/v002/report.json', 'film/v002/source', 'film/v002/storyboard.md', 'film/versions.json']);
  assert.ok(!seen.some((f) => /^(target|\.history)\//.test(f)));
  assert.match(readFileSync(join(ws, 'HISTORY.md'), 'utf8'), /## v001 [\s\S]*## v002 [\s\S]*- studio: [\s\S]*- agent: add cap-02/);
});
