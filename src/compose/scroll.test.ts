// A layer over an app that has scrolled stays exactly on its element (the projection is zoomed).
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from '../tools.ts';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { join } from 'node:path';

test('a layer covers its element in a zoomed page that has scrolled', async () => {
  const dir = join(import.meta.dirname, 'runtime');
  const server = createServer(async (q, r) => {
    if (q.url === '/') return r.writeHead(200, { 'content-type': 'text/html' }).end('<!doctype html><html style="zoom:2"><body style="margin:0;height:3000px"><div id="a" style="position:absolute;top:300px;left:20px;width:80px;height:30px;background:red"></div></body></html>');
    return r.writeHead(200, { 'content-type': 'text/javascript' }).end(await readFile(join(dir, q.url!.slice(1))));
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
  after(() => { server.closeAllConnections(); server.close(); });
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ viewport: { width: 600, height: 600 } });
    await page.goto(`http://127.0.0.1:${(server.address() as { port: number }).port}/`);
    const boxes = await page.evaluate(async () => {
      scrollTo(0, 100);
      const m = await import('/layers.js' as string);
      const el = document.getElementById('a')!, box = (e: Element) => { const r = e.getBoundingClientRect(); return [r.left, r.top, r.width, r.height].map(Math.round); };
      await m.drawLayers(document, [{ id: 'l', source: '#a', mode: 'live', keyframes: [{ t: 0 }] }], 0, {});
      return { scroll: scrollY, element: box(el), layer: box(document.querySelector('[data-ek-layer="l"]')!) };
    });
    assert.ok(boxes.scroll > 0);
    assert.deepEqual(boxes.layer, boxes.element);
  } finally { await browser.close(); }
});
