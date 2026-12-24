// Studio's finishing tools end to end (doc 03): the Piece panel, Turn into, title styles, Moments, speed and
// drift, light. On the weekly example and its own ports, so it can run next to ui.test.ts. EKORIN_SHOTS=<dir>
// keeps screenshots for the design review.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { chromium } from '../tools.ts';
import { run } from '../cli/main.ts';

const ROOT = resolve(import.meta.dirname, '..', '..');
const APP = join(ROOT, 'examples', 'weekly-schedule-react');
const work = mkdtempSync(join(tmpdir(), 'ekorin-studio-finish-'));
const ws = join(work, 'ws');
const junction = join(ws, 'target', 'node_modules');
after(() => {
  if (process.platform === 'win32') spawnSync('cmd', ['/c', 'rmdir', junction]);
  else rmSync(junction, { force: true });
  rmSync(work, { recursive: true, force: true, maxRetries: 10, retryDelay: 500 });
});
const quiet = { log() {}, error() {} };
const cli = (...argv: string[]) => run(argv, { cwd: ws, ...quiet });
const id = (x: string) => `[data-testid="${x}"]`;
const STEPS = { format: 'ekorin.steps/1', steps: [
  { id: 'open', do: 'goto', value: '/build' },
  { id: 'empty', expect: 'text', target: 'testid=credit-counter', value: '0 subjects · 0 credits' },
  { id: 'mat-a', do: 'check', target: 'testid=group-MAT-101-A' },
  { id: 'mat-tue', expect: 'contains', target: 'testid=block-MAT-101-A-tue', value: '09:00-10:30' },
] };
const PIXEL = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

