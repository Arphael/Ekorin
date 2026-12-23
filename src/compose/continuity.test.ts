// Continuity (hold, morph, transition) in a real browser, over a tiny static app: a piece keeps a state the
// app has left, turns into another, and scenes dissolve; always the same frames, whatever the seek order.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import type { Page } from 'playwright';
import { chromium } from '../tools.ts';
import { startCompositionServer } from './server.ts';
import { renderComposition } from '../render/render.ts';
import { compositionErrors, INDEX_HTML } from '../cli/commands/compose.ts';

const ROOT = resolve(import.meta.dirname, '..', '..');
const ws = mkdtempSync(join(tmpdir(), 'ekorin-continuity-'));
after(() => rmSync(ws, { recursive: true, force: true }));

const APP = `<!doctype html><html><head><style>
  body { margin: 0; font: 16px sans-serif; } * { box-sizing: border-box; }
  .card { width: 100px; height: 60px; background: #00ff00; border-radius: 8px; }
  #total { width: 60px; height: 60px; background: #0000ff; border-radius: 0; }
  #note { width: 200px; background: #fff; }
</style></head><body><div id="root"></div>
<script>const root = document.getElementById('root'); let n = 1;
const draw = () => { root.innerHTML = '<button id="add">Add</button><button id="buy">Buy</button><div class="card" id="card">Items ' + n + '</div><div id="note">one two three four five six</div>'; bind(); };
const bind = () => { document.getElementById('add').onclick = () => { n++; draw(); };
  document.getElementById('buy').onclick = () => { root.innerHTML = '<div id="total">Paid</div>'; }; };
draw();</script></body></html>`;

const route = join(ws, 'routes', 'route-a');
mkdirSync(route, { recursive: true });
mkdirSync(join(ws, 'composition', 'scenes'), { recursive: true });
for (const f of ['api-contract.json', 'seed.json']) cpSync(join(ROOT, 'examples/gear-catalog-vue/contracts/route-a/v1.0', f), join(route, f));
const steps = { format: 'ekorin.steps/1', steps: [
  { id: 'open', do: 'goto', value: '/' }, { id: 'one', expect: 'contains', target: '#card', value: 'Items 1' },
  { id: 'add', do: 'click', target: '#add' }, { id: 'buy', do: 'click', target: '#buy' }] };
writeFileSync(join(route, 'steps.json'), JSON.stringify(steps));
writeFileSync(join(ws, 'composition', 'index.html'), INDEX_HTML);
writeFileSync(join(ws, 'composition', 'styles.css'), '');
writeFileSync(join(ws, 'composition', 'scenes', 'outro.html'), '<!doctype html><html><body style="margin:0;background:#ffffff"></body></html>');
const timeline = {
  schema: 'ekorin.timeline/1',
  video: { width: 640, height: 360, fps: 25, duration: 8 },
  projection: { viewport: [320, 200], scale: 2 },
  scenes: [
    { id: 'sc-01', kind: 'product', start: 0, end: 4, route: 'route-a', fromStep: 'one', stage: { background: '#000000' } },
    { id: 'sc-02', kind: 'product', start: 4, end: 6, route: 'route-a', fromStep: 'one', stage: { background: '#c80000' }, transition: { type: 'dissolve', duration: 1 } },
    { id: 'outro', kind: 'free', start: 6, end: 8, transition: { type: 'dissolve', duration: 1 } },
  ],
  tracks: {
    camera: [], cursor: [], audio: [], captions: [],
    actions: [{ id: 'act-01', t: 1, step: 'routes/route-a/steps.json#add' }, { id: 'act-02', t: 1.5, step: 'routes/route-a/steps.json#buy' }],
    layers: [
      { id: 'card', scene: 'sc-01', source: '#card', mode: 'live', hold: 1.2, keyframes: [{ t: 0, x: 200, y: 180 }] },
      { id: 'total', scene: 'sc-01', source: '#total', mode: 'live', shadow: 'soft', morph: { from: 'card', start: 2, end: 3, ease: 'linear' }, keyframes: [{ t: 0, x: 440, y: 180, scale: 2 }] },
      { id: 'note', scene: 'sc-02', source: '#note', mode: 'live', width: 80, fade: 0.5, keyframes: [{ t: 4, x: 320, y: 180 }] },
    ],
  },
};
writeFileSync(join(ws, 'composition', 'timeline.json'), JSON.stringify(timeline));

