// Render engine (doc 02 §6), from the prototype: begin-frame capture, one browser per worker, frames
// interleaved (frame f -> worker f % P, forward seeks only), a reorder buffer feeding one FFmpeg.
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chromium, type Browser } from 'playwright';

export const CHROMIUM_ARGS = ['--force-color-profile=srgb', '--disable-gpu', '--font-render-hinting=none', '--disable-lcd-text',
  '--deterministic-mode', '--enable-begin-frame-control', '--run-all-compositor-stages-before-draw',
  '--disable-threaded-animation', '--disable-checker-imaging', '--disable-new-content-rendering-timeout'];

export interface RenderOptions {
  url: string;                       // composition page
  width: number; height: number;
  fps: number; duration: number;
  out: string;                       // MP4 path
  workers?: number;
}
export interface RenderResult { frames: number; hashes: string[]; msPerFrame: number; failures: unknown[]; errors: string[] }

export function ffmpegAvailable(): boolean {
  return spawnSync('ffmpeg', ['-version'], { stdio: 'ignore' }).status === 0;
}

const sha = (b: Buffer) => createHash('sha256').update(b).digest('hex');

async function openComposition(browser: Browser, o: RenderOptions, errors: string[]) {
  const ctx = await browser.newContext({ viewport: { width: o.width, height: o.height }, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(e.message));
  const cdp = await ctx.newCDPSession(page);
  let ticks = 0;
  const frame = (opts: object = {}) =>
    cdp.send('HeadlessExperimental.beginFrame' as never, { frameTimeTicks: (ticks += 16), ...opts } as never) as Promise<{ screenshotData?: string }>;
  // Frames are pumped only while the page loads; seeks draw nothing (doc 02 §6). Chromium accepts one
  // begin-frame at a time, so the pump skips while one is in flight and the first capture waits for it.
  let inFlight: Promise<unknown> = Promise.resolve();
  let busy = false;
  const pump = setInterval(() => {
    if (busy) return;
    busy = true;
    inFlight = frame().catch(() => {}).finally(() => { busy = false; });
  }, 16);
  try {
    await page.goto(o.url);
    await page.waitForFunction(() => (window as unknown as { __ekc?: unknown }).__ekc, null, { timeout: 60_000 });
    await page.evaluate(() => (window as unknown as { __ekc: { init: Promise<void> } }).__ekc.init);
  } finally {
    clearInterval(pump);
    await inFlight;
  }
  async function shot(t: number): Promise<Buffer> {
    await page.evaluate((x) => (window as unknown as { __ekc: { seek(t: number): Promise<void> } }).__ekc.seek(x), t);
    // One frame with the projection hidden drops its layers, so the capture rasterizes them fresh.
    await page.evaluate(() => { document.getElementById('proj')!.style.visibility = 'hidden'; });
    await frame();
    await page.evaluate(() => { document.getElementById('proj')!.style.visibility = ''; });
    const r = await frame({ screenshot: { format: 'png', optimizeForSpeed: true } });
    if (!r.screenshotData) throw new Error(`no frame captured at t=${t}`);
    return Buffer.from(r.screenshotData, 'base64');
  }
  const failures = () => page.evaluate(() => (window as unknown as { __ekc: { failures(): unknown[] } }).__ekc.failures());
  return { shot, failures };
}

export async function renderComposition(o: RenderOptions): Promise<RenderResult> {
  const P = Math.max(1, o.workers ?? 2);
  const N = Math.max(1, Math.round(o.duration * o.fps));
  const errors: string[] = [];
  const browsers = await Promise.all([...Array(P)].map(() => chromium.launch({ args: CHROMIUM_ARGS })));
  const ff = spawn('ffmpeg', ['-y', '-hide_banner', '-loglevel', 'error', '-f', 'image2pipe', '-framerate', String(o.fps), '-i', '-',
    '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-crf', '18', '-preset', 'medium', '-movflags', '+faststart', o.out]);
  let ffError = '';
  ff.stderr.on('data', (d) => { ffError += d; });
  const closed = new Promise<number | null>((r) => ff.on('close', r));
  try {
    const pages = await Promise.all(browsers.map((b) => openComposition(b, o, errors)));
    const hashes: string[] = new Array(N);
    const ready = new Map<number, Buffer>();
    let next = 0;
    let writing = Promise.resolve();
    const flush = async () => {
      while (ready.has(next)) {
        const png = ready.get(next)!; ready.delete(next); next++;
        if (!ff.stdin.write(png)) await new Promise((r) => ff.stdin.once('drain', r));
      }
    };
    const t0 = performance.now();
    await Promise.all(pages.map(async (pc, k) => {
      for (let f = k; f < N; f += P) {
        const png = await pc.shot(f / o.fps);
        hashes[f] = sha(png);
        ready.set(f, png);
        writing = writing.then(flush);
      }
    }));
    await writing;
    ff.stdin.end();
    if ((await closed) !== 0) throw new Error(`ffmpeg failed: ${ffError.trim()}`);
    const failures = (await Promise.all(pages.map((p) => p.failures()))).flat();
    return { frames: N, hashes, msPerFrame: Math.round((performance.now() - t0) / N), failures, errors };
  } finally {
    if (ff.exitCode === null) ff.kill();
    await Promise.all(browsers.map((b) => b.close()));
  }
}
