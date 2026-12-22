// Automatic checks of doc 02 §7 (handoff §9.4.a): pure parts. Measurements come from the composition
// page (runtime.js inspect()); background pixels from a capture with the text hidden.
import { pose, same, settled } from '../compose/runtime/layers.js';
import type { Timeline } from '../compose/timeline.ts';
import { selectorOf } from '../compose/timeline.ts';
import type { Steps } from '../cli/steps.ts';

export type Rgb = [number, number, number];
export type Rgba = [number, number, number, number];

export function parseColor(s: string): Rgba | null {
  const m = s.match(/^rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)(?:\s*[,/]\s*([\d.]+%?))?\s*\)$/);
  if (!m) return null;
  const a = m[4] === undefined ? 1 : m[4].endsWith('%') ? Number(m[4].slice(0, -1)) / 100 : Number(m[4]);
  return [Number(m[1]), Number(m[2]), Number(m[3]), a];
}

const lin = (c: number) => { const v = c / 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
const luminance = ([r, g, b]: Rgb) => 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);

export function contrastRatio(a: Rgb, b: Rgb): number {
  const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
}

/**
 * Contrast of a text color against sampled background pixels: the 10th percentile of the per-pixel
 * ratios, so stray pixels (antialiasing, a border) do not decide, but a background that is half
 * close to the text color does. Translucent text is blended over each pixel first.
 */
export function sampledContrast(text: Rgba, background: Rgb[]): number {
  if (!background.length) return 0;
  const ratios = background.map((bg) => {
    const a = text[3];
    const fg: Rgb = [0, 1, 2].map((i) => text[i] * a + bg[i] * (1 - a)) as Rgb;
    return contrastRatio(fg, bg);
  }).sort((p, q) => p - q);
  return ratios[Math.floor(ratios.length * 0.1)];
}

// Safe zones per platform and frame shape (doc 02 §7). Insets and cut-outs are fractions of the frame.
// `source` says where each number comes from; "provisional" ones are not from the platform.
type Rect = [number, number, number, number]; // x0, y0, x1, y1
export interface Preset { top: number; right: number; bottom: number; left: number; exclude?: Rect[]; source: string }
const PROVISIONAL: Preset = { top: 0.05, right: 0.05, bottom: 0.05, left: 0.05, source: 'provisional 5 % margin' };
const GOOGLE = 'YouTube Universal Video Ad Safe Zones (services.google.com/fh/files/misc/universalsafezones-youtube.pdf)';
const YT_VERTICAL: Preset = { top: 288 / 1920, left: 48 / 1080, right: 192 / 1080, bottom: 672 / 1920, source: `${GOOGLE}, vertical 1080x1920` };
const YT_SQUARE: Preset = {
  top: 48 / 1080, left: 48 / 1080, right: 192 / 1080, bottom: 390 / 1080,
  exclude: [[(1080 - 192 - 546) / 1080, 0, 1, (48 + 105) / 1080]], source: `${GOOGLE}, square 1080x1080`,
};
// Irregular shape: the box plus five cut-outs read off the 1920x1080 figure. Top notches are taken
// from the 38 px margin line down (the figure is ambiguous; this is the stricter reading).
const YT_HORIZONTAL: Preset = {
  top: 38 / 1080, left: 38 / 1920, right: 152 / 1920, bottom: 143 / 1080,
  exclude: ([
    [0, 0, 352, 38 + 166], [1920 - 433, 0, 1920, 38 + 133],
    [0, 1080 - 337, 856, 1080], [1920 - 658, 1080 - 190, 1920, 1080], [1920 - 463, 1080 - 309, 1920, 1080],
  ] as Rect[]).map(([x0, y0, x1, y1]) => [x0 / 1920, y0 / 1080, x1 / 1920, y1 / 1080] as Rect),
  source: `${GOOGLE}, horizontal 1920x1080`,
};
export const SAFE_PRESETS: Record<string, { vertical?: Preset; square?: Preset; horizontal?: Preset }> = {
  // TikTok In-Feed Standard template (ads.tiktok.com/help/article/tiktok-auction-in-feed-ads, 2025-04), 720x1280:
  // 80 px sides, 160 top, 440 bottom, and the action column (120 px) over the last 720 px.
  tiktok: { vertical: { top: 160 / 1280, left: 80 / 720, right: 80 / 720, bottom: 440 / 1280,
    exclude: [[520 / 720, 560 / 1280, 1, 1]], source: 'TikTok In-Feed Standard safe zone template, 720x1280' } },
  shorts: { vertical: YT_VERTICAL, square: YT_SQUARE },
  youtube: { vertical: YT_VERTICAL, square: YT_SQUARE, horizontal: YT_HORIZONTAL },
  // Meta publishes no numbers on its current pages; these are the widely repeated Reels-ads figures.
  reels: { vertical: { top: 0.14, left: 0.06, right: 0.06, bottom: 0.35, source: 'Meta Reels ads 14/35/6 % (secondary sources, not on a Meta page)' } },
  'instagram-feed': {}, linkedin: {}, x: {},
};

