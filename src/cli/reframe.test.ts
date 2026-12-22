// A new format in the brief invalidates the framing of the composition (doc 02 §2.3, deferred-cli).
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { run } from './main.ts';
import { formatProblem, reframe } from '../compose/reframe.ts';
import type { Timeline } from '../compose/timeline.ts';

const ROOT = resolve(import.meta.dirname, '..', '..');
const work = mkdtempSync(join(tmpdir(), 'ekorin-reframe-'));
after(() => rmSync(work, { recursive: true, force: true }));

const tl = (): Timeline => ({
  schema: 'ekorin.timeline/1', video: { width: 1080, height: 1920, fps: 30, duration: 10 }, projection: { viewport: [540, 960], scale: 2 },
  scenes: [{ id: 'sc-01', kind: 'product', start: 0, end: 5, route: 'a', fromStep: 's' },
    { id: 'sc-02', kind: 'product', start: 5, end: 8, route: 'a', fromStep: 's', stage: { background: '#111' } }, { id: 'outro', kind: 'free', start: 8, end: 10 }],
  tracks: { camera: [{ id: 'cam-1', t: 0, x: 0.2, y: 0.3, zoom: 2, ease: 'linear' }, { id: 'cam-2', t: 3, x: 0.7, y: 0.6, zoom: 1.5, ease: 'cinematic' }], cursor: [], actions: [],
    captions: [{ id: 'cap-1', start: 0, end: 2, text: 'Hi' }, { id: 'cap-2', start: 5, end: 7, text: 'Big', style: 'title', x: 0.5, y: 0.2, size: 0.1 }], audio: [],
    layers: [{ id: 'lay-1', scene: 'sc-01', source: '#a', mode: 'live', keyframes: [{ t: 1, x: 0, y: -40, scale: 1.1 }] },
      { id: 'lay-2', scene: 'sc-02', source: '#b', mode: 'live', keyframes: [{ t: 5, x: 540, y: 480, scale: 2 }, { t: 6 }] }] },
});

test('formatProblem compares the shape, not the size', () => {
  assert.equal(formatProblem(tl(), '9:16'), null);
  assert.equal(formatProblem({ ...tl(), video: { ...tl().video, width: 720, height: 1280 } }, '9:16'), null);
  assert.equal(formatProblem(tl(), null), null);
  assert.match(formatProblem(tl(), '16:9')!, /16:9.*1080x1920.*compose reframe/s);
});

test('reframe keeps times and texts, and resets what was framed', () => {
  const r = reframe(tl(), [1920, 1080]), t = r.timeline;
  assert.deepEqual([t.video.width, t.video.height, t.projection.viewport], [1920, 1080, [960, 540]]);
  assert.deepEqual(t.tracks.camera, [{ id: 'cam-1', t: 0, x: 0.5, y: 0.5, zoom: 1, ease: 'linear' }, { id: 'cam-2', t: 3, x: 0.5, y: 0.5, zoom: 1, ease: 'cinematic' }]);
  assert.deepEqual(t.tracks.captions, tl().tracks.captions);
  assert.deepEqual(t.scenes, tl().scenes);
  // Over the app a piece is offset from its element; on a stage it has a place in the frame.
  assert.deepEqual(t.tracks.layers![0].keyframes, [{ t: 1, x: 0, y: -22.5, scale: 1.1 }]);
  assert.deepEqual(t.tracks.layers![1].keyframes, [{ t: 5, x: 960, y: 270, scale: 1.125 }, { t: 6, scale: 0.5625 }]);
  assert.deepEqual(r.review, ['camera: cam-1, cam-2', 'layers: lay-1, lay-2', 'titles: cap-2', 'free scenes: outro']);
});

test('the commands refuse a composition framed for another format until it is reframed and decided', async () => {
  const ws = join(work, 'ws'), repo = join(work, 'repo');
  const cli = async (...argv: string[]) => { const out: string[] = []; const code = await run(argv, { cwd: ws, log: (s) => out.push(s), error: (s) => out.push(s) }); return { code, out: out.join('\n') }; };
  execFileSync('node', [join(ROOT, 'scripts', 'export-example.mjs'), 'gear-catalog-vue', repo, '--route', 'a']);
  assert.equal(await run(['init', 'reframe', '--dir', ws], { cwd: work, log() {}, error() {} }), 0);
  await cli('source', repo, 'route-a/v1.0');
  mkdirSync(join(ws, 'routes', 'route-a'), { recursive: true });
  cpSync(join(ROOT, 'examples', 'gear-catalog-vue', 'contracts', 'route-a', 'v1.0'), join(ws, 'routes', 'route-a'), { recursive: true });
  await cli('contract', 'approve', 'route-a');
  const brief = join(ws, 'brief.md'), file = join(ws, 'composition', 'timeline.json');
  const set = (a: string, b: string) => { const s = readFileSync(brief, 'utf8'); assert.ok(s.includes(a), a); writeFileSync(brief, s.replace(a, b)); };
  set('  format: null ', '  format: "9:16" ');
  set('decisions: {}', 'decisions:\n  style.camera: confirmed');
  set('  camera: null ', '  camera: static ');
  assert.equal((await cli('compose', 'route-a')).code, 0);
  assert.match((await cli('compose', 'reframe')).out, /already/);

  set('"9:16"', '"16:9"');
  for (const c of [['check'], ['preview'], ['cut']]) assert.match((await cli(...c)).out, /compose reframe/, c[0]);

  // An edit that is not committed would be mixed with the reframing.
  const saved = readFileSync(file, 'utf8');
  const edited = JSON.parse(saved);
  edited.tracks.camera[0].zoom = 2;
  writeFileSync(file, JSON.stringify(edited));
  assert.match((await cli('compose', 'reframe')).out, /not committed/);
  writeFileSync(file, saved);

  // A resolution left from the old format is the user's to correct.
  set('  resolution: null ', '  resolution: [1080, 1920] ');
  assert.match((await cli('compose', 'reframe')).out, /video\.resolution/);
  set('  resolution: [1080, 1920] ', '  resolution: null ');

  const r = await cli('compose', 'reframe');
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /camera: cam-01/);
  assert.deepEqual([JSON.parse(readFileSync(file, 'utf8')).video.width, JSON.parse(readFileSync(file, 'utf8')).video.height], [1920, 1080]);
  assert.match(readFileSync(brief, 'utf8'), /style\.camera: pending/);
  assert.match((await cli('brief', 'check')).out, /style\.camera/);
  assert.equal(execFileSync('git', ['-C', ws, 'log', '-1', '--format=%s'], { encoding: 'utf8' }).trim(), 'compose reframe 1080x1920 -> 1920x1080');
  assert.doesNotMatch((await cli('cut')).out, /compose reframe/);
});
