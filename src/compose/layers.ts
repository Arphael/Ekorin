// Layers and shapes (doc 02 §3b). A layer lifts a product element and animates it; mode shape draws it
// from composition/shapes/<id>.json, made by ekorin layer convert. The shape file keeps the original
// shapes, so the fidelity guard can tell presentation edits (accepted) from content edits (texts and
// images the viewer reads as product data), which block the cut until evidence or a confirmation.
import { cssValue, type Ease } from './timeline.ts';
import { EASE, EASES } from './runtime/motion.js';

/** blur: stage pixels; reveal: 0 (hidden) to 1 (whole), from the side `revealFrom`; scroll: app pixels its content has moved up inside its frame. */
export interface LayerKeyframe { t: number; x?: number; y?: number; scale?: number; opacity?: number; blur?: number; reveal?: number; scroll?: number; ease?: Ease }
export interface Layer {
  id: string; scene: string; source: string; mode: 'live' | 'shape'; keyframes: LayerKeyframe[];
  /** A workspace file backing a content change, as for important captions. */
  evidence?: string;
  /** The user's confirmation that a content change makes no new claim; recorded in report.json. */
  confirmed?: string;
  /** Covering checked content on purpose (the user's or the agent's note): no occlusion warning. */
  overlap?: string;
  /** Back to front; layers with the same order (0 by default) follow the list. */
  order?: number;
  /** Seconds added to every keyframe, to bring in a group one after another. */
  delay?: number;
  shadow?: 'soft' | 'studio';
  revealFrom?: 'left' | 'right' | 'top' | 'bottom';
  /** Behind a piece with a transparent background: a CSS color or gradient. */
  background?: string;
  /** App pixels: corners (the element's own by default) and what is cut from each side (below 0, room added around the piece). */
  radius?: number;
  crop?: { top?: number; right?: number; bottom?: number; left?: number };
  /** Elements inside the piece (CSS selectors) that do not show before a second, while another piece brings them in. */
  hide?: { source: string; until: number }[];
  // Stage scenes only:
  /** From this second on, the piece keeps the state the app had then, even if the app moves on. */
  hold?: number;
  /** This layer comes out of another one of its scene, which is not drawn after `start`. swap: the new content
   *  replaces the old one at once, halfway, for pieces with different texts. align: the side where both contents meet (top by default). */
  morph?: { from: string; start: number; end: number; ease?: Exclude<Ease, 'smooth'>; swap?: boolean; align?: 'top' | 'bottom' };
  /** App pixels: lays the element out at this width (for the piece only). */
  width?: number;
  /** Share of its height (0-1) that fades out at the bottom. */
  fade?: number;
}

export interface Shape { type: 'rect' | 'text' | 'image' | 'svg' | 'group'; text?: string; href?: string; markup?: string; [k: string]: unknown }
export interface ShapeFile {
  format: 'ekorin.shape/1';
  origin: { scene: string; source: string; t: number; sourceCommit: string; sha256: string };
  ssim: number;
  /** CSS the vectorizer could not draw; accepted because the SSIM passed (layer-fidelity decision 2). */
  unsupported: string[];
  width: number; height: number;
  shapes: Shape[];
  original: Shape[];
}

export const SSIM_MIN = 0.99;
export const shapeFile = (id: string) => `composition/shapes/${id}.json`;
const SIDES = ['top', 'right', 'bottom', 'left'];
const num = (v: unknown) => typeof v === 'number' && Number.isFinite(v);