export interface Area {
  left: number; top: number; right: number; bottom: number;
  exclude: { x0: number; y0: number; x1: number; y1: number }[];
  preset: string; sources: string[];
}

export function frameShape(width: number, height: number): 'vertical' | 'square' | 'horizontal' | 'other' {
  if (width === height) return 'square';
  const r = height / width;
  if (Math.abs(r - 16 / 9) < 0.02) return 'vertical';
  if (Math.abs(r - 9 / 16) < 0.02) return 'horizontal';
  return 'other';
}

export function safeArea(brief: { platforms?: unknown; safe_zone?: unknown }, width: number, height: number): Area {
  if (brief.safe_zone === 'none') return { left: 0, top: 0, right: width, bottom: height, exclude: [], preset: 'none', sources: [] };
  const shape = frameShape(width, height);
  const names = (Array.isArray(brief.platforms) ? brief.platforms : []).filter((p): p is string => typeof p === 'string' && !!SAFE_PRESETS[p]);
  const presets = names.length ? names.map((p) => (shape !== 'other' && SAFE_PRESETS[p][shape]) || PROVISIONAL) : [PROVISIONAL];
  const max = (k: 'top' | 'right' | 'bottom' | 'left') => Math.max(...presets.map((i) => i[k]));
  return {
    left: width * max('left'), top: height * max('top'),
    right: width * (1 - max('right')), bottom: height * (1 - max('bottom')),
    exclude: presets.flatMap((p) => p.exclude ?? []).map(([x0, y0, x1, y1]) => ({ x0: x0 * width, y0: y0 * height, x1: x1 * width, y1: y1 * height })),
    preset: names.length ? names.join('+') : 'default',
    sources: [...new Set(presets.map((p) => p.source))],
  };
}

/** Inside the area's box and overlapping none of its cut-outs (half a pixel of tolerance). */
export function insideArea(r: { x: number; y: number; w: number; h: number }, a: Area): boolean {
  const e = 0.5;
  if (r.x < a.left - e || r.y < a.top - e || r.x + r.w > a.right + e || r.y + r.h > a.bottom + e) return false;
  return a.exclude.every((x) => r.x + r.w <= x.x0 + e || r.x >= x.x1 - e || r.y + r.h <= x.y0 + e || r.y >= x.y1 - e);
}

export interface Keyframe {
  t: number; reason: string; targets: string[]; captions: string[]; layers?: string[];
  /** Actions: the frame before, where layers at rest must not cover the element acted on (occlusion only). */
  before?: { t: number; targets: string[]; layers: string[] };
}
const AFTER_ACTION = 0.4;
const round = (n: number) => Math.round(n * 1000) / 1000;

