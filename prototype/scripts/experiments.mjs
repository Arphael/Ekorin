// Runs the doc 02 §8 experiments against dist/ and writes out/results.json.
// Capture uses HeadlessExperimental.beginFrame (begin-frame control): page.screenshot()
// was not deterministic for composited animations (2-10 frames of 150 differed by <=3 levels).
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import os from 'node:os';
import { chromium } from 'playwright';
import { ARGS, CAM, FPS, N, OUT, serve, sha, ssim, cropPng, open, renderSequence, renderParallel, shuffled } from './lib.mjs';

const server = await serve();
const base = `http://127.0.0.1:${server.address().port}`;
await mkdir(OUT, { recursive: true });
const browser = await chromium.launch({ args: ARGS });
const results = { cam: CAM, platform: `${os.platform()} ${os.release()}`, chromium: browser.version(), fps: FPS, frames: N };

try {
  // 1. Sequential render (transform camera, postMessage) + MP4.
  let c = await open(browser, base, `mode=message&cam=${CAM}`);
  const a = await renderSequence(c, join(OUT, 'film.mp4'));
  await writeFile(join(OUT, 'frames.sha256'), a.hashes.map((h, i) => `${h}  ${i}`).join('\n') + '\n');
  results.render = { msPerFrame: a.msPerFrame, uniqueFrames: new Set(a.hashes).size };
  await c.close();

  // 2. Two more renders must give identical hashes.
  const runs = [];
  for (let k = 0; k < 2; k++) {
    c = await open(browser, base, `mode=message&cam=${CAM}`);
    const b = await renderSequence(c, null);
    runs.push(b.hashes.map((h, i) => (h === a.hashes[i] ? -1 : i)).filter((i) => i >= 0));
    await c.close();
  }
  results.determinism = { mismatchedPerRun: runs, of: N };

  // 3. Random order (includes backward seeks, served by the standby iframes).
  c = await open(browser, base, `mode=message&cam=${CAM}`);
  const order = shuffled(N, 7);
  const mismatched = [], backMs = [];
  const tR = performance.now();
  let prev = -1;
  for (const f of order) {
    const t0 = performance.now();
    await c.page.evaluate((x) => window.__ekc.seek(x), f / FPS);
    if (f < prev) backMs.push(Math.round(performance.now() - t0)); // seek only, capture excluded
    const png = await c.shot();
    if (sha(png) !== a.hashes[f]) mismatched.push(f);
    prev = f;
  }
  results.randomOrder = { frames: order.length, mismatched, msPerFrame: Math.round((performance.now() - tR) / order.length),
    backwardSeeks: backMs.length, backwardMsMax: Math.max(...backMs), backwardMsAvg: Math.round(backMs.reduce((x, y) => x + y, 0) / backMs.length) };
  await c.close();

  // 4. Direct call instead of postMessage.
  c = await open(browser, base, `mode=direct&cam=${CAM}`);
  const d = await renderSequence(c, null);
  results.direct = { msPerFrame: d.msPerFrame, mismatched: d.hashes.map((h, i) => (h === a.hashes[i] ? -1 : i)).filter((i) => i >= 0) };
  await c.close();

  // 4b. Full parallel pipeline (doc 02 §6): P browsers + in-order FFmpeg; hashes must match the sequential render.
  results.parallel = {};
  for (const P of [2, 4]) {
    const r = await renderParallel(() => chromium.launch({ args: ARGS }), base, `mode=message&cam=${CAM}`, P, join(OUT, `film-p${P}.mp4`));
    results.parallel[P] = { msPerFrame: r.msPerFrame, maxBuffered: r.maxBuffered,
      mismatched: r.hashes.map((h, i) => (h === a.hashes[i] ? -1 : i)).filter((i) => i >= 0) };
  }

  // 5. Camera sharpness at max zoom (2.5x): transform vs. CSS zoom inside the iframe.
  for (const mode of ['transform', 'zoom']) {
    c = await open(browser, base, `mode=message&cam=${mode}`);
    await writeFile(join(OUT, `cam-${mode}.png`), await c.shot(2.6));
    await c.close();
  }
  results.camera = { ssimTransformVsZoom: ssim(join(OUT, 'cam-transform.png'), join(OUT, 'cam-zoom.png')) };

  // 6. Vectorization: live card vs. its shapes, at t=0.5 (camera 1x, total scale 2.5x, card fully visible).
  c = await open(browser, base, `mode=message&cam=${CAM}`);
  const live = await c.shot(0.5);
  // Card box in stage px: iframe offset + card rect scaled by iframe px / iframe CSS px.
  const box = await c.page.evaluate(() => {
    const f = document.getElementById('f-vue');
    const fr = f.getBoundingClientRect();
    const r = f.contentDocument.querySelector('[data-testid=card]').getBoundingClientRect();
    const k = fr.width / f.contentWindow.innerWidth;
    return { x: fr.left + r.left * k, y: fr.top + r.top * k, width: r.width * k, height: r.height * k };
  });
  const m = 60;
  const x = Math.max(0, Math.floor(box.x - m)), y = Math.max(0, Math.floor(box.y - m));
  const w = Math.min(1080 - x, Math.ceil(box.width + 2 * m)), h = Math.min(1920 - y, Math.ceil(box.height + 2 * m));
  const crop = `${w}:${h}:${x}:${y}`;
  results.cardBox = box;
  await writeFile(join(OUT, 'frame-live.png'), live);
  const vue = await (await c.page.$('#f-vue')).contentFrame();
  const shapes = await vue.evaluate(() => window.__ek.showShapes('[data-testid=card]'));
  await writeFile(join(OUT, 'card-shapes.json'), JSON.stringify(shapes, null, 2));
  await writeFile(join(OUT, 'frame-shapes.png'), await c.shot());
  cropPng(join(OUT, 'frame-live.png'), join(OUT, 'card-live.png'), crop);
  cropPng(join(OUT, 'frame-shapes.png'), join(OUT, 'card-shapes.png'), crop);
  results.vectorize = { shapes: shapes.shapes.length, ssim: ssim(join(OUT, 'card-live.png'), join(OUT, 'card-shapes.png')) };
  await c.close();
} finally {
  await browser.close();
  server.close();
}

await writeFile(join(OUT, 'results.json'), JSON.stringify(results, null, 2));
console.log(JSON.stringify(results, null, 2));
