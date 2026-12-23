// Vectorizer coverage (doc 02 §16, layer-fidelity): each fixture is drawn by the browser, then as shapes in
// place through the runtime's own drawLayers, at the projection's CSS zoom; SSIM of the two crops >= 0.99.
import { test, after, before } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Browser, Page } from 'playwright';
import { FFMPEG, chromium } from '../../tools.ts';

const RUNTIME = import.meta.dirname;
const ZOOM = 2;
const SVG = (body: string) => `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40">${body}</svg>`)}`;
const PIC = SVG('<rect width="40" height="40" fill="#2a6"/><circle cx="20" cy="20" r="12" fill="#fd4"/>');

export const FIXTURES: Record<string, string> = {
  'card': `<div class="fx" style="width:180px;padding:12px;background:#fff;border:1px solid #dde;border-radius:12px;box-shadow:0 4px 12px rgba(0,0,0,.15)">
    <img src="${PIC}" style="width:100%;height:90px;object-fit:cover;border-radius:8px"><b style="font:600 15px system-ui">Halvar C4</b><div style="font:13px system-ui;color:#555">180 / day</div></div>`,
  'radii': `<div class="fx" style="width:160px;height:90px;background:#3a6ff7;border-radius:30px 4px 18px 0"></div>`,
  'radii-elliptic': `<div class="fx" style="width:160px;height:90px;background:#e44;border-radius:50% / 30%"></div>`,
  'borders': `<div class="fx" style="width:150px;height:80px;background:#fff;border-top:4px solid #d22;border-right:2px solid #22d;border-bottom:6px solid #2a2;border-left:0"></div>`,
  'border-dashed': `<div class="fx" style="width:150px;height:80px;background:#fff;border:3px dashed #333;border-radius:10px"></div>`,
  'outline': `<div class="fx" style="margin:8px;width:120px;height:60px;background:#eef;outline:3px solid #f80;outline-offset:3px"></div>`,
  'opacity': `<div class="fx" style="width:160px;padding:10px;background:#123;color:#fff;opacity:.55;font:16px system-ui">Half visible</div>`,
  'overflow': `<div class="fx" style="width:140px;height:80px;overflow:hidden;border-radius:16px;background:#ddd"><div style="width:220px;height:120px;margin:-10px;background:linear-gradient(90deg,#f0a,#0af)"></div></div>`,
  'transform': `<div class="fx" style="width:160px;height:100px;background:#f4f4f4;padding:10px;box-sizing:border-box"><div style="width:60px;height:40px;background:#e63;transform:rotate(12deg) translateX(20px)"></div></div>`,
  'backgrounds': `<div class="fx" style="width:180px;height:100px;background:radial-gradient(circle at 30% 40%, rgba(255,255,255,.8), transparent 60%), linear-gradient(135deg,#406,#c37)"></div>`,
  'bg-image': `<div class="fx" style="width:180px;height:100px;background:#eee url('${PIC}') center / 60px 60px no-repeat;border-radius:8px"></div>`,
  'shadows': `<div class="fx" style="margin:20px;width:140px;height:70px;background:#fff;border-radius:10px;box-shadow:0 2px 4px rgba(0,0,0,.3), 0 10px 20px rgba(30,60,200,.35), inset 0 0 0 3px #fa0"></div>`,
  'text-style': `<div class="fx" style="width:220px;font:italic 600 18px system-ui;color:rgba(20,20,120,.8);text-transform:uppercase;text-decoration:underline;text-align:center;text-shadow:1px 1px 0 #fc0">Fast lens rental</div>`,
  'text-right': `<div class="fx" style="width:220px;font:15px/1.4 system-ui;text-align:right;color:#222">Two short lines that wrap on the right edge</div>`,
  'inputs': `<div class="fx" style="width:220px;display:grid;gap:6px;font:14px system-ui"><input value="Street kit" style="font:inherit;padding:4px;border:1px solid #999;border-radius:4px"><input placeholder="Search" style="font:inherit;padding:4px;border:1px solid #999;border-radius:4px"><textarea style="font:inherit;height:36px;border:1px solid #999">Notes</textarea><select style="font:inherit"><option>Lenses</option></select></div>`,
  'pseudo': `<style>.badge::before{content:"NEW";display:inline-block;margin-right:6px;padding:2px 6px;border-radius:6px;background:#e22;color:#fff;font:700 11px system-ui}.badge::after{content:"";display:inline-block;width:10px;height:10px;margin-left:6px;border-radius:50%;background:#2a2}</style>
    <div class="fx badge" style="width:200px;font:15px system-ui;color:#111">Halvar C4</div>`,
  'picture': `<div class="fx" style="width:120px"><picture><source srcset="${PIC}"><img src="${SVG('<rect width="40" height="40" fill="#000"/>')}" style="width:120px;height:120px;display:block"></picture></div>`,
  'canvas': `<div class="fx" style="width:120px"><canvas width="120" height="60" style="display:block"></canvas></div>
    <script>const g=document.querySelector('canvas').getContext('2d');g.fillStyle='#08f';g.fillRect(0,0,120,60);g.fillStyle='#fff';g.fillRect(20,15,80,30);</script>`,
  'svg-use': `<svg width="0" height="0" style="position:absolute"><symbol id="star" viewBox="0 0 10 10"><path d="M5 0 6.5 3.5 10 4 7.5 6.5 8 10 5 8 2 10 2.5 6.5 0 4 3.5 3.5Z" fill="#fb0"/></symbol></svg>
    <div class="fx" style="width:100px;height:60px;background:#225;display:flex;align-items:center;justify-content:center"><svg width="40" height="40"><use href="#star"/></svg></div>`,
};

