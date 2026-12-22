// The checks measured in a real browser, over a tiny static app (no dev server to install).
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { startCompositionServer } from '../compose/server.ts';
import { INDEX_HTML } from '../cli/commands/compose.ts';
import type { Timeline } from '../compose/timeline.ts';
import type { Steps } from '../cli/steps.ts';
import { runChecks, type KeyframeResult } from './run.ts';

const ROOT = resolve(import.meta.dirname, '..', '..');
const ws = mkdtempSync(join(tmpdir(), 'ekorin-checks-'));
after(() => rmSync(ws, { recursive: true, force: true }));

// Two texts, one readable and one too pale, and a black card that a layer puts over a part of each.
const APP = `<!doctype html><html><head><style>
  body { margin: 0; background: #ffffff; font: 16px sans-serif; } * { box-sizing: border-box; }
  .t { position: absolute; left: 20px; width: 200px; height: 24px; margin: 0; } #good { top: 40px; color: #000000; } #pale { top: 80px; color: #dddddd; }
  #card { position: absolute; left: 240px; top: 30px; width: 60px; height: 90px; background: #000000; color: #ffffff; }
</style></head><body><p class="t" id="good">Readable text here</p><p class="t" id="pale">Pale text over here</p>
<div id="card">Card</div><button id="go">Go</button></body></html>`;

const steps: Steps = { format: 'ekorin.steps/1', steps: [
  { id: 'open', do: 'goto', value: '/' }, { id: 'go', do: 'click', target: '#go' },
  { id: 'good', expect: 'visible', target: '#good' }, { id: 'pale', expect: 'visible', target: '#pale' }] };
const timeline: Timeline = {
  schema: 'ekorin.timeline/1', video: { width: 640, height: 360, fps: 25, duration: 4 }, projection: { viewport: [320, 180], scale: 2 },
  scenes: [{ id: 'sc-01', kind: 'product', start: 0, end: 4, route: 'route-a', fromStep: 'go' }],
  tracks: { camera: [], cursor: [], audio: [], captions: [], actions: [{ id: 'act-01', t: 1, step: 'routes/route-a/steps.json#go' }],
    layers: [{ id: 'card', scene: 'sc-01', source: '#card', mode: 'live', keyframes: [{ t: 0, x: -280 }] }] },
};

const route = join(ws, 'routes', 'route-a');
mkdirSync(route, { recursive: true });
mkdirSync(join(ws, 'composition'));
for (const f of ['api-contract.json', 'seed.json']) cpSync(join(ROOT, 'examples/gear-catalog-vue/contracts/route-a/v1.0', f), join(route, f));
writeFileSync(join(route, 'steps.json'), JSON.stringify(steps));
writeFileSync(join(ws, 'composition', 'index.html'), INDEX_HTML);
writeFileSync(join(ws, 'composition', 'styles.css'), '');
writeFileSync(join(ws, 'composition', 'timeline.json'), JSON.stringify(timeline));

test('measured in the page: contrast under a layer, titles over pieces', { timeout: 120_000 }, async (t) => {
  const dev = createServer((_q, r) => r.writeHead(200, { 'content-type': 'text/html' }).end(APP));
  await new Promise<void>((r) => dev.listen(0, '127.0.0.1', () => r()));
  const server = await startCompositionServer({ workspace: ws, devUrl: `http://127.0.0.1:${(dev.address() as { port: number }).port}` });
  t.after(async () => { await server.close(); dev.closeAllConnections(); dev.close(); });
  const check = async (edit: (tl: Timeline) => void = () => {}) => {
    const tl = structuredClone(timeline);
    edit(tl);
    return (await runChecks({ url: `${server.url}/__ekorin/composition/index.html`, timeline: tl, routes: { 'route-a': steps }, brief: { safe_zone: 'none' } })).keyframes;
  };
  const afterClick = (k: KeyframeResult[], name: string) => Object.fromEntries(k.find((x) => x.reason === 'act-01 (go)')!.checks
    .filter((c) => c.check === name).map((c) => [name === 'occlusion' ? c.measured : c.target, c.result]));

  const part = await check();
  assert.deepEqual(afterClick(part, 'occlusion'), { 'covers #good': 'warn', 'covers #pale': 'warn' });
  assert.equal(afterClick(part, 'contrast')['#good'], 'pass', 'measured on the page, not on the card');
  assert.equal(afterClick(part, 'contrast')['#pale'], 'fail');

  const whole = await check((tl) => { tl.tracks.layers![0].keyframes = [{ t: 0, x: -300, scale: 9 }]; });
  assert.equal(afterClick(whole, 'occlusion')['covers #pale'], 'warn');
  assert.equal(afterClick(whole, 'contrast')['#pale'], undefined, 'nothing of it is left to read');

  // The box of the title reaches the card in both; its second line, only when it starts further right.
  const staged = (x: number) => (tl: Timeline) => {
    Object.assign(tl.scenes[0], { stage: { background: '#101010' } });
    tl.tracks.layers![0].keyframes = [{ t: 0, x: 460, y: 180 }];
    tl.tracks.captions = [{ id: 'ttl', start: 0, end: 4, text: 'Your whole week\nfits.', style: 'title', x, y: 0.07, size: 0.16, color: '#ffffff' }];
  };
  const clashes = (k: KeyframeResult[]) => [...new Set(k.flatMap((x) => x.checks).filter((c) => c.check === 'title-overlap').map((c) => `${c.result} ${c.measured}`))];
  assert.deepEqual(clashes(await check(staged(0.05))), []);
  assert.deepEqual(clashes(await check(staged(0.6))), ['warn covers layer card', 'fail crosses the text of layer card "Card"']);
});
