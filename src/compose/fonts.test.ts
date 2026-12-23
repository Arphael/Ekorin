// What Ekorin draws uses its own font, not one of the machine's.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { CDPSession } from 'playwright';
import { INDEX_HTML } from '../cli/commands/compose.ts';
import { chromium } from '../tools.ts';
import { TEMPLATES, sceneFromTemplate, validateScene } from './scenes.ts';
import { startCompositionServer } from './server.ts';

const ws = mkdtempSync(join(tmpdir(), 'ekorin-fonts-'));
mkdirSync(join(ws, 'composition', 'scenes'), { recursive: true });
writeFileSync(join(ws, 'composition', 'index.html'), INDEX_HTML);
writeFileSync(join(ws, 'composition', 'styles.css'), '');
writeFileSync(join(ws, 'composition', 'timeline.json'), JSON.stringify({
  schema: 'ekorin.timeline/1', video: { width: 640, height: 360, fps: 25, duration: 2 }, projection: { viewport: [320, 180], scale: 2 },
  scenes: [{ id: 'intro', kind: 'free', start: 0, end: 2 }],
  tracks: { camera: [], cursor: [], actions: [], audio: [], captions: [
    { id: 'box', start: 0, end: 2, text: 'Caption Łódź' },
    { id: 'title', start: 0, end: 2, style: 'title', text: 'Title' }] },
}));
writeFileSync(join(ws, 'composition', 'scenes', 'intro.html'), sceneFromTemplate('outro', { title: 'Scene', cta: 'Go' }));
const dev = createServer((_q, res) => res.writeHead(200, { 'content-type': 'text/html' }).end('<!doctype html><html><head></head><body></body></html>'));
await new Promise<void>((r) => dev.listen(0, '127.0.0.1', () => r()));
const server = await startCompositionServer({ workspace: ws, devUrl: `http://127.0.0.1:${(dev.address() as { port: number }).port}` });
const browser = await chromium.launch();
after(async () => { await browser.close(); await server.close(); dev.closeAllConnections(); dev.close(); rmSync(ws, { recursive: true, force: true }); });

/** The fonts the browser really drew the element's text with. */
async function drawn(cdp: CDPSession, expression: string) {
  const { result } = await cdp.send('Runtime.evaluate', { expression });
  const { nodeId } = await cdp.send('DOM.requestNode', { objectId: result.objectId! });
  const { fonts } = await cdp.send('CSS.getPlatformFontsForNode', { nodeId });
  return fonts.map((f) => [f.familyName, f.isCustomFont]);
}

test('captions, titles and free scenes are drawn with the bundled font', async () => {
  const page = await browser.newPage({ viewport: { width: 640, height: 360 } });
  await page.goto(`${server.url}/__ekorin/composition/index.html`);
  await page.waitForFunction(() => (window as never as { __ekc?: unknown }).__ekc);
  await page.evaluate(() => (window as never as { __ekc: { init: Promise<void>; seek(t: number): Promise<void> } }).__ekc.init);
  await page.evaluate(() => (window as never as { __ekc: { seek(t: number): Promise<void> } }).__ekc.seek(1.5));
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('DOM.enable'); await cdp.send('CSS.enable'); await cdp.send('DOM.getDocument', { depth: -1, pierce: true });
  for (const el of ['document.querySelector("[data-caption=box]")', 'document.querySelector("[data-caption=title]")',
    'document.getElementById("scene").contentDocument.querySelector("h2")', 'document.getElementById("scene").contentDocument.querySelector(".cta")']) {
    const fonts = await drawn(cdp, el);
    assert.ok(fonts.length, `${el}: no text drawn`);
    for (const [name, custom] of fonts) assert.ok(custom && /Inter/.test(String(name)), `${el}: ${name}`);
  }
});

test('the templates name no system font and pass the scene rules', () => {
  for (const t of TEMPLATES) {
    const html = sceneFromTemplate(t, { title: 'A' });
    assert.doesNotMatch(html, /system-ui/);
    assert.deepEqual(validateScene('s', html.replace('data-evidence=""', 'data-evidence="x"'), () => true), []);
  }
  assert.equal(validateScene('s', '<link rel="stylesheet" href="/__ekorin/runtime/other.css">', () => true).length, 1);
});