const ekc = <T>(page: Page, call: string) => page.evaluate((c) => (0, eval)(`window.__ekc.${c}`), call) as Promise<T>;
async function pixel(page: Page, x: number, y: number): Promise<number[]> {
  const b64 = (await page.screenshot({ clip: { x, y, width: 1, height: 1 } })).toString('base64');
  return (await ekc<number[][]>(page, `samplePixels("${b64}")`))[0];
}

test('hold, morph and transition: the same frames forward, backward and with any number of workers', { timeout: 180_000 }, async (t) => {
  assert.deepEqual(compositionErrors(ws, timeline as never, { 'route-a': steps } as never), []);
  const dev = createServer((_q, r) => r.writeHead(200, { 'content-type': 'text/html' }).end(APP));
  await new Promise<void>((r) => dev.listen(0, '127.0.0.1', () => r()));
  const server = await startCompositionServer({ workspace: ws, devUrl: `http://127.0.0.1:${(dev.address() as { port: number }).port}` });
  t.after(async () => { await server.close(); dev.closeAllConnections(); dev.close(); });
  const url = `${server.url}/__ekorin/composition/index.html`;
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ viewport: { width: 640, height: 360 } });
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(url);
    await page.waitForFunction(() => (window as any).__ekc);
    const app = page.frameLocator('#projection');
    const card = app.locator('[data-ek-layer="card"]');
    const seek = (x: number) => ekc(page, `seek(${x})`);

    // hold: live until its second, then the state of that second, even with the element gone.
    await seek(0.5);
    assert.equal(await card.innerText(), 'Items 1');
    await seek(1.1);
    assert.equal(await card.innerText(), 'Items 2');
    await seek(1.8);
    assert.equal(await app.locator('#card').count() - await card.locator('#card').count(), 0, 'the app no longer has the card');
    assert.equal(await card.innerText(), 'Items 2');
    assert.deepEqual(await ekc(page, 'layerBox("card")'), { x: 100, y: 120, w: 200, h: 120 });

    // morph: halfway between both boxes (200x120 at 200,180 and 240x240 at 440,180), then only the new piece.
    await seek(2.5);
    assert.equal(await card.count(), 0);
    const mid = await app.locator('[data-ek-morph="total"]').boundingBox();
    assert.deepEqual([mid!.x, mid!.y, mid!.width, mid!.height].map(Math.round), [210, 90, 220, 180]);
    const [r, g, b] = await pixel(page, 225, 180);
    assert.ok(r < 20 && g > 60 && b > 60, `between green and blue: ${[r, g, b]}`);
    await seek(3);
    assert.equal(await app.locator('[data-ek-morph]').count(), 0);
    assert.deepEqual(await ekc(page, 'layerBox("total")'), { x: 320, y: 60, w: 240, h: 240 });

    assert.match(await app.locator('[data-ek-layer="total"]').evaluate((e) => (e as HTMLElement).style.boxShadow), /0px 10px 22.5px/, '40 and 90 stage pixels, at zoom 2 and scale 2');

    // A shorter piece: once it is in, nothing of the taller one shows under it. A fade comes in little by little.
    const change = (o: object) => page.evaluate(async (set) => {
      const tl = await (await fetch('/__ekorin/composition/timeline.json')).json();
      Object.assign(tl.tracks.layers.find((l: any) => l.id === 'total'), set);
      await (window as any).__ekc.update(tl);
    }, o);
    await change({ crop: { bottom: 40 } });
    await seek(2.65);
    assert.deepEqual(await pixel(page, 356, 218), [0, 0, 255], 'the green card is covered to the bottom');
    await change({ fade: 0.8 });
    await seek(2.99);
    const before = await pixel(page, 440, 280), beside = await pixel(page, 440, 330);
    await seek(3);
    const settled = await pixel(page, 440, 280), shadow = await pixel(page, 440, 330);
    assert.ok(settled[2] > 5 && settled[2] < 200, `faded: ${settled}`);
    for (const [a, b] of [[before, settled], [beside, shadow]]) assert.ok(a.every((v, i) => Math.abs(v - b[i]) <= 6), `no jump when the morph ends: ${a} -> ${b}`);
    // swap: one content leaves before the other comes in, so two texts are never read at once.
    await change({ morph: { from: 'card', start: 2, end: 3, ease: 'linear', swap: true } });
    const seen = async (x: number) => { await seek(x); return app.locator('[data-ek-morph] [data-ek-side]').evaluateAll((l) => l.map((e) => Number((e as HTMLElement).style.opacity))); };
    assert.ok((await seen(2.1))[0] > 0.8 && (await seen(2.1))[1] === 0);
    for (const x of [2.3, 2.4, 2.45, 2.5]) { const [a, b] = await seen(x); assert.ok(Math.min(a, b) < 0.05, `${x} s: ${a} and ${b}`); }
    assert.deepEqual(await seen(2.95), [0, 1]);
    await change({});

    // transition between two stages: both show halfway; then only the new one.
    await seek(4.5);
    const half = await pixel(page, 20, 20);
    assert.ok(Math.abs(half[0] - 100) <= 2 && half[1] === 0, `halfway from black to red: ${half}`);
    assert.equal(await app.locator('#ek-out [data-ek-layer="total"]').count(), 1);
    await seek(5.5);
    assert.deepEqual(await pixel(page, 20, 20), [200, 0, 0]);
    assert.equal(await app.locator('#ek-out').count(), 0);

    // A piece laid out at its own width (the text wraps) and faded at the bottom.
    const note = await ekc<{ w: number; h: number }>(page, 'layerBox("note")');
    assert.equal(note.w, 160);
    assert.ok(note.h > 72, `wrapped to several lines: ${note.h}`);
    assert.match(await app.locator('[data-ek-layer="note"]').evaluate((e) => (e as HTMLElement).style.maskImage), /gradient/);
    assert.equal(await app.locator('body #note').evaluate((e) => (e as HTMLElement).offsetWidth), 200, 'the app keeps its own width');

    // Into a free scene: it dissolves over the last frame of the stage.
    await seek(6.5);
    const over = await pixel(page, 20, 20);
    assert.ok(over[0] > 215 && Math.abs(over[1] - 127) <= 2, `halfway from red to white: ${over}`);
    await seek(7.5);
    assert.deepEqual(await pixel(page, 20, 20), [255, 255, 255]);

    const times = [0.4, 1.1, 1.8, 2.3, 2.7, 3.5, 4.2, 4.8, 5.5, 6.3, 6.7, 7.5];
    const shots = new Map<number, string>();
    for (const x of times) { await seek(x); shots.set(x, (await page.screenshot()).toString('base64')); }
    for (const x of [...times].reverse()) { await seek(x); assert.ok((await page.screenshot()).toString('base64') === shots.get(x), `${x} s differs when seeking back`); }
    assert.deepEqual(errors, []);
  } finally { await browser.close(); }
  const at = (workers: number) => renderComposition({ url, width: 640, height: 360, fps: 10, duration: 8, workers, out: join(ws, `w${workers}.mp4`) });
  const [one, four] = [await at(1), await at(4)];
  assert.deepEqual(one.errors, []);
  assert.deepEqual(four.hashes, one.hashes, 'the same frames with 1 and 4 workers');
});
