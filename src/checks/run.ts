// Runs the doc 02 §7 checks on every keyframe of a composition, in a normal headless Chromium.
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { chromium } from 'playwright';
import type { Timeline } from '../compose/timeline.ts';
import type { Steps } from '../cli/steps.ts';
import { evaluateItem, keyframesOf, safeArea, type CheckResult, type Keyframe, type Measured, type Rgb } from './checks.ts';

const ARGS = ['--force-color-profile=srgb', '--disable-gpu', '--font-render-hinting=none', '--disable-lcd-text'];

export interface KeyframeResult { t: number; reason: string; image?: string; checks: CheckResult[] }
export interface CheckRun { ok: boolean; safeArea: string; safeAreaSources: string[]; keyframes: KeyframeResult[] }

type Ekc = {
  init: Promise<void>; seek(t: number): Promise<void>;
  inspect(q: { selectors: string[]; captions: string[] }): Measured[];
  textHidden(on: boolean, q: { selectors?: string[]; captions?: string[] }): void;
  samplePixels(b64: string): Promise<Rgb[]>;
};

export async function runChecks(o: {
  url: string; timeline: Timeline; routes: Record<string, Steps>;
  brief: { platforms?: unknown; safe_zone?: unknown }; imagesDir?: string;
}): Promise<CheckRun> {
  const { width, height } = o.timeline.video;
  const area = safeArea(o.brief, width, height);
  const browser = await chromium.launch({ args: ARGS });
  const keyframes: KeyframeResult[] = [];
  try {
    const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 1 });
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(o.url);
    await page.waitForFunction(() => (window as unknown as { __ekc?: unknown }).__ekc, null, { timeout: 60_000 });
    await page.evaluate(() => (window as unknown as { __ekc: Ekc }).__ekc.init);

    for (const [n, kf] of keyframesOf(o.timeline, o.routes).entries()) {
      await page.evaluate((t) => (window as unknown as { __ekc: Ekc }).__ekc.seek(t), kf.t);
      const result: KeyframeResult = { t: kf.t, reason: kf.reason, checks: [] };
      if (o.imagesDir) {
        result.image = `${String(n + 1).padStart(2, '0')}-${kf.t.toFixed(2)}s.png`;
        writeFileSync(join(o.imagesDir, result.image), await page.screenshot());
      }
      const items = await page.evaluate((q) => (window as unknown as { __ekc: Ekc }).__ekc.inspect(q), { selectors: kf.targets, captions: kf.captions });
      for (const item of items) result.checks.push(...evaluateItem(item, { area, width, height, background: await background(page, item) }));
      if (errors.length) result.checks.push({ check: 'page-error', target: 'composition', measured: errors.splice(0).join('; '), threshold: 'none', result: 'fail' });
      keyframes.push(result);
    }
  } finally {
    await browser.close();
  }
  const ok = keyframes.every((k) => k.checks.every((c) => c.result === 'pass'));
  return { ok, safeArea: area.preset, safeAreaSources: area.sources, keyframes };

  async function background(page: import('playwright').Page, item: Measured): Promise<Rgb[]> {
    if (!item.exists || !item.rect) return [];
    const r = item.rect;
    const x = Math.max(0, Math.floor(r.x)), y = Math.max(0, Math.floor(r.y));
    const w = Math.min(width, Math.ceil(r.x + r.w)) - x, h = Math.min(height, Math.ceil(r.y + r.h)) - y;
    if (w <= 0 || h <= 0) return [];
    const q = item.kind === 'caption' ? { captions: [item.id] } : { selectors: [item.id] };
    await page.evaluate((a) => (window as unknown as { __ekc: Ekc }).__ekc.textHidden(true, a), q);
    try {
      const png = await page.screenshot({ clip: { x, y, width: w, height: h } });
      return await page.evaluate((b) => (window as unknown as { __ekc: Ekc }).__ekc.samplePixels(b), png.toString('base64'));
    } finally {
      await page.evaluate((a) => (window as unknown as { __ekc: Ekc }).__ekc.textHidden(false, a), q);
    }
  }
}

export function formatChecks(run: CheckRun): string {
  const lines = [`Safe area: ${run.safeArea}${run.safeAreaSources.length ? ` (${run.safeAreaSources.join('; ')})` : ''}`];
  for (const k of run.keyframes) {
    const failed = k.checks.filter((c) => c.result === 'fail');
    lines.push(`${failed.length ? 'FAIL' : 'ok  '} ${k.t.toFixed(2)} s  ${k.reason}${k.image ? `  (${k.image})` : ''}`);
    for (const c of failed) lines.push(`       ${c.check} ${c.target}: ${c.measured} (needs ${c.threshold})`);
  }
  return lines.join('\n');
}

export type { Keyframe };