/** Scene starts, each action (with the expect targets that verify it), and the middle of important captions. */
export function keyframesOf(tl: Timeline, routes: Record<string, Steps>, sceneTexts: Record<string, string[]> = {}): Keyframe[] {
  const out: Keyframe[] = [];
  for (const s of tl.scenes) {
    out.push({ t: s.start, reason: `scene ${s.id} starts`, targets: [], captions: [] });
    // A free scene's texts are checked once its entrance has played: at its midpoint.
    if (s.kind === 'free') out.push({ t: round((s.start + s.end) / 2), reason: `free scene ${s.id}`, targets: sceneTexts[s.id] ?? [], captions: [] });
  }
  for (const a of tl.tracks.actions) {
    const m = a.step.match(/^routes\/([^/]+)\/steps\.json#(.+)$/);
    const list = m ? routes[m[1]]?.steps ?? [] : [];
    const i = list.findIndex((s) => s.id === m?.[2]);
    if (i < 0) continue;
    const scene = tl.scenes.find((s) => a.t >= s.start && a.t < s.end);
    // The element acted on is checked in the frame before the action (as it is clicked): the action may
    // remove it, as a button that closes its own panel. After the action, what the route then expects.
    const targets: string[] = [];
    for (const next of list.slice(i + 1)) {
      if (next.do) break;
      // An expectation that something is absent (count 0) leaves nothing on screen to check.
      if (next.target && !(next.expect === 'count' && Number(next.value) === 0)) targets.push(selectorOf(next.target));
    }
    const t = round(Math.min(a.t + AFTER_ACTION, (scene?.end ?? tl.video.duration) - 1 / tl.video.fps));
    const kfx: Keyframe = { t, reason: `${a.id} (${list[i].id})`, targets, captions: [] };
    if (list[i].target) {
      const before = round(Math.max(scene?.start ?? 0, a.t - 1 / tl.video.fps));
      out.push({ t: before, reason: `${a.id} (${list[i].id}) on its target`, targets: [selectorOf(list[i].target!)], captions: [] });
      kfx.before = { t: before, targets: [selectorOf(list[i].target!)], layers: [] };
    }
    out.push(kfx);
  }
  for (const c of tl.tracks.captions) if (c.important) out.push({ t: round((c.start + c.end) / 2), reason: `caption ${c.id}`, targets: [], captions: [c.id] });
  // Layers: each pose where the layer comes to rest, and the middle of its scene (layer-fidelity).
  const frame = 1 / tl.video.fps;
  const layers = tl.tracks.layers ?? [];
  const showing = (l: (typeof layers)[number], t: number) => settled(l.keyframes, t) && pose(l.keyframes, t).opacity > 0;
  for (const l of layers) {
    const s = tl.scenes.find((x) => x.id === l.scene);
    if (!s) continue;
    const kf = [...l.keyframes].sort((a, b) => a.t - b.t);
    const rests = kf.filter((k, i) => i === kf.length - 1 || same(k, kf[i + 1])).map((k) => k.t);
    for (const t of new Set([...rests, (s.start + s.end) / 2].map((t) => round(Math.min(Math.max(t, s.start), s.end - frame)))))
      if (showing(l, t)) out.push({ t, reason: `layer ${l.id} at rest`, targets: [], captions: [] });
  }
  // Every keyframe also checks the captions visible at its time and the layers at rest in its scene.
  for (const k of out) {
    for (const c of tl.tracks.captions) if (k.t >= c.start && k.t < c.end && !k.captions.includes(c.id)) k.captions.push(c.id);
    const scene = tl.scenes.find((s) => k.t >= s.start && k.t < s.end);
    k.layers = layers.filter((l) => l.scene === scene?.id && showing(l, k.t)).map((l) => l.id);
    if (k.before) k.before.layers = layers.filter((l) => l.scene === scene?.id && showing(l, k.before!.t)).map((l) => l.id);
  }
  return out.sort((a, b) => a.t - b.t);
}

export interface Measured {
  kind: 'caption' | 'projection' | 'layer';
  /** How the result names it (layer texts); default: caption <id> or the selector. */
  label?: string;
  id: string;                     // caption id or CSS selector
  exists: boolean;
  rect?: { x: number; y: number; w: number; h: number }; // stage pixels
  fontPx?: number;                // rendered size in stage pixels
  cssFontPx?: number;             // the element's own font-size (WCAG large text)
  bold?: boolean;
  /** Border widths in stage pixels (top, right, bottom, left): the background is sampled inside them. */
  inset?: number[];
  color?: string;
  overflow?: boolean;
  /** The text the viewer reads: '' for a control that shows none (checkbox, range), so only its box is checked. */
  text?: string;
}
// warn and intended never block a cut (occlusion, layer-fidelity decisions 1 and 5).
export interface CheckResult { check: string; target: string; measured: number | string; threshold: number | string; result: 'pass' | 'fail' | 'warn' | 'intended' }

const MIN_CAPTION = 0.043, MIN_PRODUCT = 0.026; // of the frame's short side (doc 02 §7)

export function evaluateItem(m: Measured, ctx: { area: Area; width: number; height: number; background: Rgb[] }): CheckResult[] {
  const target = m.label ?? (m.kind === 'caption' ? `caption ${m.id}` : m.id);
  const res = (check: string, measured: number | string, threshold: number | string, ok: boolean): CheckResult =>
    ({ check, target, measured, threshold, result: ok ? 'pass' : 'fail' });
  if (!m.exists || !m.rect) return [res('present', 'missing', 'visible at the keyframe', false)];
  const r = m.rect;
  const out: CheckResult[] = [];
  // A control that shows no text (a checkbox, a range) has no size or contrast to read.
  const textless = m.kind === 'projection' && m.text === '';
  if (!textless) out.push(res('overflow', m.overflow ? 'text overflows its box' : 'fits', 'fits', !m.overflow));
  const inside = r.x >= -0.5 && r.y >= -0.5 && r.x + r.w <= ctx.width + 0.5 && r.y + r.h <= ctx.height + 0.5;
  out.push(res('clipping', `${Math.round(r.x)},${Math.round(r.y)} ${Math.round(r.w)}x${Math.round(r.h)}`, `inside ${ctx.width}x${ctx.height}`, inside));
  const a = ctx.area;
  const safe = insideArea(r, a);
  out.push(res('safe-zone', `${Math.round(r.x)},${Math.round(r.y)} ${Math.round(r.w)}x${Math.round(r.h)}`,
    `${a.preset}: ${Math.round(a.left)},${Math.round(a.top)} to ${Math.round(a.right)},${Math.round(a.bottom)}${a.exclude.length ? ` minus ${a.exclude.length} cut-out(s)` : ''}`, safe));
  if (textless) return out;
  const short = Math.min(ctx.width, ctx.height);
  const min = Math.round(short * (m.kind === 'caption' ? MIN_CAPTION : MIN_PRODUCT) * 10) / 10;
  out.push(res('min-size', Math.round((m.fontPx ?? 0) * 10) / 10, min, (m.fontPx ?? 0) >= min));
  const color = parseColor(m.color ?? '');
  const large = (m.cssFontPx ?? 0) >= 24 || ((m.cssFontPx ?? 0) >= 18.66 && !!m.bold);
  const need = large ? 3 : 4.5;
  const ratio = color ? Math.round(sampledContrast(color, ctx.background) * 100) / 100 : 0;
  out.push(res('contrast', ratio, need, ratio >= need));
  return out;
}

type Box = { x: number; y: number; w: number; h: number };
const overlapArea = (a: Box, b: Box) => Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)) * Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));