test('studio: piece panel, drift, turn into, title styles, moments and light, each saved and undone', async () => {
  execFileSync('node', [join(ROOT, 'scripts', 'export-example.mjs'), 'weekly-schedule-react', join(work, 'repo'), '--route', 'a']);
  assert.equal(await run(['init', 'finish-test', '--dir', ws], { cwd: work, ...quiet }), 0);
  assert.equal(await cli('source', join(work, 'repo'), 'route-a/v1.0', '--dev-command', 'npx vite'), 0);
  if (process.platform === 'win32') spawnSync('cmd', ['/c', 'mklink', '/J', junction, join(APP, 'node_modules')]);
  else execFileSync('ln', ['-s', join(APP, 'node_modules'), junction]);
  const route = join(ws, 'routes', 'route-a');
  mkdirSync(route, { recursive: true });
  for (const f of ['api-contract.json', 'seed.json']) cpSync(join(APP, 'contracts', 'route-a', 'v1.0', f), join(route, f));
  writeFileSync(join(route, 'steps.json'), JSON.stringify(STEPS));
  assert.equal(await cli('contract', 'approve', 'route-a'), 0);
  assert.equal(await cli('compose', 'route-a'), 0);
  // One scene on a background: a class that comes in and stays still, and a title.
  writeFileSync(join(work, 'ops.json'), JSON.stringify([
    { op: 'update', id: '@video', set: { duration: 8 } },
    { op: 'update', id: 'sc-01', set: { end: 8, stage: { background: 'linear-gradient(#1b1d22, #0e0f12)', grain: 0.03, light: { color: 'rgba(92,128,255,.32)', size: 0.36, keyframes: [{ t: 0, x: 0.4, y: 0.5 }, { t: 8, x: 0.6, y: 0.5, ease: 'smooth' }] } } } },
    { op: 'add', collection: 'layers', element: { id: 'lay-01', scene: 'sc-01', source: id('block-MAT-101-A-tue'), mode: 'live', width: 200, shadow: 'studio', keyframes: [{ t: 2, x: 540, y: 1100, scale: 1.6, opacity: 0 }, { t: 3, x: 540, y: 1040, scale: 1.6, opacity: 1, ease: 'cinematic' }] } },
    { op: 'add', collection: 'captions', element: { id: 'ttl-01', start: 0.5, end: 8, text: 'A week that fits.', style: 'title', x: 0.12, y: 0.2, size: 0.1, color: '#f4f5f7', enter: 1 } },
  ]));
  assert.equal(await cli('compose', 'apply', join(work, 'ops.json')), 0);

  let stop!: () => void;
  const logs: string[] = [];
  const running = run(['studio', '--port', '47902'], { cwd: ws, log: (s) => logs.push(s), error: (s) => logs.push(s), until: new Promise<void>((r) => { stop = r; }) });
  const browser = await chromium.launch();
  const shots = process.env.EKORIN_SHOTS;
  try {
    const deadline = Date.now() + 90_000;
    while (!logs.some((l) => l.startsWith('Studio: ')) && Date.now() < deadline) await new Promise((r) => setTimeout(r, 200));
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    page.setDefaultTimeout(10_000);
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(logs.find((l) => l.startsWith('Studio: '))!.match(/Studio: (\S+)/)![1]);
    await page.locator('.viewer-status').waitFor({ state: 'detached', timeout: 90_000 });

    const file = () => JSON.parse(readFileSync(join(ws, 'composition', 'timeline.json'), 'utf8'));
    const save = async () => {
      await page.locator('.status', { hasText: 'Unsaved changes' }).waitFor({ timeout: 10_000 });
      await page.keyboard.press('Control+s');
      await page.locator('.status', { hasText: 'Saved' }).waitFor({ timeout: 10_000 });
      return file();
    };
    const layer = (x = 'lay-01') => file().tracks.layers.find((l: { id: string }) => l.id === x);
    const field = (label: string) => page.locator('.inspector .field', { has: page.getByText(label, { exact: true }) }).locator('input, select, textarea');
    const set = async (label: string, value: string) => { await field(label).fill(value); await field(label).press('Enter'); };
    const undo = async (n = 1) => { for (let i = 0; i < n; i++) { await page.locator('.inspector h2').click(); await page.keyboard.press('Control+z'); } };
    const shot = async (name: string) => { if (shots) { await page.waitForTimeout(600); await page.screenshot({ path: join(shots, `finish-${name}.png`) }); } };
    const app = page.frameLocator('.viewer iframe').frameLocator('#projection');
    const drawn = (x: string) => app.locator(`[data-ek-layer="${x}"]`);
    const width = () => drawn('lay-01').evaluate((e) => e.getBoundingClientRect().width);
    const until = async (ok: () => Promise<boolean>, what: string) => { for (let i = 0; i < 50; i++) { if (await ok().catch(() => false)) return; await page.waitForTimeout(100); } assert.fail(what); };
    const select = async (text: string) => { await page.locator('.clip', { hasText: text }).first().click(); };
    const scene = async () => { await page.locator('.scene-clip').click({ position: { x: 20, y: 10 } }); await page.locator('.inspector h2', { hasText: 'sc-01' }).waitFor(); };

    // What the timeline alone can tell is marked at once, without running the checks, and goes when it is solved.
    const still = page.locator('.mark.warn[aria-label*="stillness"]');
    await still.first().waitFor({ timeout: 10_000 });

    // Piece panel: each field is seen in the preview, saved, and undone in one step.
    await select('block-MAT-101-A-tue');
    await page.getByLabel('Go to keyframe 2').click();
    await drawn('lay-01').waitFor();
    const whole = await width(), untouched = file().tracks.layers;
    await set('Crop left', '30');
    await until(async () => (await width()) < whole, 'cut in the preview');
    await set('Corners', '18'); await set('Backing', '#ffeecc'); await set('Fade (0-1)', '0.2');
    await until(() => drawn('lay-01').evaluate((e) => /gradient/.test((e as HTMLElement).style.maskImage)), 'faded in the preview');
    await save();
    assert.deepEqual([layer().crop, layer().radius, layer().background, layer().fade], [{ left: 30 }, 18, '#ffeecc', 0.2]);
    await shot('1-piece');
    await undo(4);
    await save();
    assert.deepEqual(file().tracks.layers, untouched);

    // Hidden inside, chosen in the app; and the state the app had, fixed at the playhead.
    await page.getByRole('button', { name: 'Hold here' }).click();
    await until(async () => (await field('Hold (s)').inputValue()) === '3', 'held at the playhead');
    await page.getByRole('button', { name: 'Hide something inside…' }).click();
    const pick = async (selector: string) => {
      await page.waitForTimeout(2500); // the app comes into sight
      const b = (await app.locator(selector).first().boundingBox())!;
      await page.mouse.click(b.x + b.width / 2, b.y + b.height / 2);
    };
    await pick(id('block-MAT-101-A-tue'));
    await page.locator('.hidden-item').waitFor();
    await save();
    assert.deepEqual([layer().hold, layer().hide], [3, [{ source: id('block-MAT-101-A-tue'), until: 8 }]]);
    await undo(2);

    // Its speed, and a drift where it is still, in one step: the scene is no longer still.
    assert.match(await page.locator('.speed').innerText(), /px\/s/);
    await page.getByRole('button', { name: 'Add drift' }).click();
    await page.locator('.keys .key').nth(2).waitFor();
    assert.equal(await page.locator('.mark.warn[aria-label^="warn at 3"][aria-label*="stillness"]').count(), 0);
    await save();
    assert.ok(layer().keyframes[2].scale > 1.6 && layer().keyframes[2].ease === 'linear' && layer().keyframes[2].t === 8);
    await shot('2-drift');
    await undo();
    assert.equal(await page.locator('.keys .key').count(), 2);

    // Turn into: an element chosen in the app takes over at the playhead; the piece keeps its state.
    await page.getByLabel('Go to keyframe 2').click();
    for (let i = 0; i < 30; i++) await page.keyboard.press('ArrowRight');
    await page.getByRole('button', { name: 'Turn into…' }).click();
    await pick(id('credit-counter'));
    await page.locator('.inspector h2', { hasText: 'lay-02' }).waitFor();
    await save();
    assert.deepEqual([layer('lay-02').source, layer('lay-02').morph, layer().hold], [id('credit-counter'), { from: 'lay-01', start: 4, end: 5.6, ease: 'cinematic', swap: true }, 4]);
    await page.getByLabel('Go to keyframe 1').click();
    await drawn('lay-02').waitFor({ timeout: 10_000 });
    await field('Meet at').selectOption('bottom');
    await save();
    assert.equal(layer('lay-02').morph.align, 'bottom');
    await shot('3-turn-into');
    await undo(2);
    assert.equal(await page.locator('.clip', { hasText: 'credit-counter' }).count(), 0);

    // Two pieces at once: each has its lane, so both can be chosen.
    await select('block-MAT-101-A-tue');
    await page.getByLabel('Go to keyframe 1').click();
    await page.getByRole('button', { name: 'Lift layer' }).click();
    await pick(id('credit-counter'));
    await page.locator('.inspector h2', { hasText: 'lay-02' }).waitFor();
    for (const [text, name] of [['block-MAT-101-A-tue', 'lay-01'], ['credit-counter', 'lay-02']]) { await select(text); await page.locator('.inspector h2', { hasText: name }).waitFor(); }
    await undo();
    await until(async () => (await page.locator('.clip', { hasText: 'credit-counter' }).count()) === 0, 'lifted in one step');

    // Title styles, and a frame of each title next to the approved one.
    await select('A week that fits.');
    await field('Style').selectOption('brand');
    const { size, tracking, exit, color, x } = (await save()).tracks.captions[0];
    assert.deepEqual([size, tracking, exit, color, x], [0.145, -0.035, 0, '#f4f5f7', 0.12]);
    await until(async () => (await still.count()) === 0, 'the title drifts now');
    mkdirSync(join(ws, 'style'), { recursive: true });
    writeFileSync(join(ws, 'style', 'ttl-01.png'), Buffer.from(PIXEL, 'base64'));
    await page.getByRole('button', { name: 'Moments' }).click();
    await page.locator('.moment').first().waitFor({ timeout: 90_000 });
    assert.deepEqual([await page.locator('.moment').count(), await page.locator('.moment img').count()], [1, 2]);
    await shot('4-moments');
    await page.locator('.moment button').first().click();
    await page.locator('.moments').waitFor({ state: 'detached' });
    await page.locator('.inspector h2', { hasText: 'ttl-01' }).waitFor();

    // The light: its size and its keyframes; the background without its pieces.
    await scene();
    await set('Light size', '0.5');
    await page.getByRole('button', { name: /^\+ Key at/ }).click();
    await page.locator('.keys .key').nth(2).waitFor();
    await drawn('lay-01').waitFor();
    await page.getByRole('button', { name: 'Background only' }).click();
    await drawn('lay-01').waitFor({ state: 'detached', timeout: 10_000 });
    await page.frameLocator('.viewer iframe').locator('[data-caption]').waitFor({ state: 'detached', timeout: 10_000 });
    await shot('5-light');
    await page.getByRole('button', { name: 'Background only' }).click();
    await drawn('lay-01').waitFor({ timeout: 10_000 });
    const { light } = (await save()).scenes[0].stage;
    assert.deepEqual([light.size, light.keyframes.length], [0.5, 3]);
    await undo(2);
    await until(async () => (await field('Light size').inputValue()) === '0.36', 'each edit of the light is one step');
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
    stop();
  }
  assert.equal(await running, 0);
});
