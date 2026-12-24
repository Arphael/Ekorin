// ekorin compose --template on the real gear app: its pieces measured, the brief's brand in the film.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { FFMPEG, chromium } from '../tools.ts';
import { parseBrief } from '../brief/brief.ts';
import { run } from '../cli/main.ts';
import { startDevServer, stopDevServer } from '../cli/devserver.ts';
import { startCompositionServer } from './server.ts';

const ROOT = resolve(import.meta.dirname, '..', '..');
const APP = join(ROOT, 'examples', 'gear-catalog-vue');
const work = mkdtempSync(join(tmpdir(), 'ekorin-story-'));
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
    { id: 'open-detail', do: 'click', target: 'testid=gear-g-007' },
    { id: 'add', do: 'click', target: 'testid=add-to-selection' },
    { id: 'name', do: 'fill', target: 'testid=selection-name', value: 'Street kit' },
    { id: 'save', do: 'click', target: 'testid=save-selection' },
    { id: 'saved-url', expect: 'url', value: '/selections/sel-101$' },
    { id: 'reload', do: 'reload' },
    { id: 'still-saved', expect: 'text', target: 'testid=saved-name', value: 'Street kit' },
  ],
};

test('compose --template: a story becomes a film with the brand of the brief, and a mistake changes nothing', async () => {
  execFileSync('node', [join(ROOT, 'scripts', 'export-example.mjs'), 'gear-catalog-vue', join(work, 'repo'), '--route', 'a']);
  assert.equal(await run(['init', 'compose-test', '--dir', ws], { cwd: work, log() {}, error() {} }), 0);
  assert.equal((await cli('source', join(work, 'repo'), 'route-a/v1.0', '--dev-command', 'npx vite')).code, 0);
  if (process.platform === 'win32') spawnSync('cmd', ['/c', 'mklink', '/J', junction, join(APP, 'node_modules')]);
  else execFileSync('ln', ['-s', join(APP, 'node_modules'), junction]);
  const route = join(ws, 'routes', 'route-a');
  mkdirSync(route, { recursive: true });
  for (const f of ['api-contract.json', 'seed.json']) cpSync(join(APP, 'contracts', 'route-a', 'v1.0', f), join(route, f));
  writeFileSync(join(route, 'steps.json'), JSON.stringify(STEPS, null, 2));

  assert.equal((await cli('contract', 'approve', 'route-a')).code, 0);
  assert.equal((await cli('compose', 'route-a')).code, 0);
  const comp = join(ws, 'composition'), file = join(comp, 'timeline.json'), before = readFileSync(file, 'utf8'), briefFile = join(ws, 'brief.md');
  const story = { format: 'ekorin.story/1', route: 'route-a', look: 'dark', opening: { title: 'Your kit.' },
    moments: [{ title: 'Find it.', after: 'six-lenses', piece: 'testid=gear-g-007' }], closing: { title: 'Gear Catalog' } };
  const spotlight = () => cli('compose', 'route-a', '--template', 'spotlight', '--force');
  writeFileSync(briefFile, readFileSync(briefFile, 'utf8').replace(/^( {2}format:) \S+/m, '$1 "16:9"'));
  assert.match((await cli('compose', 'route-a', '--template', 'nope', '--force')).err, /launch, spotlight, steps/);
  assert.match((await spotlight()).err, /missing composition\/story\.json/);
  const tell = (s: object) => writeFileSync(join(comp, 'story.json'), JSON.stringify(s));
  tell({ ...story, moments: [{ ...story.moments[0], after: 'nope' }] });
  assert.match((await spotlight()).err, /has no step "nope"/);
  tell({ ...story, moments: [{ ...story.moments[0], piece: '.missing' }] });
  assert.match((await spotlight()).err, /moment-1: \.missing is not in the app at that moment/);
  assert.equal(readFileSync(file, 'utf8'), before, 'the film from before is still there');

  tell(story);
  for (const d of ['assets', 'audio']) mkdirSync(join(ws, d), { recursive: true });
  writeFileSync(join(ws, 'assets', 'logo.svg'), '<svg xmlns="http://www.w3.org/2000/svg" width="200" height="100"><rect width="200" height="100" fill="#ff0000"/></svg>');
  execFileSync(FFMPEG, ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'sine=duration=30', join(ws, 'audio', 'theme.wav')]);
  execFileSync(FFMPEG, ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'sine=duration=6', join(ws, 'audio', 'voice.wav')]);
  writeFileSync(briefFile, readFileSync(briefFile, 'utf8').replace(/^( {2}logo:) \S+/m, '$1 assets/logo.svg').replace(/^( {2}music:) \S+/m, '$1 audio/theme.wav')
    .replace(/^( {2}voice:) \S+/m, '$1 audio/voice.wav').replace(/^( {2}camera:) \S+/m, '$1 guided-zoom')
    .replace(/^( {2}cta:) \S+/m, '$1 Try it').replace(/^( {2}cursor:) \S+/m, '$1 visible').replace(/^decisions: \{\}/m, 'decisions: { style.cursor: confirmed, style.camera: confirmed }'));
  assert.match((await spotlight()).err, /no row in audio\/LICENSES\.md/);
  writeFileSync(join(ws, 'audio', 'LICENSES.md'), '| File | Origin | License |\n| --- | --- | --- |\n| theme.wav | generated | own |\n');
  assert.match((await spotlight()).err, /audio\.voice: audio\/voice\.wav has no row/);
  writeFileSync(join(ws, 'audio', 'LICENSES.md'), '| File | Origin | License |\n| --- | --- | --- |\n| theme.wav | generated | own |\n| voice.wav | generated | own |\n');
  const made = await spotlight();
  assert.equal(made.code, 0, made.err);
  assert.match(made.out, /style\.cursor/);
  assert.match(made.out, /style\.camera/);
  const tl = JSON.parse(readFileSync(file, 'utf8')), d = tl.video.duration;
  assert.deepEqual([tl.tracks.captions.at(-1).text, tl.tracks.audio[0].src, tl.tracks.audio[0].out], ['Try it', '../audio/theme.wav', d]);
  assert.deepEqual([tl.tracks.audio[1].src, tl.tracks.audio[1].out], ['../audio/voice.wav', 6]);

  // The same story in another frame: a sibling film, composed again, and this one as it was.
  const mine = ['composition/timeline.json', 'brief.md'].map((f) => readFileSync(join(ws, f), 'utf8'));
  const other = await cli('variant', 'square', '--format', '1:1', '--platforms', 'linkedin');
  const square = join(work, 'square');
  assert.equal(other.code, 0, other.err + other.out);
  const its = JSON.parse(readFileSync(join(square, 'composition', 'timeline.json'), 'utf8'));
  assert.deepEqual([its.video.width, its.video.height, its.video.duration], [1080, 1080, d]);
  assert.deepEqual(its.tracks.captions.map((c: { text: string }) => c.text), tl.tracks.captions.map((c: { text: string }) => c.text));
  const wants = parseBrief(readFileSync(join(square, 'brief.md'), 'utf8')).data as any;
  assert.deepEqual([wants.video.format, wants.video.resolution, wants.campaign.platforms, wants.decisions['video.format'], wants.decisions['campaign.platforms']], ['1:1', [1080, 1080], ['linkedin'], 'pending', 'pending']);
  assert.deepEqual(['composition/timeline.json', 'brief.md'].map((f) => readFileSync(join(ws, f), 'utf8')), mine);

  // The logo is drawn, as tall as it says, in the first frame that shows it.
  const dev = await startDevServer(join(ws, 'target'), 'npx vite', 'http://localhost:5173');
  const server = await startCompositionServer({ workspace: ws, devUrl: 'http://localhost:5173' }), browser = await chromium.launch();
  try {
    const page = await browser.newPage({ viewport: { width: tl.video.width, height: tl.video.height } });
    await page.goto(`${server.url}/__ekorin/composition/index.html`);
    await page.waitForFunction(() => (window as any).__ekc);
    await page.evaluate((t) => (window as any).__ekc.seek(t), d - 0.2);
    const logo = tl.tracks.captions.find((c: { id: string }) => c.id === 'logo'), img = page.locator('[data-caption="logo"] img');
    assert.equal(await img.getAttribute('alt'), 'Gear Catalog');
    const box = (await img.boundingBox())!, tall = logo.size * Math.min(tl.video.width, tl.video.height);
    assert.ok(Math.abs(box.height - tall) < tall * 0.03 && Math.abs(box.width - 2 * box.height) < 2, JSON.stringify(box));
  } finally {
    await browser.close(); await server.close(); stopDevServer(dev);
  }
});
