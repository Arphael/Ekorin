// Layers and shapes (doc 02 §3b). A layer lifts a product element and animates it; mode shape draws it
// from composition/shapes/<id>.json, made by ekorin layer convert. The shape file keeps the original
// shapes, so the fidelity guard can tell presentation edits (accepted) from content edits (texts and
// images the viewer reads as product data), which block the cut until evidence or a confirmation.
import type { Ease } from './timeline.ts';

export interface LayerKeyframe { t: number; x?: number; y?: number; scale?: number; opacity?: number; ease?: Ease }
export interface Layer {
  id: string; scene: string; source: string; mode: 'live' | 'shape'; keyframes: LayerKeyframe[];
  /** A workspace file backing a content change, as for important captions. */
  evidence?: string;
  /** The user's confirmation that a content change makes no new claim; recorded in report.json. */
  confirmed?: string;
  /** Covering checked content on purpose (the user's or the agent's note): no occlusion warning. */
  overlap?: string;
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
const EASES = ['linear', 'inOutCubic', 'outQuint'];
const num = (v: unknown) => typeof v === 'number' && Number.isFinite(v);

export function validateLayers(layers: Layer[], scenes: { id: string; kind: string; start: number; end: number }[]): string[] {
  const errors: string[] = [];
  for (const l of layers) {
    const err = (s: string) => errors.push(`${l.id}: ${s}`);
    if (!/^[a-z0-9][a-z0-9-]*$/.test(l.id ?? '')) err('id: lowercase letters, digits and dashes (it names the shape file)');
    const scene = scenes.find((s) => s.id === l.scene);
    if (!scene) err(`scene ${l.scene} does not exist`);
    else if (scene.kind !== 'product') err(`scene ${l.scene} is not a product scene`);
    if (typeof l.source !== 'string' || !l.source.trim()) err('source: a CSS selector of the projection');
    if (l.mode !== 'live' && l.mode !== 'shape') err('mode must be live or shape');
    if (!Array.isArray(l.keyframes) || !l.keyframes.length) { err('needs at least one keyframe'); continue; }
    let prev = -Infinity;
    for (const k of l.keyframes) {
      if (!num(k.t) || (scene && (k.t < scene.start || k.t > scene.end))) err(`keyframe t ${k.t} is outside its scene`);
      if (k.t <= prev) err('keyframes must be in time order');
      prev = k.t;
      for (const key of ['x', 'y'] as const) if (k[key] !== undefined && !num(k[key])) err(`${key} must be a number of stage pixels`);
      if (k.scale !== undefined && (!num(k.scale) || k.scale <= 0)) err('scale must be above 0');
      if (k.opacity !== undefined && (!num(k.opacity) || k.opacity < 0 || k.opacity > 1)) err('opacity must be between 0 and 1');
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
