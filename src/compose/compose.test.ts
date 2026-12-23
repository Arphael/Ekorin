// Projection + composition + render on gear route A (decisions of 2026-12-16): the real app from
// target/ behind the Ekorin server, API answered by the approved contract, verified steps replayed.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { FFPROBE, chromium } from '../tools.ts';
import { run } from '../cli/main.ts';
import { startDevServer, stopDevServer } from '../cli/devserver.ts';
import { startCompositionServer } from './server.ts';

const ROOT = resolve(import.meta.dirname, '..', '..');
const APP = join(ROOT, 'examples', 'gear-catalog-vue');
const work = mkdtempSync(join(tmpdir(), 'ekorin-compose-'));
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

test('compose, seek and render gear route A', async () => {
  execFileSync('node', [join(ROOT, 'scripts', 'export-example.mjs'), 'gear-catalog-vue', join(work, 'repo'), '--route', 'a']);
  assert.equal(await run(['init', 'compose-test', '--dir', ws], { cwd: work, log() {}, error() {} }), 0);
  assert.equal((await cli('source', join(work, 'repo'), 'route-a/v1.0', '--dev-command', 'npx vite')).code, 0);
  if (process.platform === 'win32') spawnSync('cmd', ['/c', 'mklink', '/J', junction, join(APP, 'node_modules')]);
  else execFileSync('ln', ['-s', join(APP, 'node_modules'), junction]);
  const route = join(ws, 'routes', 'route-a');
  mkdirSync(route, { recursive: true });
  for (const f of ['api-contract.json', 'seed.json']) cpSync(join(APP, 'contracts', 'route-a', 'v1.0', f), join(route, f));
  writeFileSync(join(route, 'steps.json'), JSON.stringify(STEPS, null, 2));

  assert.match((await cli('render', '--preview')).err, /no composition yet/);
  const compose = await cli('compose', 'route-a');
  assert.equal(compose.code, 0, compose.err);
  const timeline = JSON.parse(readFileSync(join(ws, 'composition', 'timeline.json'), 'utf8'));
  assert.equal(timeline.video.duration, 11);
  assert.equal(timeline.tracks.actions.length, 6);
  for (const f of ['index.html', 'styles.css']) assert.ok(existsSync(join(ws, 'composition', f)), f);
  assert.match((await cli('compose', 'route-a')).err, /already exists/);
  assert.match((await cli('render', '--preview')).err, /not approved/);
  assert.equal((await cli('contract', 'approve', 'route-a')).code, 0);
  assert.match((await cli('render')).err, /--preview/);

  // Seek in a normal browser: forward to the end, then back into the middle (replay from the start).
  const dev = await startDevServer(join(ws, 'target'), 'npx vite', 'http://localhost:5173');
  const server = await startCompositionServer({ workspace: ws, devUrl: 'http://localhost:5173' });
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ viewport: { width: 1080, height: 1920 } });
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(`${server.url}/__ekorin/composition/index.html`);
    await page.waitForFunction(() => (window as any).__ekc);
    await page.evaluate(() => (window as any).__ekc.init);
    const app = page.frameLocator('#projection');

    await page.evaluate(() => (window as any).__ekc.seek(10.5));
    assert.match(page.frame({ url: /selections/ })!.url(), /\/selections\/sel-101$/);
    assert.equal((await app.getByTestId('saved-name').innerText()).trim(), 'Street kit');

    await page.evaluate(() => (window as any).__ekc.seek(2));
    assert.equal((await app.getByTestId('result-count').innerText()).trim(), '6 items');
    await page.evaluate(() => (window as any).__ekc.seek(2.8));
    assert.equal(await page.locator('#cursor').evaluate((e) => getComputedStyle(e).visibility), 'visible');
    const transform = await page.locator('#cursor').evaluate((e) => (e as HTMLElement).style.transform);
    assert.match(transform, /translate\(\d/);
    assert.deepEqual(await page.evaluate(() => (window as any).__ekc.failures()), []);
    assert.deepEqual(errors, []);

    // Zoomed camera: the cursor must sit on the element's center as the browser lays it out.
    const tlFile = join(ws, 'composition', 'timeline.json');
    const zoomed = JSON.parse(readFileSync(tlFile, 'utf8'));
    zoomed.tracks.camera = [{ id: 'cam-01', t: 0, x: 0.3, y: 0.2, zoom: 2, ease: 'linear' }];
    writeFileSync(tlFile, JSON.stringify(zoomed));
    await page.reload();
    await page.waitForFunction(() => (window as any).__ekc);
    await page.evaluate(() => (window as any).__ekc.seek(1.2));
    const box = (await app.getByTestId('search').boundingBox())!;
    const at = await page.locator('#cursor').evaluate((e) => (e as HTMLElement).style.transform.match(/[\d.]+/g)!.map(Number));
    assert.ok(Math.abs(at[0] - (box.x + box.width / 2)) < 2 && Math.abs(at[1] - (box.y + box.height / 2)) < 2,
      `cursor ${at} vs search center ${box.x + box.width / 2},${box.y + box.height / 2}`);
    writeFileSync(tlFile, JSON.stringify(timeline, null, 2) + '\n');

    // Safe zone overlay: only in the preview, with the area ekorin check uses (default 5 % here).
    assert.equal(await page.locator('#safe-zone').count(), 0);
    await page.goto(`${server.url}/__ekorin/composition/index.html?preview`);
    await page.locator('#safe-zone').waitFor({ state: 'attached' });
    assert.equal(await page.locator('#safe-name').innerText(), '(default)');
    assert.equal(await page.locator('.safe-line').first().evaluate((e) => (e as HTMLElement).style.left), '54px');
    // Shading: opaque outside the safe area, clear inside (the canvas is drawn at 35 % opacity).
    const alpha = await page.locator('#safe-zone canvas').evaluate((c: HTMLCanvasElement) => {
      const g = c.getContext('2d')!;
      return [g.getImageData(10, 10, 1, 1).data[3], g.getImageData(540, 960, 1, 1).data[3]];
    });
    assert.deepEqual(alpha, [255, 0]);
    await page.locator('#safe-toggle').uncheck();
    assert.equal(await page.locator('#safe-zone').isHidden(), true);
  } finally {
    await browser.close();
    await server.close();
    stopDevServer(dev);
  }

  // Render twice at a low frame rate: the frame hashes must match (doc 02 §6).
  const r1 = await cli('render', '--preview', '--fps', '5', '--name', 'a');
  assert.equal(r1.code, 0, r1.out + r1.err);
  const r2 = await cli('render', '--preview', '--fps', '5', '--name', 'b');
  assert.equal(r2.code, 0, r2.out + r2.err);
  const previews = join(ws, 'film', 'previews');
  assert.ok(existsSync(join(previews, 'a.mp4')));
  const h1 = readFileSync(join(previews, 'a.frames.sha256'), 'utf8').trim().split('\n');
  assert.equal(h1.length, 55);
  assert.deepEqual(readFileSync(join(previews, 'b.frames.sha256'), 'utf8').trim().split('\n'), h1);
  assert.ok(new Set(h1).size > 5, 'the film changes over time');
  const probe = spawnSync(FFPROBE, ['-v', 'error', '-count_frames', '-select_streams', 'v:0', '-show_entries', 'stream=nb_read_frames,width,height', '-of', 'csv=p=0', join(previews, 'a.mp4')], { encoding: 'utf8' });
  assert.equal(probe.stdout.trim(), '1080,1920,55');
  await assert.rejects(fetch('http://localhost:5173'));

  // ekorin preview: serves the composition with the controls until stopped, then frees both ports.
  let stop!: () => void;
  const logs: string[] = [];
  const running = run(['preview', '--port', '4171'], { cwd: ws, log: (s) => logs.push(s), error: (s) => logs.push(s), until: new Promise<void>((r) => { stop = r; }) });
  try {
  const deadline = Date.now() + 60_000;
  while (!logs.some((l) => l.startsWith('Preview: ')) && Date.now() < deadline) await new Promise((r) => setTimeout(r, 200));
  const url = logs.find((l) => l.startsWith('Preview: '))?.match(/Preview: (\S+)/)?.[1];
  assert.equal(url, 'http://127.0.0.1:4171/__ekorin/composition/index.html?preview', logs.join('\n'));
  assert.equal((await fetch(url!)).status, 200);
  assert.equal((await fetch('http://127.0.0.1:4171/__ekorin/safe-area.json')).status, 200);
  assert.equal((await fetch('http://127.0.0.1:4171/')).status, 200, 'the app is proxied');
  } finally {
    stop();
  }
  assert.equal(await running, 0);
  await assert.rejects(fetch('http://127.0.0.1:4171'));
  await assert.rejects(fetch('http://localhost:5173'));
});
