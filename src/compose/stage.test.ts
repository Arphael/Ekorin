// Stage scenes, titles and typing in a real browser, over a tiny static app (no dev server to install).
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import type { Page } from 'playwright';
import { chromium } from '../tools.ts';
import { startCompositionServer } from './server.ts';
import { renderComposition } from '../render/render.ts';
import { compositionErrors, INDEX_HTML } from '../cli/commands/compose.ts';

const ROOT = resolve(import.meta.dirname, '..', '..');
const ws = mkdtempSync(join(tmpdir(), 'ekorin-stage-'));
after(() => rmSync(ws, { recursive: true, force: true }));

const APP = `<!doctype html><html><head><style>
  body { margin: 0; background: #ff0000; font: 16px sans-serif; } * { box-sizing: border-box; }
  #card { position: absolute; left: 20px; top: 30px; width: 100px; height: 60px; background: #00ff00; border-radius: 8px; transition: opacity 1s; }
  #strip { position: absolute; left: 0; top: 120px; width: 100px; height: 40px; background: linear-gradient(#0000ff 50%, #ffffff 50%); }
</style></head><body><div id="card">Card</div><div id="strip"></div><input id="q"><p id="out"></p>
<script>const q = document.getElementById('q'), log = [];
q.addEventListener('input', () => { log.push(q.value); document.getElementById('out').textContent = log.join('|'); });</script></body></html>`;

const route = join(ws, 'routes', 'route-a');
mkdirSync(route, { recursive: true });
mkdirSync(join(ws, 'composition'));
mkdirSync(join(ws, 'assets'));
for (const f of ['api-contract.json', 'seed.json']) cpSync(join(ROOT, 'examples/gear-catalog-vue/contracts/route-a/v1.0', f), join(route, f));
cpSync(join(ROOT, 'examples/gear-catalog-vue/node_modules/@fontsource/inter/files/inter-latin-600-normal.woff2'), join(ws, 'assets', 'inter.woff2'));
writeFileSync(join(route, 'steps.json'), JSON.stringify({ format: 'ekorin.steps/1', steps: [
  { id: 'open', do: 'goto', value: '/' }, { id: 'empty', expect: 'text', target: '#out', value: '' }, { id: 'type', do: 'fill', target: '#q', value: 'lens' }, { id: 'press', do: 'click', target: '#card' }] }));
writeFileSync(join(ws, 'composition', 'index.html'), INDEX_HTML);
writeFileSync(join(ws, 'composition', 'styles.css'), '');
writeFileSync(join(ws, 'composition', 'timeline.json'), JSON.stringify({
  schema: 'ekorin.timeline/1',
  video: { width: 640, height: 360, fps: 25, duration: 4, fonts: [{ family: 'Film', src: 'assets/inter.woff2', weight: 600, license: 'OFL-1.1' }] },
  projection: { viewport: [320, 200], scale: 2 },
  scenes: [{ id: 'sc-01', kind: 'product', start: 0, end: 4, route: 'route-a', fromStep: 'empty', stage: { background: '#101010',
    light: { color: 'rgb(0,0,200)', size: 0.2, keyframes: [{ t: 0, x: 0.1, y: 0.9 }, { t: 2, x: 0.9, y: 0.9, ease: 'linear' }] } } }],
  tracks: {
    camera: [{ id: 'cam-01', t: 0, x: 0.5, y: 0.5, zoom: 1, ease: 'linear' }], cursor: [], audio: [],
    actions: [{ id: 'act-01', t: 1, step: 'routes/route-a/steps.json#type', type: 0.8 }, { id: 'act-02', t: 2.2, step: 'routes/route-a/steps.json#press' }],
    captions: [{ id: 'ttl', start: 1, end: 3, text: 'Find it.', style: 'title', x: 0.5, y: 0.05, size: 0.12, align: 'center', enter: 0.5, exit: 0.5, color: '#ffffff' }],
    layers: [
      { id: 'card', scene: 'sc-01', source: '#card', mode: 'live', order: 1, shadow: 'studio', keyframes: [{ t: 0, x: 320, y: 180 }, { t: 3, x: 420, y: 180, ease: 'smooth' }] },
      { id: 'strip', scene: 'sc-01', source: '#strip', mode: 'live', crop: { top: 20 }, revealFrom: 'left', delay: 1,
        keyframes: [{ t: 0, x: 120, y: 260, reveal: 0, blur: 8 }, { t: 1, x: 120, y: 260, reveal: 1, blur: 0, ease: 'linear' }] },
    ],
  },
}));

