// ekorin kit and the refusals of ekorin variant, on a film with a synthetic cut (no app is needed).
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { run } from './main.ts';
import { git } from './workspace.ts';
import { FFMPEG, FFPROBE } from '../tools.ts';

const work = mkdtempSync(join(tmpdir(), 'ekorin-kit-')), ws = join(work, 'projects', 'acme', 'films', 'launch');
after(() => rmSync(work, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
async function cli(...argv: string[]) {
  const out: string[] = [];
  const code = await run(argv, { cwd: ws, log: (s) => out.push(s), error: (s) => out.push(s) });
  return { code, out: out.join('\n') };
}
const put = (file: string, text: string) => { mkdirSync(join(ws, file, '..'), { recursive: true }); writeFileSync(join(ws, file), text); };
const probe = (file: string, entries: string) => execFileSync(FFPROBE, ['-v', 'error', '-show_entries', entries, '-of', 'csv=p=0', file], { encoding: 'utf8' }).trim().split(/\r?\n/);
const title = (id: string, start: number, end: number, text: string, o = {}) => ({ id, start, end, text, style: 'title', x: 0.5, y: 0.4, size: 0.12, ...o });

test('ekorin kit: the pieces of the last cut', async () => {
  assert.equal(await run(['init', 'launch', '--dir', ws], { cwd: work, log() {}, error() {} }), 0);
  assert.match((await cli('kit')).out, /no cut/);
  const cut = 'film/v001', src = `${cut}/source`;
  put(`${src}/composition/timeline.json`, JSON.stringify({ video: { width: 320, height: 180, fps: 10, duration: 12 }, tracks: { layers: [], audio: [],
    captions: [title('opening', 0, 4, 'Hello'), title('moment-1-title', 4, 9, 'Find it.', { proof: 'act-01' }), title('brand', 9, 12, 'Gear')] } }));
  put(`${src}/brief.md`, readFileSync(join(ws, 'brief.md'), 'utf8').replace(/^( {2}platforms:) \S+/m, '$1 [x]'));
  put(`${src}/routes/route-a/evidence/verify.json`, JSON.stringify({ ok: true, steps: [{ id: 'found', ok: true }, { id: 'broken', ok: false }] }));
  put('film/versions.json', JSON.stringify({ cuts: [], latestVerified: 'v001' }));
  execFileSync(FFMPEG, ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc=size=320x180:rate=10:duration=12', '-f', 'lavfi', '-i', 'sine=duration=12', '-pix_fmt', 'yuv420p', join(ws, cut, 'film.mp4')]);

  // Without copy.md it leaves one to be written.
  const first = await cli('kit'), kit = join(ws, cut, 'kit');
  assert.equal(first.code, 0, first.out);
  assert.match(first.out, /copy\.md.*to be written/);
  assert.match(readFileSync(join(ws, 'copy.md'), 'utf8'), /^## x$/m);
  assert.deepEqual(readdirSync(kit).sort(), ['01-opening.png', '02-moment-1.png', '03-brand.png', 'captions.srt', 'captions.vtt', 'cover.png', 'loop.mp4']);
  for (const f of ['cover.png', '01-opening.png']) assert.deepEqual(probe(join(kit, f), 'stream=width,height'), ['320,180'], f);
  assert.ok(readFileSync(join(kit, 'cover.png')).equals(readFileSync(join(kit, '02-moment-1.png'))));
  assert.match(readFileSync(join(kit, 'captions.srt'), 'utf8'), /^1\n00:00:00,000 --> 00:00:04,000\nHello\n/);
  assert.deepEqual(probe(join(kit, 'loop.mp4'), 'stream=codec_type'), ['video'], 'without sound');
  const seconds = Number(probe(join(kit, 'loop.mp4'), 'format=duration')[0]);
  assert.ok(seconds >= 6 && seconds <= 10, String(seconds));

  // A claim that nothing shows stops it, and the kit of before stays.
  const copy = (claim: string) => put('copy.md', `## x\nFind it fast.\n\nClaims:\n- "Find it" -> route-a#${claim}\n`);
  copy('broken');
  const bad = await cli('kit');
  assert.equal(bad.code, 1);
  assert.match(bad.out, /x: route-a has no verified step "broken"/);
  assert.ok(existsSync(join(kit, 'cover.png')) && !existsSync(join(kit, 'copy.md')));
  copy('found');
  const good = await cli('kit');
  assert.equal(good.code, 0, good.out);
  assert.equal(readFileSync(join(kit, 'copy.md'), 'utf8'), readFileSync(join(ws, 'copy.md'), 'utf8'));
  assert.ok(git(ws, ['ls-files']).includes('film/v001/kit/captions.vtt'));

  // What is said and not written in the subtitles.
  const cutBrief = readFileSync(join(ws, src, 'brief.md'), 'utf8');
  assert.doesNotMatch(good.out, /audio\.voice/);
  put(`${src}/brief.md`, cutBrief.replace(/^( {2}voice:) \S+/m, '$1 audio/voice.mp3'));
  assert.match((await cli('kit')).out, /audio\.voice.*subtitles/);

  // ekorin pack takes it along.
  assert.equal((await cli('pack')).code, 0);
  const list = execFileSync(join(process.env.SystemRoot!, 'System32', 'tar.exe'), ['-tf', join(work, 'projects', 'acme', 'acme-launch-v001.zip')], { encoding: 'utf8' });
  for (const f of ['cover.png', 'loop.mp4', 'captions.srt', 'copy.md']) assert.ok(list.includes(`film/v001/kit/${f}`), f);
});

test('ekorin variant: what it needs', async () => {
  const has = async (want: RegExp, ...argv: string[]) => { const r = await cli('variant', ...argv); assert.equal(r.code, 1); assert.match(r.out, want); };
  await has(/usage: ekorin variant/, 'square');
  await has(/usage: ekorin variant/, '--format', '1:1');
  await has(/--format: one of/, 'square', '--format', '3:2');
  await has(/lowercase/, '../square', '--format', '1:1');
  await has(/--platforms: .*mastodon/, 'square', '--format', '1:1', '--platforms', 'x,mastodon');
  await has(/composition\/story\.json/, 'square', '--format', '1:1');
  put('composition/story.json', '{ "route": "route-a" }');
  await has(/--template/, 'square', '--format', '1:1');
  await has(/already exists/, 'launch', '--format', '1:1', '--template', 'launch');
  assert.deepEqual(readdirSync(join(ws, '..')), ['launch'], 'nothing is left behind');
});
