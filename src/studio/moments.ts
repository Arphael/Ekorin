// Studio's Moments view: a picture of the film at each of its titles, next to the approved style frame of that
// title when the workspace has one (style/<title id>.png).
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { chromium } from '../tools.ts';
import { ARGS } from '../checks/run.ts';
import type { Timeline } from '../compose/timeline.ts';
import { moments } from './edit.ts';

export interface Moment { id: string; text: string; t: number; image: string; approved: string | null }
type Ekc = { init: Promise<void>; seek(t: number): Promise<void>; update(tl: Timeline): Promise<void> };

export async function captureMoments(o: { url: string; timeline: Timeline; styleDir: string }): Promise<Moment[]> {
  const list = moments(o.timeline), out: Moment[] = [];
  if (!list.length) return out;
  const { width, height } = o.timeline.video;
  const browser = await chromium.launch({ args: ARGS });
  try {
    const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 1 });
    await page.goto(o.url);
    await page.waitForFunction(() => (window as unknown as { __ekc?: unknown }).__ekc, null, { timeout: 60_000 });
    await page.evaluate(async (tl) => { const ekc = (window as unknown as { __ekc: Ekc }).__ekc; await ekc.init; await ekc.update(tl); }, o.timeline);
    for (const m of list) {
      await page.evaluate((t) => (window as unknown as { __ekc: Ekc }).__ekc.seek(t), m.t);
      const file = join(o.styleDir, `${m.id}.png`);
      out.push({ ...m, image: `data:image/jpeg;base64,${(await page.screenshot({ type: 'jpeg', quality: 85 })).toString('base64')}`,
        approved: existsSync(file) ? `data:image/png;base64,${readFileSync(file, 'base64')}` : null });
    }
  } finally { await browser.close(); }
  return out;
}