export function validateLayers(layers: Layer[], scenes: { id: string; kind: string; start: number; end: number; stage?: object }[]): string[] {
  const errors: string[] = [];
  for (const l of layers) {
    const err = (s: string) => errors.push(`${l.id}: ${s}`);
    if (!/^[a-z0-9][a-z0-9-]*$/.test(l.id ?? '')) err('id: lowercase letters, digits and dashes (it names the shape file)');
    const scene = scenes.find((s) => s.id === l.scene);
    if (!scene) err(`scene ${l.scene} does not exist`);
    else if (scene.kind !== 'product') err(`scene ${l.scene} is not a product scene`);
    if (typeof l.source !== 'string' || !l.source.trim()) err('source: a CSS selector of the projection');
    if (l.mode !== 'live' && l.mode !== 'shape') err('mode must be live or shape');
    if (l.shadow !== undefined && !['soft', 'studio'].includes(l.shadow)) err('shadow must be soft or studio');
    if (l.order !== undefined && !num(l.order)) err('order must be a number');
    if (l.revealFrom !== undefined && !SIDES.includes(l.revealFrom)) err(`revealFrom must be one of ${SIDES.join(', ')}`);
    if (l.background !== undefined && !cssValue(l.background)) err('background: a CSS color or gradient (no url)');
    if (l.radius !== undefined && (!num(l.radius) || l.radius < 0)) err('radius must be at least 0');
    if (l.crop !== undefined && !Object.entries(l.crop).every(([k, v]) => SIDES.includes(k) && num(v))) err(`crop: pixels cut from ${SIDES.join(', ')}`);
    if (l.hide !== undefined && !(Array.isArray(l.hide) && l.hide.every((h) => typeof h?.source === 'string' && h.source.trim() && num(h.until) && (!scene || (h.until > scene.start && h.until <= scene.end))))) err('hide: a list of { source: a CSS selector, until: a second of its scene }');
    for (const k of ['hold', 'morph', 'width', 'fade'] as const) if (l[k] !== undefined && scene && !scene.stage) err(`${k} needs a scene with a stage`);
    if (l.hold !== undefined && scene && (!num(l.hold) || l.hold < scene.start || l.hold >= scene.end)) err('hold must be a second of its scene');
    if (l.width !== undefined && (!num(l.width) || l.width <= 0)) err('width must be above 0');
    if (l.fade !== undefined && (!num(l.fade) || l.fade < 0 || l.fade > 1)) err('fade must be between 0 and 1');
    if (l.morph !== undefined) {
      const { from, start, end, ease, swap, align } = l.morph, source = layers.find((x) => x.id === from && x !== l && x.scene === l.scene);
      if (!source) err('morph.from: another layer of the same scene');
      if (!num(start) || !num(end) || start >= end || (scene && (start < scene.start || end > scene.end))) err('morph.start and morph.end must be in order and inside the scene');
      else if (source?.morph && start < source.morph.end) err(`morph.start must wait for ${from} to finish its own morph`);
      if (ease !== undefined && !(ease in EASE)) err(`morph.ease must be one of ${Object.keys(EASE).join(', ')}`);
      if (swap !== undefined && typeof swap !== 'boolean') err('morph.swap must be true or false');
      if (align !== undefined && align !== 'top' && align !== 'bottom') err('morph.align must be top or bottom');
      const first = layers.find((x) => x.morph?.from === from);
      if (first && first !== l) err(`${from} already turns into ${first.id}`);
    }
    if (!Array.isArray(l.keyframes) || !l.keyframes.length) { err('needs at least one keyframe'); continue; }
    if (l.delay !== undefined && (!num(l.delay) || l.delay < 0 || (scene && l.keyframes.some((k) => k.t + l.delay! > scene.end)))) err('delay must be at least 0 and keep the keyframes inside the scene');
    let prev = -Infinity;
    for (const k of l.keyframes) {
      if (!num(k.t) || (scene && (k.t < scene.start || k.t > scene.end))) err(`keyframe t ${k.t} is outside its scene`);
      if (k.t <= prev) err('keyframes must be in time order');
      prev = k.t;
      for (const key of ['x', 'y'] as const) if (k[key] !== undefined && !num(k[key])) err(`${key} must be a number of stage pixels`);
      if (k.scale !== undefined && (!num(k.scale) || k.scale <= 0)) err('scale must be above 0');
      if (k.opacity !== undefined && (!num(k.opacity) || k.opacity < 0 || k.opacity > 1)) err('opacity must be between 0 and 1');
      if (k.blur !== undefined && (!num(k.blur) || k.blur < 0)) err('blur must be at least 0');
      if (k.reveal !== undefined && (!num(k.reveal) || k.reveal < 0 || k.reveal > 1)) err('reveal must be between 0 and 1');
      if (k.scroll !== undefined && !num(k.scroll)) err('scroll must be a number of app pixels');
      if (k.ease !== undefined && !EASES.includes(k.ease)) err(`ease must be one of ${EASES.join(', ')}`);
    }
    if (l.overlap !== undefined && (typeof l.overlap !== 'string' || !l.overlap.trim())) err('overlap: a note saying why the layer covers content on purpose');
    if (l.confirmed !== undefined && (typeof l.confirmed !== 'string' || !l.confirmed.trim())) err('confirmed: a note saying why the change makes no new claim');
  }
  return errors;
}

/** Shapes in paint order, groups flattened (a group itself stays, without its children). */
const flat = (shapes: Shape[]): Shape[] => shapes.flatMap((s) => (s.type === 'group' ? [{ ...s, children: undefined }, ...flat((s.children as Shape[]) ?? [])] : [s]));
const contentOf = (shapes: Shape[]) => flat(shapes).filter((s) => s.type === 'text' || s.type === 'image' || s.type === 'svg')
  .map((s) => (s.type === 'text' ? `text "${s.text}"` : s.type === 'image' ? `image ${s.href}` : 'icon'));

/** Differences of a shape file from its original: content (what the viewer reads) and presentation. */
export function shapeDiff(f: ShapeFile): { content: string[]; presentation: number } {
  const was = contentOf(f.original), now = contentOf(f.shapes);
  const content: string[] = [];
  for (let i = 0; i < Math.max(was.length, now.length); i++) {
    if (was[i] === now[i]) continue;
    content.push(was[i] === undefined ? `added ${now[i]}` : now[i] === undefined ? `removed ${was[i]}` : `${was[i]} -> ${now[i]}`);
  }
  // Icons count as content when their markup changes.
  const icons = (s: Shape[]) => flat(s).filter((x) => x.type === 'svg').map((x) => x.markup);
  icons(f.original).forEach((m, i) => { if (icons(f.shapes)[i] !== undefined && icons(f.shapes)[i] !== m) content.push(`icon ${i + 1} changed`); });
  let presentation = 0;
  const a = flat(f.original), b = flat(f.shapes);
  for (let i = 0; i < Math.max(a.length, b.length); i++) if (JSON.stringify(a[i]) !== JSON.stringify(b[i])) presentation++;
  return { content, presentation: Math.max(0, presentation - content.length) };
}

/** Why a layer blocks the cut, if it does: a content change with neither evidence nor confirmation. */
export function layerBlocker(l: Layer, f: ShapeFile | null, exists: (p: string) => boolean): string | null {
  if (l.mode !== 'shape' || !f) return null;
  const { content } = shapeDiff(f);
  if (!content.length) return null;
  if (l.evidence && exists(l.evidence)) return null;
  if (l.confirmed) return null;
  return `layer ${l.id} content-changed (${content.join('; ')}): add evidence or confirmed`;
}
