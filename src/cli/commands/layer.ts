// ekorin layer convert <id>: a live layer to shape mode (doc 02 §3b). At the layer's last keyframe the
// element is captured as the app draws it (layer off) and as shapes in place; the shape file is only
// written when the two crops reach SSIM >= 0.99 (fidelity guard, before any edit). The pose is reset
// for both captures so the comparison is of the same box.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { chromium } from 'playwright';
import { CliError, commit, findWorkspace, readSource, type Io } from '../workspace.ts';
import { prepare, session } from './compose.ts';
import { ffmpegAvailable } from '../../render/render.ts';
import { ARGS } from '../../checks/run.ts';
import { serialize } from '../../studio/core.ts';
import { SSIM_MIN, shapeFile, type Layer, type ShapeFile } from '../../compose/layers.ts';

const PAD = 24;

/** Mean SSIM of two images of the same size (FFmpeg's ssim filter). */
export function ssim(a: string, b: string): number {
  const p = spawnSync('ffmpeg', ['-hide_banner', '-i', a, '-i', b, '-lavfi', 'ssim', '-f', 'null', '-'], { encoding: 'utf8' });
  const m = p.stderr.match(/All:([\d.]+)/);
  if (!m) throw new CliError(`ssim failed: ${p.stderr.trim().split('\n').at(-1)}`);
  return Number(m[1]);
}

type Ekc = {
  init: Promise<void>; seek(t: number): Promise<void>;
  vectorizeLayer(id: string): Promise<{ width: number; height: number; shapes: ShapeFile['shapes']; unsupported: string[] }>;
  layerMode(id: string, mode: string, shape?: unknown): void;
  layerBox(id: string): { x: number; y: number; w: number; h: number } | null;
};

export async function layer(args: string[], io: Io): Promise<number> {
  const { positionals } = parseArgs({ args, allowPositionals: true, options: {} });
  const [sub, id] = positionals;
  if (sub !== 'convert' || !id) throw new CliError('usage: ekorin layer convert <layer id>');
  const ws = findWorkspace(io.cwd);
  convertible(ws, id);
  return session(ws, undefined, async (url) => { io.log(await convertLayer(ws, id, url)); return 0; });
}

/** The layer to convert, or why it cannot be. */
function convertible(ws: string, id: string): Layer {
  const l = (prepare(ws).timeline.tracks.layers ?? []).find((x) => x.id === id);
  if (!l) throw new CliError(`no layer ${id} in composition/timeline.json`);
  if (l.mode === 'shape') throw new CliError(`layer ${id} is already a shape (${shapeFile(id)})`);
  if (!ffmpegAvailable()) throw new CliError('ffmpeg was not found on PATH');
  return l;
}

/**
 * Converts layer `id` of the saved timeline with the composition served at `url` (a running session:
 * the CLI's own, or Studio's); writes the shape file, sets mode shape and commits. Returns the report.
 */
export async function convertLayer(ws: string, id: string, url: string): Promise<string> {
  const l = convertible(ws, id);
  const tl = prepare(ws).timeline;
  const t = l.keyframes.at(-1)!.t;
  const tmp = mkdtempSync(join(tmpdir(), 'ekorin-layer-'));
  try {
    {
      const { width, height } = tl.video;
      const browser = await chromium.launch({ args: ARGS });
      try {
        const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 1 });
        await page.goto(url);
        await page.waitForFunction(() => (window as unknown as { __ekc?: unknown }).__ekc, null, { timeout: 60_000 });
        await page.evaluate(() => (window as unknown as { __ekc: Ekc }).__ekc.init);
        await page.evaluate((x) => (window as unknown as { __ekc: Ekc }).__ekc.layerMode(x, 'live'), id);
        await page.evaluate((x) => (window as unknown as { __ekc: Ekc }).__ekc.seek(x), t);
        const box = await page.evaluate((x) => (window as unknown as { __ekc: Ekc }).__ekc.layerBox(x), id);
        if (!box) throw new CliError(`layer ${id}: ${l.source} is not visible at ${t} s`);
        const x = Math.max(0, Math.floor(box.x - PAD)), y = Math.max(0, Math.floor(box.y - PAD));
        const clip = { x, y, width: Math.min(width, Math.ceil(box.x + box.w + PAD)) - x, height: Math.min(height, Math.ceil(box.y + box.h + PAD)) - y };
        writeFileSync(join(tmp, 'live.png'), await page.screenshot({ clip }));
        await page.evaluate((x) => (window as unknown as { __ekc: Ekc }).__ekc.layerMode(x, 'off'), id);
        await page.evaluate((x) => (window as unknown as { __ekc: Ekc }).__ekc.seek(x), t);
        writeFileSync(join(tmp, 'original.png'), await page.screenshot({ clip }));
        const doc = await page.evaluate((x) => (window as unknown as { __ekc: Ekc }).__ekc.vectorizeLayer(x), id);
        await page.evaluate(([x, d]) => (window as unknown as { __ekc: Ekc }).__ekc.layerMode(x as string, 'shape', d), [id, doc] as const);
        await page.evaluate((x) => (window as unknown as { __ekc: Ekc }).__ekc.seek(x), t);
        writeFileSync(join(tmp, 'shape.png'), await page.screenshot({ clip }));
        const score = Math.round(ssim(join(tmp, 'original.png'), join(tmp, 'shape.png')) * 10000) / 10000;
        const live = Math.round(ssim(join(tmp, 'original.png'), join(tmp, 'live.png')) * 10000) / 10000;
        if (score < SSIM_MIN) throw new CliError(`layer ${id}: the shapes differ from the element (SSIM ${score}, needs ${SSIM_MIN}); it stays live`);

        const file: ShapeFile = {
          format: 'ekorin.shape/1',
          origin: { scene: l.scene, source: l.source, t, sourceCommit: readSource(ws).commit, sha256: createHash('sha256').update(JSON.stringify(doc.shapes)).digest('hex') },
          ssim: score, unsupported: doc.unsupported, width: doc.width, height: doc.height, shapes: doc.shapes, original: doc.shapes,
        };
        mkdirSync(join(ws, 'composition', 'shapes'), { recursive: true });
        writeFileSync(join(ws, shapeFile(id)), JSON.stringify(file, null, 2) + '\n');
        const tlFile = join(ws, 'composition', 'timeline.json');
        const raw = JSON.parse(readFileSync(tlFile, 'utf8'));
        (raw.tracks.layers as Layer[]).find((x) => x.id === id)!.mode = 'shape';
        writeFileSync(tlFile, serialize(raw));
        commit(ws, `layer ${id} to shape`);
        return [
          ...(doc.unsupported.length ? [`warning: not vectorized (the SSIM still passed): ${doc.unsupported.join(', ')}`] : []),
          `Layer ${id} is now a shape: ${shapeFile(id)} (${doc.shapes.length} shapes, SSIM ${score}; live clone SSIM ${live}). Presentation edits are free; text and image changes need evidence or confirmed.`,
        ].join('\n');
      } finally {
        await browser.close();
      }
    }
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}