const page = (body: string) => `<!doctype html><html style="zoom:${ZOOM}"><head><meta charset="utf-8">
<style>html,body{margin:0;background:#f3f1ec}body{padding:30px}</style></head><body>${body}</body></html>`;

let browser: Browser;
const work = mkdtempSync(join(tmpdir(), 'ekorin-vectorize-'));
before(async () => { browser = await chromium.launch({ args: ['--force-color-profile=srgb', '--font-render-hinting=none', '--disable-lcd-text'] }); });
after(async () => { await browser?.close(); rmSync(work, { recursive: true, force: true }); });

function ssim(a: string, b: string): number {
  const p = spawnSync(FFMPEG, ['-hide_banner', '-i', a, '-i', b, '-lavfi', 'ssim', '-f', 'null', '-'], { encoding: 'utf8' });
  return Number(p.stderr.match(/All:([\d.]+)/)?.[1] ?? 0);
}

async function open(html: string): Promise<Page> {
  const p = await browser.newPage({ viewport: { width: 700, height: 600 }, deviceScaleFactor: 1 });
  await p.route('http://fx.test/**', (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === '/') return route.fulfill({ contentType: 'text/html', body: html });
    return route.fulfill({ contentType: 'text/javascript', body: readFileSync(join(RUNTIME, path.slice(1))) });
  });
  await p.goto('http://fx.test/');
  await p.evaluate(() => document.fonts.ready);
  return p;
}

/** SSIM of a fixture drawn by the browser vs its shapes drawn in place, plus what the vectorizer could not do. */
export async function fidelity(name: string): Promise<{ ssim: number; unsupported: string[]; shapes: number }> {
  const p = await open(page(FIXTURES[name]));
  try {
    const box = await p.locator('.fx').boundingBox();
    const pad = 24;
    const clip = { x: Math.max(0, box!.x - pad), y: Math.max(0, box!.y - pad), width: box!.width + 2 * pad, height: box!.height + 2 * pad };
    writeFileSync(join(work, `${name}-a.png`), await p.screenshot({ clip }));
    const r = await p.evaluate(async () => {
      const { vectorize } = await import('/vectorize.js');
      const { drawLayers } = await import('/layers.js');
      const doc = await vectorize(document, document.querySelector('.fx'));
      await drawLayers(document, [{ id: 'fx', source: '.fx', mode: 'shape', keyframes: [] }], 0, { fx: doc });
      return { unsupported: doc.unsupported ?? [], shapes: doc.shapes.length };
    });
    writeFileSync(join(work, `${name}-b.png`), await p.screenshot({ clip }));
    return { ssim: ssim(join(work, `${name}-a.png`), join(join(work, `${name}-b.png`))), ...r };
  } finally {
    await p.close();
  }
}

for (const name of Object.keys(FIXTURES)) {
  test(`vectorize ${name}: SSIM >= 0.99`, async () => {
    const r = await fidelity(name);
    if (process.env.EKORIN_FX_OUT) for (const s of ['a', 'b']) writeFileSync(join(process.env.EKORIN_FX_OUT, `${name}-${s}.png`), readFileSync(join(work, `${name}-${s}.png`)));
    assert.ok(r.ssim >= 0.99, `${name}: SSIM ${r.ssim} (${r.shapes} shapes)`);
  });
}

test('unsupported CSS is listed, not refused', async () => {
  const p = await open(page(`<div class="fx" style="width:100px;height:50px;background:#36c;filter:blur(1px);mix-blend-mode:multiply"><video width="40" height="20"></video></div>`));
  try {
    const u = await p.evaluate(async () => (await (await import('/vectorize.js')).vectorize(document, document.querySelector('.fx'))).unsupported);
    assert.deepEqual(u, ['filter', 'mix-blend-mode', 'video']);
  } finally {
    await p.close();
  }
});