/**
 * A layer at rest over checked content: product text and action targets (except what the layer stands
 * for) and texts of layers painted before it. Captions are above every layer. A warning, or intended
 * when the layer declares `overlap`. Covering less than 5 % of the item is not counted.
 */
export function occlusions(layers: { id: string; box: Box | null; overlap?: string; related: string[] }[], items: Measured[]): CheckResult[] {
  const out: CheckResult[] = [];
  const order = layers.map((l) => l.id);
  layers.forEach((l, i) => {
    if (!l.box) return;
    for (const m of items) {
      if (!m.exists || !m.rect) continue;
      const under = m.kind === 'projection' ? !l.related.includes(m.id) : m.kind === 'layer' ? order.indexOf(m.id.split(':')[1]) < i && m.id.split(':')[1] !== l.id && order.includes(m.id.split(':')[1]) : false;
      if (!under || overlapArea(l.box, m.rect) <= 0.05 * m.rect.w * m.rect.h) continue;
      out.push({ check: 'occlusion', target: `layer ${l.id}`, measured: `covers ${m.label ?? m.id}`,
        threshold: l.overlap ? `intended: ${l.overlap}` : 'leaves checked content visible', result: l.overlap ? 'intended' : 'warn' });
    }
  });
  return out;
}

export function nextVersion(entries: string[]): string {
  const nums = entries.map((e) => e.match(/^v(\d{3,})$/)?.[1]).filter(Boolean).map(Number);
  return `v${String((nums.length ? Math.max(...nums) : 0) + 1).padStart(3, '0')}`;
}