test('a film font must exist in the workspace', () => {
  const tl = JSON.parse(readFileSync(join(ws, 'composition', 'timeline.json'), 'utf8'));
  const steps = { 'route-a': JSON.parse(readFileSync(join(route, 'steps.json'), 'utf8')) };
  assert.deepEqual(compositionErrors(ws, tl, steps), []);
  tl.video.fonts[0].src = 'assets/missing.woff2';
  assert.deepEqual(compositionErrors(ws, tl, steps), ['video.fonts: assets/missing.woff2 does not exist']);
});

const pixel = async (page: Page, x: number, y: number) => (await page.evaluate(async (b) => {
  const bmp = await createImageBitmap(await (await fetch(`data:image/png;base64,${b}`)).blob());
  const g = new OffscreenCanvas(1, 1).getContext('2d')!;
  g.drawImage(bmp, 0, 0);
  return [...g.getImageData(0, 0, 1, 1).data].slice(0, 3);
}, (await page.screenshot({ clip: { x, y, width: 1, height: 1 } })).toString('base64')));

test('stage scenes: only the pieces show, placed in the frame; titles and typing follow the time', { timeout: 120_000 }, async (t) => {
  const dev = createServer((_q, r) => r.writeHead(200, { 'content-type': 'text/html' }).end(APP));
  await new Promise<void>((r) => dev.listen(0, '127.0.0.1', () => r()));
  const server = await startCompositionServer({ workspace: ws, devUrl: `http://127.0.0.1:${(dev.address() as { port: number }).port}` });
  const url = `${server.url}/__ekorin/composition/index.html`;
  t.after(async () => { await server.close(); dev.closeAllConnections(); dev.close(); });
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ viewport: { width: 640, height: 360 } });
    const errors: string[] = [], outside: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('request', (r) => { if (!r.url().startsWith(server.url) && !r.url().startsWith('data:')) outside.push(r.url()); });
    await page.goto(url);
    await page.waitForFunction(() => (window as any).__ekc);
    const seek = (t: number) => page.evaluate((x) => (window as any).__ekc.seek(x), t);
    const app = page.frameLocator('#projection');

    await seek(0);
    assert.deepEqual(await pixel(page, 600, 20), [16, 16, 16], 'the background, not the red page of the app');
    assert.deepEqual(await pixel(page, 390, 230), [0, 255, 0], 'the card, centred at 320,180, twice its size');
    assert.deepEqual(await page.evaluate(() => (window as any).__ekc.layerBox('card')), { x: 220, y: 120, w: 200, h: 120 });
    assert.ok((await pixel(page, 64, 324))[2] > 150, 'the light at its first keyframe');
    await seek(1.5);
    assert.ok((await pixel(page, 64, 324))[2] < 30, 'the light has moved on');

    // The strip: delayed by 1 s, cropped to its white half and revealed from the left.
    assert.deepEqual(await page.evaluate(() => (window as any).__ekc.layerBox('strip')), { x: 20, y: 240, w: 200, h: 40 });
    const strip = app.locator('[data-ek-layer="strip"]');
    assert.match(await strip.evaluate((e) => (e as HTMLElement).style.filter), /^blur\(2px\)$/); // 4 stage px at zoom 2
    assert.match(await strip.evaluate((e) => (e as HTMLElement).style.clipPath), /^inset\(\S+ 50% /);
    await seek(2.5);
    assert.deepEqual(await pixel(page, 60, 250), [255, 255, 255]); // clear of the card's shadow

    await seek(0.5); // nothing revealed yet: not even its shadow
    assert.equal(await strip.evaluate((e) => (e as HTMLElement).style.clipPath), 'inset(0px 100% 0px 0px)');

    // A negative crop is room around the piece, in its background.
    const plain = await page.evaluate(() => (window as any).__ekc.layerBox('strip'));
    await page.evaluate(async () => {
      const tl = await (await fetch('/__ekorin/composition/timeline.json')).json();
      const strip = tl.tracks.layers.find((l: any) => l.id === 'strip');
      Object.assign(strip, { crop: { top: 20, left: -10, right: -10 }, background: '#00ffff' });
      await (window as any).__ekc.update(tl);
    });
    await seek(2.5);
    assert.deepEqual(await page.evaluate(() => (window as any).__ekc.layerBox('strip')), { ...plain, x: plain.x - 20, w: plain.w + 40 });
    assert.deepEqual([await pixel(page, 10, 250), await pixel(page, 60, 250)], [[0, 255, 255], [255, 255, 255]]);

    // Typing: letters appear one by one, and going back takes them away again.
    const typed = () => app.locator('#q').inputValue();
    await seek(1.45);
    assert.equal(await typed(), 'le');
    await seek(1.9);
    assert.equal(await typed(), 'lens');
    assert.equal(await app.locator('#out').textContent(), 'l|le|len|lens');
    await seek(1.25);
    assert.equal(await typed(), 'l');
    await seek(0.9);
    assert.equal(await typed(), '');

    // As in a browser, a click elsewhere takes the focus, and its ring, off the field.
    const focused = () => app.locator('body').evaluate((b) => b.ownerDocument.activeElement!.id);
    await seek(2);
    assert.equal(await focused(), 'q');
    await seek(2.4);
    assert.equal(await focused(), '');

    // Titles: enter, rest, exit; no box, in the film's font.
    const title = page.locator('[data-caption="ttl"]');
    const look = () => title.evaluate((e) => { const c = getComputedStyle(e), r = e.getBoundingClientRect(); return { o: Number(c.opacity), y: r.top, x: r.left + r.width / 2, bg: c.backgroundColor, font: c.fontFamily, size: parseFloat(c.fontSize) }; });
    await seek(1.1);
    const entering = await look();
    await seek(2);
    const rest = await look();
    assert.equal(await page.evaluate(() => (window as any).__ekc.inspect({ captions: ['ttl'] })[0].overflow), false, 'tight lines are not an overflow');
    await seek(2.75);
    const leaving = await look();
    assert.ok(entering.o > 0 && entering.o < 1 && entering.y > rest.y, 'rises while it fades in');
    assert.ok(leaving.o > 0 && leaving.o < 1);
    assert.equal(rest.o, 1);
    assert.ok(Math.abs(rest.x - 320) < 1 && Math.abs(rest.y - 18) < 1, JSON.stringify(rest));
    assert.equal(rest.bg, 'rgba(0, 0, 0, 0)');
    assert.match(rest.font, /^"?Film"?/);
    assert.equal(Math.round(rest.size * 10) / 10, 43.2);
    assert.ok(await page.evaluate(() => document.fonts.check('600 20px Film')));
    await seek(0.5);
    assert.equal(await title.count(), 0);
    assert.deepEqual([errors, outside], [[], []]);
  } finally { await browser.close(); }
  const at = (workers: number) => renderComposition({ url, width: 640, height: 360, fps: 10, duration: 4, workers, out: join(ws, `w${workers}.mp4`) });
  const [one, three] = [await at(1), await at(3)];
  assert.deepEqual(one.errors, []);
  assert.deepEqual(three.hashes, one.hashes, 'the same frames with 1 and 3 workers');
  assert.ok(new Set(one.hashes).size > 25);
});
