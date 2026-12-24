// Runs the doc 02 §7 checks on every keyframe of a composition, in a normal headless Chromium.
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { chromium } from '../tools.ts';
import type { Timeline } from '../compose/timeline.ts';
import type { Steps } from '../cli/steps.ts';
import { captionClashes, evaluateItem, scrolls, hiddenShare, keyframesOf, occlusions, safeArea, timingChecks, type CheckResult, type Keyframe, type Measured, type Rgb } from './checks.ts';

import { finishTiming, lookTimes, seenChecks, type Look } from './finish.ts';

export const ARGS = ['--force-color-profile=srgb', '--disable-gpu', '--font-render-hinting=none', '--disable-lcd-text'];

export interface KeyframeResult { t: number; reason: string; image?: string; checks: CheckResult[] }
export interface CheckRun { ok: boolean; safeArea: string; safeAreaSources: string[]; keyframes: KeyframeResult[] }

type Ekc = {
  init: Promise<void>; seek(t: number): Promise<void>; update(tl: Timeline): Promise<void>;
  inspect(q: { selectors: string[]; captions: string[]; layers?: string[] }): Measured[];
  textHidden(on: boolean, q: { selectors?: string[]; captions?: string[]; layers?: string[] }): void;
  layerBox(id: string): { x: number; y: number; w: number; h: number } | null;
  look(): Omit<Look, 't'>;
  related(id: string, selectors: string[]): string[];
  samplePixels(b64: string): Promise<Rgb[]>;
};

