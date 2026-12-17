// ekorin check + ekorin cut on gear route A (doc 02 §7, handoff §9): blockers first, then a failing
// check that must not create a cut, then a passing cut v001.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { run } from './main.ts';

const ROOT = resolve(import.meta.dirname, '..', '..');
const APP = join(ROOT, 'examples', 'gear-catalog-vue');
const work = mkdtempSync(join(tmpdir(), 'ekorin-cut-'));
const ws = join(work, 'ws');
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
  const versions = JSON.parse(readFileSync(join(ws, 'film', 'versions.json'), 'utf8'));
  assert.equal(versions.latestVerified, 'v001');
  assert.equal(execFileSync('git', ['-C', ws, 'log', '-1', '--format=%s'], { encoding: 'utf8' }).trim(), 'cut v001');
  assert.equal(execFileSync('git', ['-C', ws, 'status', '--porcelain'], { encoding: 'utf8' }).trim(), '');
  await assert.rejects(fetch('http://localhost:5173'));
});
