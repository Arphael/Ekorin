// What comes with a workspace (free scenes, shape files, captions) neither runs code nor loads anything from elsewhere.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from '../tools.ts';
import { startCompositionServer } from './server.ts';

const ws = mkdtempSync(join(tmpdir(), 'ekorin-untrusted-'));
mkdirSync(join(ws, 'composition', 'scenes'), { recursive: true });
mkdirSync(join(ws, 'assets'));
const hits: string[] = [];
const outside = createServer((req, res) => { hits.push(req.url!); res.writeHead(200, { 'content-type': 'text/html' }).end('outside'); });
const app = createServer((_req, res) => { res.writeHead(200, { 'content-type': 'text/html' }).end('<!doctype html><html><head></head><body><div id="card" style="width:50px;height:40px">Card</div></body></html>'); });
for (const s of [outside, app]) await new Promise<void>((r) => s.listen(0, '127.0.0.1', () => r()));
const urlOf = (s: typeof app) => `http://127.0.0.1:${(s.address() as { port: number }).port}`;
const server = await startCompositionServer({ workspace: ws, devUrl: urlOf(app) });
const browser = await chromium.launch();
after(async () => {
  await browser.close(); await server.close();
  for (const s of [outside, app]) { s.closeAllConnections(); s.close(); }
  rmSync(ws, { recursive: true, force: true });
});

test('a free scene loads its own files and nothing from elsewhere', async () => {
  const out = urlOf(outside);
  writeFileSync(join(ws, 'assets', 'logo.svg'), '<svg xmlns="http://www.w3.org/2000/svg" width="7" height="7"/>');
  writeFileSync(join(ws, 'composition', 'scenes', 's.html'), `<!doctype html><html><head>
    <meta http-equiv="refresh" content="0;url=${out}/refresh">
    <style>@import "${out}/import"; body { color: rgb(1, 2, 3); background: u\\72l("${out}/escaped"); }</style></head>
    <body><img id="own" src="/__ekorin/assets/logo.svg"><img src=${out}/unquoted><script>parent.ran = 1</script></body></html>`);
  const page = await browser.newPage();
  await page.goto(server.url);
  // Waits are made here: the page's own timers follow Ekorin's virtual clock.
  await page.evaluate(async () => {
    const f = document.createElement('iframe');
    f.src = '/__ekorin/composition/scenes/s.html';
    document.body.append(f);
    await new Promise((r) => { f.onload = r; });
  });
  await page.waitForTimeout(500);
  const seen = await page.evaluate(() => {
    const f = document.querySelector('iframe')!, d = f.contentDocument!;
    return { color: f.contentWindow!.getComputedStyle(d.body).color, own: (d.getElementById('own') as HTMLImageElement).naturalWidth, ran: (window as unknown as { ran?: number }).ran ?? null };
  });
  assert.deepEqual(seen, { color: 'rgb(1, 2, 3)', own: 7, ran: null });
  assert.deepEqual(hits, []);
  await page.close();
});

test('a shape file is drawn, but its markup runs nothing', async () => {
  const page = await browser.newPage();
  await page.goto(server.url);
  await page.evaluate(async () => {
    const { takePiece } = await import('/__ekorin/runtime/layers.js' as string);
    const markup = '<svg width="10" height="10" onload="window.ran=\'svg\'"><circle r="4"/><a href=" java&#10;script:window.ran=1"><rect width="3" height="3"/></a><script>window.ran=\'script\'</script></svg><img src="/x.png" onerror="window.ran=\'img\'">';
    const piece = takePiece(document, { id: 'l', source: '#card', mode: 'shape' }, 'shape', { width: 50, height: 40, shapes: [
      { type: 'svg', x: 0, y: 0, w: 10, h: 10, markup },
      { type: 'text', x: 1, y: 10, text: 'Hi', fill: '"><img src="/y.png" onerror="window.ran=\'fill\'">', fontFamily: 'Arial', fontSize: 10, fontWeight: 400, letterSpacing: 0 }] });
    piece.node.id = 'piece';
    document.body.append(piece.node);
  });
  await page.waitForTimeout(500);
  const seen = await page.evaluate(() => {
    const node = document.getElementById('piece')!;
    return { ran: (window as unknown as { ran?: string }).ran ?? null, circle: node.querySelector('circle')?.namespaceURI, link: node.querySelector('a')?.getAttribute('href') ?? null };
  });
  assert.deepEqual(seen, { ran: null, circle: 'http://www.w3.org/2000/svg', link: null });
  await page.close();
});