export async function runChecks(o: {
  url: string; timeline: Timeline; routes: Record<string, Steps>;
  brief: { platforms?: unknown; safe_zone?: unknown }; imagesDir?: string; sceneTexts?: Record<string, string[]>;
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
    // The timeline checked may be Studio's unsaved one: the page loads the saved file first.
    await page.evaluate((t) => (window as unknown as { __ekc: Ekc }).__ekc.update(t), o.timeline);

    for (const [n, kf] of keyframesOf(o.timeline, o.routes, o.sceneTexts).entries()) {
      const result: KeyframeResult = { t: kf.t, reason: kf.reason, checks: [] };
      if (kf.before?.layers.length) {
        await page.evaluate((t) => (window as unknown as { __ekc: Ekc }).__ekc.seek(t), kf.before.t);
        const targets = await page.evaluate((q) => (window as unknown as { __ekc: Ekc }).__ekc.inspect(q), { selectors: kf.before.targets, captions: [] });
        result.checks.push(...occlusions(await layerBoxes(page, kf.before.layers, kf.before.targets), targets)
          .map((c) => ({ ...c, measured: `${c.measured} just before the action` })));
      }
      await page.evaluate((t) => (window as unknown as { __ekc: Ekc }).__ekc.seek(t), kf.t);
      if (o.imagesDir) {
        result.image = `${String(n + 1).padStart(2, '0')}-${kf.t.toFixed(2)}s.png`;
        writeFileSync(join(o.imagesDir, result.image), await page.screenshot());
      }
      const items = await page.evaluate((q) => (window as unknown as { __ekc: Ekc }).__ekc.inspect(q), { selectors: kf.targets, captions: kf.captions, layers: kf.layers ?? [] });
      const boxes = await layerBoxes(page, kf.layers ?? [], kf.targets);
      for (const item of items) {
        const checks = evaluateItem(item, { area, width, height, background: await background(page, item), passing: item.kind === 'layer' && (o.timeline.tracks.layers ?? []).some((l) => l.id === item.id.split(':')[1] && scrolls(l)) });
        // Contrast is measured without the layers above; an item they hide whole has nothing left to read.
        const above = item.kind === 'projection' ? boxes.filter((l) => !l.related.includes(item.id)) : item.kind === 'layer' ? boxes.slice(boxes.findIndex((l) => l.id === item.id.split(':')[1]) + 1) : [];
        const gone = !!item.rect && hiddenShare(item.rect, above.map((l) => l.box)) >= 0.95;
        result.checks.push(...(gone ? checks.filter((c) => c.check !== 'contrast') : checks));
      }
      result.checks.push(...occlusions(boxes, items));
      if (kf.captions.length) {
        // A title is compared with every piece in sight, also with those that move.
        const more = (kf.drawn ?? []).filter((id) => !kf.layers?.includes(id));
        const texts = more.length ? await page.evaluate((q) => (window as unknown as { __ekc: Ekc }).__ekc.inspect(q), { selectors: [], captions: [], layers: more }) : [];
        result.checks.push(...captionClashes([...items, ...texts], [...boxes, ...await layerBoxes(page, more, [])]));
      }
      if (errors.length) result.checks.push({ check: 'page-error', target: 'composition', measured: errors.splice(0).join('; '), threshold: 'none', result: 'fail' });
      keyframes.push(result);
    }
    // Between the keyframes: what is seen while the pieces of a stage scene change (warnings).
    const looks: Look[] = [];
    for (const t of lookTimes(o.timeline)) {
      looks.push({ t, ...await page.evaluate(async (x) => {
        const ekc = (window as unknown as { __ekc: Ekc }).__ekc;
        await ekc.seek(x);
        return ekc.look();
      }, t) });
    }
    keyframes.push(...seenChecks(looks, Object.fromEntries((o.timeline.tracks.layers ?? []).filter((l) => l.overlap).map((l) => [l.id, l.overlap!]))));
  } finally {
    await browser.close();
  }
  keyframes.push(...timingChecks(o.timeline), ...finishTiming(o.timeline));
  keyframes.sort((a, b) => a.t - b.t);
  const ok = keyframes.every((k) => k.checks.every((c) => c.result !== 'fail'));
  return { ok, safeArea: area.preset, safeAreaSources: area.sources, keyframes };

  async function layerBoxes(page: import('playwright').Page, ids: string[], targets: string[]) {
    const out = [];
    for (const id of ids) {
      const l = o.timeline.tracks.layers!.find((x) => x.id === id)!;
      const box = await page.evaluate((x) => (window as unknown as { __ekc: Ekc }).__ekc.layerBox(x), id);
      const related = await page.evaluate(([x, s]) => (window as unknown as { __ekc: Ekc }).__ekc.related(x as string, s as string[]), [id, targets] as const);
      out.push({ id, box, overlap: l.overlap, related });
    }
    return out;
  }

  async function background(page: import('playwright').Page, item: Measured): Promise<Rgb[]> {
    if (!item.exists || !item.rect) return [];
    const [it, ir, ib, il] = item.inset ?? [0, 0, 0, 0];
    const r = { x: item.rect.x + il, y: item.rect.y + it, w: item.rect.w - il - ir, h: item.rect.h - it - ib };
    const x = Math.max(0, Math.floor(r.x)), y = Math.max(0, Math.floor(r.y));
    const w = Math.min(width, Math.ceil(r.x + r.w)) - x, h = Math.min(height, Math.ceil(r.y + r.h)) - y;
    if (w <= 0 || h <= 0) return [];
    const q = item.kind === 'caption' ? { captions: [item.id] } : item.kind === 'layer' ? { layers: [item.id] } : { selectors: [item.id] };
    await page.evaluate((a) => (window as unknown as { __ekc: Ekc }).__ekc.textHidden(true, a), q);
    try {
      const png = await page.screenshot({ clip: { x, y, width: w, height: h } });
      return await page.evaluate((b) => (window as unknown as { __ekc: Ekc }).__ekc.samplePixels(b), png.toString('base64'));
    } finally {
      await page.evaluate((a) => (window as unknown as { __ekc: Ekc }).__ekc.textHidden(false, a), q);
    }
  }
}

const TIMING = new Set(['pace', 'reading', 'claim', 'calm', 'stillness', 'message', 'brand']); // their limit is worth showing
export function formatChecks(run: CheckRun): string {
  const lines = [`Safe area: ${run.safeArea}${run.safeAreaSources.length ? ` (${run.safeAreaSources.join('; ')})` : ''}`];
  for (const k of run.keyframes) {
    const failed = k.checks.filter((c) => c.result === 'fail');
    lines.push(`${failed.length ? 'FAIL' : 'ok  '} ${k.t.toFixed(2)} s  ${k.reason}${k.image ? `  (${k.image})` : ''}`);
    for (const c of failed) lines.push(`       ${c.check} ${c.target}: ${c.measured} (needs ${c.threshold})`);
    for (const c of k.checks.filter((c) => c.result === 'warn' || c.result === 'intended')) lines.push(`       ${c.result} ${c.check} ${c.target}: ${c.measured}${c.result === 'intended' || TIMING.has(c.check) ? ` (${c.threshold})` : ''}`);
  }
  return lines.join('\n');
}

export type { Keyframe };
