// Shared helpers for the prototype scripts.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { extname, join, resolve } from 'node:path';

export const ROOT = resolve(import.meta.dirname, '..');
export const DIST = join(ROOT, 'dist');
export const OUT = join(ROOT, 'out');
export const FPS = 30, DURATION = 5, N = FPS * DURATION;
export const CAM = process.env.CAM || 'zoom';
export const ARGS = ['--force-color-profile=srgb', '--disable-gpu', '--font-render-hinting=none', '--disable-lcd-text',
  '--deterministic-mode', '--enable-begin-frame-control', '--run-all-compositor-stages-before-draw',
  '--disable-threaded-animation', '--disable-checker-imaging', '--disable-new-content-rendering-timeout'];
export const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.woff2': 'font/woff2', '.woff': 'font/woff', '.svg': 'image/svg+xml' };

export function serve() {
  const server = createServer(async (req, res) => {
    const path = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    const file = join(DIST, path.endsWith('/') ? path + 'index.html' : path);
    if (!file.startsWith(DIST)) { res.writeHead(403).end(); return; }
    try {
      const body = await readFile(file);
      res.writeHead(200, { 'content-type': MIME[extname(file)] || 'application/octet-stream' }).end(body);
    } catch { res.writeHead(404).end(); }
  });
  return new Promise((r) => server.listen(0, '127.0.0.1', () => r(server)));
}

export const sha = (buf) => createHash('sha256').update(buf).digest('hex');

export function ssim(a, b, crop) {
  const f = crop ? `[0]crop=${crop}[a];[1]crop=${crop}[b];[a][b]ssim` : 'ssim';
  const p = spawnSync('ffmpeg', ['-hide_banner', '-i', a, '-i', b, '-lavfi', f, '-f', 'null', '-'], { encoding: 'utf8' });
  const m = p.stderr.match(/All:([\d.]+)/);
  return m ? Number(m[1]) : null;
}

export function cropPng(src, dst, crop) {
  spawnSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-i', src, '-vf', `crop=${crop}`, dst]);
}

// A composition page driven by begin-frame control.
export async function open(browser, base, query) {
  const ctx = await browser.newContext({ viewport: { width: 1080, height: 1920 }, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => console.error('pageerror', e.message));
  const cdp = await ctx.newCDPSession(page);
  let ticks = 0;
  const frame = (opts = {}) => cdp.send('HeadlessExperimental.beginFrame', { frameTimeTicks: (ticks += 16), ...opts });
  const pump = setInterval(() => { frame().catch(() => {}); }, 16);
  await page.goto(`${base}/composition/index.html?${query}`);
  await page.waitForFunction(() => window.__ekc);
  await page.evaluate(() => window.__ekc.init);
  clearInterval(pump);

  // No frames are produced while seeking: the only frames the page sees are the ones below.
  // Before each capture, one frame with the projection hidden drops its compositor layers, so the
  // capture rasterizes them fresh. Without it, the raster scale of an animated layer depended on
  // the frames drawn before (frame 40 differed between sequential and random-order renders).
  async function shot(t) {
    if (t !== undefined) await page.evaluate((x) => window.__ekc.seek(x), t);
    await page.evaluate(() => { document.getElementById('proj').style.visibility = 'hidden'; });
    await frame();
    await page.evaluate(() => { document.getElementById('proj').style.visibility = ''; });
    // optimizeForSpeed: still lossless PNG, ~3x faster to encode (encoding dominated the frame cost).
    const r = await frame({ screenshot: { format: 'png', optimizeForSpeed: true } });
    if (!r.screenshotData) throw new Error(`no frame at t=${t}`);
    return Buffer.from(r.screenshotData, 'base64');
  }
  return { page, shot, close: () => ctx.close() };
}

export async function renderSequence(c, mp4, onFrame) {
  const hashes = [];
  let ff = null;
  if (mp4) {
    ff = spawn('ffmpeg', ['-y', '-hide_banner', '-loglevel', 'error', '-f', 'image2pipe', '-framerate', String(FPS), '-i', '-',
      '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-crf', '18', '-preset', 'medium', '-movflags', '+faststart', mp4]);
  }
  const t0 = performance.now();
  for (let f = 0; f < N; f++) {
    const png = await c.shot(f / FPS);
    hashes.push(sha(png));
    if (onFrame) onFrame(f, png);
    if (ff && !ff.stdin.write(png)) await new Promise((r) => ff.stdin.once('drain', r));
  }
  const msPerFrame = (performance.now() - t0) / N;
  if (ff) { ff.stdin.end(); await new Promise((r) => ff.on('close', r)); }
  return { hashes, msPerFrame: Math.round(msPerFrame) };
}

// Full pipeline: P browsers render interleaved frames (frame f -> worker f % P, forward seeks only),
// PNGs are delivered to one FFmpeg in frame order. Interleaving keeps the reorder buffer at ~P frames.
export async function renderParallel(launch, base, query, P, mp4) {
  const browsers = await Promise.all([...Array(P)].map(launch));
  const pages = await Promise.all(browsers.map((b) => open(b, base, query)));
  const ff = spawn('ffmpeg', ['-y', '-hide_banner', '-loglevel', 'error', '-f', 'image2pipe', '-framerate', String(FPS), '-i', '-',
    '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-crf', '18', '-preset', 'medium', '-movflags', '+faststart', mp4]);
  const hashes = new Array(N), ready = new Map();
  let next = 0, maxBuffered = 0;
  async function flush() {
    while (ready.has(next)) {
      const png = ready.get(next); ready.delete(next); next++;
      if (!ff.stdin.write(png)) await new Promise((r) => ff.stdin.once('drain', r));
    }
  }
  let writing = Promise.resolve();
  const t0 = performance.now();
  await Promise.all(pages.map(async (pc, k) => {
    for (let f = k; f < N; f += P) {
      const png = await pc.shot(f / FPS);
      hashes[f] = sha(png);
      ready.set(f, png);
      maxBuffered = Math.max(maxBuffered, ready.size);
      writing = writing.then(flush);
    }
  }));
  await writing;
  ff.stdin.end();
  await new Promise((r) => ff.on('close', r));
  const msPerFrame = Math.round((performance.now() - t0) / N);
  await Promise.all(browsers.map((b) => b.close()));
  return { hashes, msPerFrame, maxBuffered };
}

export function shuffled(n, seed) {
  const a = [...Array(n).keys()];
  let s = seed;
  for (let i = a.length - 1; i > 0; i--) {
    s = (s * 1103515245 + 12345) & 0x7fffffff;
    const j = s % (i + 1);
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

