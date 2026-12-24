// Scene and layer edits of Studio (doc 03 §1 g, h) as plain operations, so they undo as one step and
// merge by id like any other edit. A scene owns a block of film time, from its start to the next scene's
// start (the last one to the end of the film), and the camera keys, cursor points, actions, captions and
// layers that start inside it: moving the scene moves them. Audio stays in film time (music spans scenes).
import { TITLE_KEYS, transitionErrors, type Caption, type ProductScene, type Scene, type Stage, type Timeline } from '../compose/timeline.ts';
import { sample } from '../compose/runtime/motion.js';
import { keysOf, ownTime, pose, restOf, same } from '../compose/runtime/layers.js';
import type { Layer, LayerKeyframe } from '../compose/layers.ts';
import { applyAll, locate, type Collection, type Op } from './core.ts';

type El = { id: string; [k: string]: unknown };
type Moving = Exclude<Collection, 'scenes' | 'audio'>;
const MOVING: Moving[] = ['camera', 'cursor', 'actions', 'captions', 'layers'];
const PREFIX: Record<Exclude<Collection, 'audio'>, string> = { scenes: 'sc', camera: 'cam', cursor: 'cur', actions: 'act', captions: 'cap', layers: 'lay' };
const r = (n: number) => Math.round(n * 1000) / 1000;

const track = (tl: Timeline, c: Moving) => ((tl.tracks as unknown as Record<string, El[] | undefined>)[c] ?? []);
/** Film time where an element starts (layers: their first keyframe). */
const timeOf = (c: Moving, e: El) => (c === 'layers' ? ((e.keyframes as { t: number }[])[0]?.t ?? 0) : c === 'captions' ? e.start as number : e.t as number);
/** The fields of an element shifted by dt seconds. */
function shifted(c: Moving, e: El, dt: number): Record<string, unknown> {
  if (c === 'layers') {
    const { keyframes, hold, morph } = e as unknown as Layer;
    return { keyframes: keyframes.map((k) => ({ ...k, t: r(k.t + dt) })), ...(hold !== undefined && { hold: r(hold + dt) }),
      ...(morph && { morph: { ...morph, start: r(morph.start + dt), end: r(morph.end + dt) } }) };
  }
  if (c === 'captions') return { start: r((e.start as number) + dt), end: r((e.end as number) + dt) };
  return { t: r((e.t as number) + dt) };
}

export const shiftOp = (c: Moving, e: El, dt: number): Op => ({ op: 'update', id: e.id, set: shifted(c, e, dt) });

/** The fields of a scene that starts at `start` and lasts `len`: the keyframes of its light follow, in proportion. */
function placed(s: Scene, start: number, len = s.end - s.start): { start: number; end: number; stage?: Stage } {
  const stage = s.kind === 'product' ? s.stage : undefined, k = len / (s.end - s.start);
  return { start: r(start), end: r(start + len),
    ...(stage?.light && { stage: { ...stage, light: { ...stage.light, keyframes: stage.light.keyframes.map((x) => ({ ...x, t: r(start + (x.t - s.start) * k) })) } } }) };
}

/** The same ops, plus the removal of the transitions they leave without a scene to come from. */
function tidy(tl: Timeline, ops: Op[]): Op[] {
  const { scenes } = applyAll(tl, ops).timeline;
  return [...ops, ...scenes.filter((s, i) => s.transition && transitionErrors(s, scenes[i - 1]).length).map((s): Op => ({ op: 'update', id: s.id, set: {}, unset: ['transition'] }))];
}

export interface Block { scene: Scene; start: number; end: number; ids: string[] }

/** Scenes in film order, each with its block of time and the ids of the elements that move with it. */
export function blocks(tl: Timeline): Block[] {
  const scenes = [...tl.scenes].sort((a, b) => a.start - b.start);
  const out = scenes.map((scene, i) => ({ scene, start: scene.start, end: scenes[i + 1]?.start ?? tl.video.duration, ids: [] as string[] }));
  for (const c of MOVING) for (const e of track(tl, c)) {
    const b = c === 'layers' ? out.find((x) => x.scene.id === e.scene) : out.find((x, i) => timeOf(c, e) >= x.start && (timeOf(c, e) < x.end || i === out.length - 1));
    b?.ids.push(e.id);
  }
  return out;
}

/** Ops that shift every element of a block by dt (scenes are handled by the caller). */
function shiftOps(tl: Timeline, ids: string[], dt: number): Op[] {
  if (!dt) return [];
  return ids.map((id) => { const at = locate(tl, id)!; return shiftOp(at.collection as Moving, at.element as El, dt); });
}

/** Ops that put the scene `id` at position `to` among the scenes, laying the blocks back to back. */
export function moveScene(tl: Timeline, id: string, to: number): Op[] {
  const list = blocks(tl);
  const from = list.findIndex((b) => b.scene.id === id);
  if (from < 0) throw new Error(`no scene ${id}`);
  to = Math.max(0, Math.min(to, list.length - 1));
  if (from === to) return [];
  const order = [...list];
  order.splice(to, 0, ...order.splice(from, 1));
  const ops: Op[] = list.map((b) => ({ op: 'remove', id: b.scene.id }));
  let at = list[0].start;
  for (const b of order) {
    const len = b.end - b.start;
    ops.push({ op: 'add', collection: 'scenes', element: { ...b.scene, ...placed(b.scene, at) } as El });
    ops.push(...shiftOps(tl, b.ids, r(at - b.start)));
    at += len;
  }
  return tidy(tl, ops);
}

/** Ids not used in the timeline nor taken already, per kind (cap-03 after cap-01, cap-02). */
function allocator(tl: Timeline) {
  const taken = new Set<string>();
  return (c: Exclude<Collection, 'audio'>) => {
    for (let n = 1; ; n++) {
      const id = `${PREFIX[c]}-${String(n).padStart(2, '0')}`;
      if (!taken.has(id) && !locate(tl, id)) { taken.add(id); return id; }
    }
  };
}

/**
 * Ops that insert a fragment (a timeline whose scenes start at 0: another verified route, a copied
 * block, a free scene) at a block boundary `at`. Later time moves by the fragment's duration and the film
 * grows by it. Product scenes and elements get new ids; a free scene keeps its id (it names its file).
 */
export function insertBlock(tl: Timeline, fragment: Timeline, at: number): Op[] {
  const list = blocks(tl);
  const bounds = [...list.map((b) => b.start), tl.video.duration];
  if (!bounds.some((b) => Math.abs(b - at) < 1e-9)) throw new Error(`${at} s is not a scene boundary (${bounds.join(', ')})`);
  const len = fragment.video.duration;
  const ops: Op[] = [];
  for (const b of list) {
    if (b.start < at) continue;
    ops.push({ op: 'update', id: b.scene.id, set: { ...placed(b.scene, b.scene.start + len) } });
    ops.push(...shiftOps(tl, b.ids, len));
  }
  const next = allocator(tl);
  const ids = new Map<string, string>();
  for (const s of fragment.scenes) ids.set(s.id, s.kind === 'free' ? s.id : next('scenes'));
  for (const c of MOVING) for (const e of track(fragment, c)) ids.set(e.id, next(c));
  const index = list.filter((b) => b.start < at).length;
  fragment.scenes.forEach((s, i) => ops.push({ op: 'add', collection: 'scenes', index: index + i, element: { ...s, id: ids.get(s.id)!, ...placed(s, s.start + at) } as El }));
  for (const c of MOVING) for (const e of track(fragment, c)) {
    const copy: El = { ...structuredClone(e), id: ids.get(e.id)!, ...shifted(c, e, at) };
    if (c === 'cursor' && typeof copy.action === 'string') copy.action = ids.get(copy.action) ?? copy.action;
    if (c === 'captions' && typeof copy.proof === 'string') copy.proof = ids.get(copy.proof) ?? copy.proof;
    if (c === 'layers') { copy.scene = ids.get(copy.scene as string) ?? copy.scene; copy.mode = 'live'; // a shape file belongs to its layer id
      const m = copy.morph as Layer['morph']; if (m) copy.morph = { ...m, from: ids.get(m.from) ?? m.from }; }
    ops.push({ op: 'add', collection: c, element: copy });
  }
  ops.push({ op: 'update', id: '@video', set: { duration: r(tl.video.duration + len) } });
  return tidy(tl, ops);
}

/** Ops that duplicate a product scene's block right after it (a verified scene reused, doc 03 §1 g). */
export function duplicateScene(tl: Timeline, id: string): Op[] {
  const b = blocks(tl).find((x) => x.scene.id === id);
  if (!b) throw new Error(`no scene ${id}`);
  if (b.scene.kind !== 'product') throw new Error(`${id} is not a product scene (a free scene is copied from its template)`);
  const fragment: Timeline = { ...tl, video: { ...tl.video, duration: r(b.end - b.start) }, scenes: [{ ...b.scene, ...placed(b.scene, 0) }],
    tracks: { camera: [], cursor: [], actions: [], captions: [], audio: [], layers: [] } };
  for (const c of MOVING) for (const e of track(tl, c)) {
    if (b.ids.includes(e.id)) (fragment.tracks as unknown as Record<string, El[]>)[c].push({ ...e, ...shifted(c, e, -b.start) });
  }
  return insertBlock(tl, fragment, b.end);
}

/** Ops that make a scene last `seconds`: what follows shifts. It cannot get shorter than what happens in it. */
export function resizeScene(tl: Timeline, id: string, seconds: number): Op[] {
  const list = blocks(tl), b = list.find((x) => x.scene.id === id);
  if (!b) throw new Error(`no scene ${id}`);
  const len = r(seconds), dt = r(len - (b.scene.end - b.scene.start)), end = b.scene.start + len;
  if (!dt) return [];
  if (!(len > 0)) throw new Error('a scene lasts above 0 s');
  if (dt < 0) for (const eid of b.ids) {
    const at = locate(tl, eid)!, last = lastOf(at.collection as Moving, at.element as El);
    if (last <= b.scene.end && last > end + 1e-6) throw new Error(`${eid} needs ${id} to last at least ${r(last - b.scene.start)} s`);
  }
  if (b.scene.transition && b.scene.transition.duration >= len) throw new Error(`the transition of ${id} needs it to last above ${b.scene.transition.duration} s`);
  const ops: Op[] = [{ op: 'update', id, set: { ...placed(b.scene, b.scene.start, len) } }];
  for (const x of list) if (x.start > b.start) ops.push({ op: 'update', id: x.scene.id, set: { ...placed(x.scene, x.scene.start + dt) } }, ...shiftOps(tl, x.ids, dt));
  ops.push({ op: 'update', id: '@video', set: { duration: r(tl.video.duration + dt) } });
  return ops;
}

/** Last second an element needs. */
function lastOf(c: Moving, e: El): number {
  if (c === 'captions') return e.end as number;
  if (c !== 'layers') return (e.t as number) + ((e.type as number | undefined) ?? 0);
  const l = e as unknown as Layer;
  return Math.max(l.keyframes.at(-1)!.t + (l.delay ?? 0), l.hold ?? 0, l.morph?.end ?? 0);
}

/** The op that makes a scene dissolve from the one before in `seconds`; undefined or 0: a cut. */
export const transitionOps = (id: string, seconds: number | undefined): Op[] =>
  [seconds ? { op: 'update', id, set: { transition: { type: 'dissolve', duration: seconds } } } : { op: 'update', id, set: {}, unset: ['transition'] }];

// ---------- stage looks and titles ----------

export type Look = 'dark' | 'light';
/** The premium backgrounds: graphite with a blue studio light, warm white with a green one. */
export const LOOKS: Record<Look, { background: string; light: string; shadow: 'studio' | 'soft' }> = {
  dark: { background: 'radial-gradient(80% 85% at 50% -10%, #343841, transparent 70%), linear-gradient(#1b1d22, #0e0f12)', light: 'rgba(92,128,255,.24)', shadow: 'studio' },
  light: { background: 'radial-gradient(110% 55% at 50% 0%, #fffefb, transparent 75%), linear-gradient(#faf7f1, #f0ebe1)', light: 'rgba(255,255,255,.85)', shadow: 'soft' },
};
const sceneAt = (tl: Timeline, t: number) => tl.scenes.find((s) => t >= s.start && t < s.end);
/** Light or dark by the first color of the background, so it also holds for an edited one. */
function lookOf(s: Scene | undefined): Look {
  const hex = s?.kind === 'product' ? s.stage?.background.match(/#([0-9a-f]{6}|[0-9a-f]{3})\b/i)?.[1] : undefined;
  if (!hex) return 'dark';
  const [red, green, blue] = (hex.length === 3 ? [...hex].map((c) => c + c) : hex.match(/../g)!).map((c) => parseInt(c, 16));
  return red * 0.299 + green * 0.587 + blue * 0.114 > 140 ? 'light' : 'dark';
}

const STAGE_ONLY = ['hold', 'morph', 'width', 'fade'] as const;
/** Ops that put a product scene on a premium background, change it, or (null) show the app again. Pieces stay where they were. */
export function lookOps(tl: Timeline, id: string, look: Look | null): Op[] {
  const s = tl.scenes.find((x) => x.id === id);
  if (s?.kind !== 'product') throw new Error(`${id} is not a product scene`);
  const layers = (tl.tracks.layers ?? []).filter((l) => l.scene === id);
  if (!look) {
    if (!s.stage) return [];
    for (const l of layers) for (const k of STAGE_ONLY) if (l[k] !== undefined) throw new Error(`${l.id} uses ${k}, which needs the background`);
  }
  // On a stage x and y are places in the frame; over the app, distances from the element.
  const sign = look ? (s.stage ? 0 : 1) : -1, [cx, cy] = [tl.video.width / 2, tl.video.height / 2], rest = s.stage ? [cx, cy] : [0, 0];
  const ops: Op[] = !look ? [{ op: 'update', id, set: {}, unset: ['stage'] }]
    : [{ op: 'update', id, set: { stage: { background: LOOKS[look].background, grain: 0.03, light: { color: LOOKS[look].light, size: 0.36,
      keyframes: s.stage?.light?.keyframes ?? [{ t: s.start, x: 0.35, y: 0.55 }, { t: s.end, x: 0.6, y: 0.45, ease: 'smooth' }] } } } }];
  if (sign) for (const l of layers) ops.push({ op: 'update', id: l.id, set: { keyframes: l.keyframes.map((k) => ({ ...k, x: r((k.x ?? rest[0]) + sign * cx), y: r((k.y ?? rest[1]) + sign * cy) })) } });
  return tidy(tl, ops);
}

/** What a caption needs to be a title of the scene it starts in, at the top of `box` (frame pixels). */
function titleFields(tl: Timeline, start: number, end: number, box?: { left: number; top: number; right: number }) {
  const len = end - start, { width, height } = tl.video;
  return { style: 'title', x: box ? round4((box.left + box.right) / 2 / width) : 0.5, y: box ? round4(box.top / height + 0.01) : 0.15, size: 0.1, align: 'center',
    color: lookOf(sceneAt(tl, start)) === 'light' ? '#14231f' : '#f4f5f7', enter: r(Math.min(1.1, len * 0.3)), exit: r(Math.min(0.7, len * 0.2)) };
}
const round4 = (n: number) => Math.round(n * 1e4) / 1e4;

export function addTitle(tl: Timeline, id: string, start: number, box?: Parameters<typeof titleFields>[3]): Op[] {
  const end = r(Math.min(start + 3.5, tl.video.duration));
  if (end - start < 0.5) throw new Error('no time left for a title here');
  return [{ op: 'add', collection: 'captions', element: { id, start: r(start), end, text: 'New title', ...titleFields(tl, start, end, box) } }];
}
/** Turns a caption into a title, or back into a plain caption. */
export function titleOps(tl: Timeline, id: string, on: boolean, box?: Parameters<typeof titleFields>[3]): Op[] {
  const c = locate(tl, id)!.element as unknown as Caption;
  return on ? [{ op: 'update', id, set: titleFields(tl, c.start, c.end, box) }] : [{ op: 'update', id, set: {}, unset: ['style', ...TITLE_KEYS.filter((k) => c[k] !== undefined)] }];
}

export type TitleStyle = 'opening' | 'moment' | 'brand' | 'call';
/** The titles of a film: how it opens, what each moment says, the brand that closes it and its call. The brand is the largest. */
export const TITLE_STYLES: Record<TitleStyle, Required<Pick<Caption, 'size' | 'weight' | 'tracking' | 'drift' | 'motion' | 'enter' | 'exit'>>> = {
  opening: { size: 0.115, weight: 500, tracking: -0.035, drift: 0.012, motion: 'fade', enter: 1.4, exit: 0.8 },
  moment: { size: 0.09, weight: 500, tracking: -0.03, drift: 0.012, motion: 'rise', enter: 1.3, exit: 0.7 },
  brand: { size: 0.125, weight: 500, tracking: -0.035, drift: 0.012, motion: 'fade', enter: 1.4, exit: 0 },
  call: { size: 0.045, weight: 400, tracking: 0, drift: 0.006, motion: 'fade', enter: 1.4, exit: 0 },
};
/** Shares of the short side for a tall frame, where a line has less room. */
export const TALL: Record<TitleStyle, number> = { opening: 0.13, moment: 0.096, brand: 0.145, call: 0.05 };
const titleStyle = (tl: Timeline, s: TitleStyle) => (tl.video.height > tl.video.width ? { ...TITLE_STYLES[s], size: TALL[s] } : TITLE_STYLES[s]);
/** The style a title has, by its looks and whether it stays to the end, or null when it was changed by hand. */
export const styleOfTitle = (tl: Timeline, c: Caption): TitleStyle | null => (Object.keys(TITLE_STYLES) as TitleStyle[]).find((name) => {
  const s = titleStyle(tl, name);
  return c.size === s.size && (c.weight ?? 600) === s.weight && c.tracking === s.tracking && c.drift === s.drift && !c.exit === !s.exit;
}) ?? null;
/** Gives a title one of the styles; its place, color and times on screen stay. */
export function titleStyleOps(tl: Timeline, id: string, style: TitleStyle): Op[] {
  const c = locate(tl, id)!.element as unknown as Caption, s = titleStyle(tl, style), len = c.end - c.start;
  return [{ op: 'update', id, set: { ...s, enter: r(Math.min(s.enter, len * 0.3)), exit: r(Math.min(s.exit, len * 0.2)) } }];
}

/** A second to look at each title, in film order: halfway through the time it is whole. */
export const moments = (tl: Timeline): { id: string; text: string; t: number }[] => tl.tracks.captions.filter((c) => c.style === 'title' && !c.image).sort((a, b) => a.start - b.start)
  .map((c) => ({ id: c.id, text: c.text, t: Math.round(Math.round(((c.start + (c.enter ?? 0) + c.end - (c.exit ?? 0)) / 2) * tl.video.fps) / tl.video.fps * 1e6) / 1e6 }));

// ---------- pieces ----------

/** The lane of each span on its track: those that overlap go one under another. */
export function lanes(spans: [number, number][]): number[] {
  const ends: number[] = [], out: number[] = [];
  for (const i of spans.map((_, n) => n).sort((a, b) => spans[a][0] - spans[b][0])) {
    const [from, to] = spans[i], free = ends.findIndex((e) => e <= from);
    out[i] = free < 0 ? ends.length : free;
    ends[out[i]] = to;
  }
  return out;
}

const layerOf = (tl: Timeline, id: string) => {
  const layers = tl.tracks.layers ?? [], l = layers.find((x) => x.id === id), scene = tl.scenes.find((s) => s.id === l?.scene);
  if (!l || scene?.kind !== 'product') throw new Error(`no layer ${id}`);
  return { l, layers, scene, rest: restOf(scene.stage, tl.video.width, tl.video.height) as { x: number; y: number } };
};

/** Cuts a layer on one side by app pixels (below 0, room around it); 0 or undefined: not cut there. */
export function cropOps(tl: Timeline, id: string, side: keyof NonNullable<Layer['crop']>, px: number | undefined): Op[] {
  const { [side]: _, ...rest } = layerOf(tl, id).l.crop ?? {}, crop = px ? { ...rest, [side]: px } : rest;
  return [Object.keys(crop).length ? { op: 'update', id, set: { crop } } : { op: 'update', id, set: {}, unset: ['crop'] }];
}

/**
 * Ops that turn a layer of a stage scene into another element (`source`) from `t` on: a new layer that comes
 * out of it where it is. The first keeps the state the app had at `t`, so the app may go on under it.
 */
export function morphInto(tl: Timeline, id: string, source: string, t: number): Op[] {
  const { l, layers, scene, rest } = layerOf(tl, id), taken = layers.find((x) => x.morph?.from === id);
  if (!scene.stage) throw new Error(`${id} can turn into another piece only in a scene with a background`);
  if (taken) throw new Error(`${id} already turns into ${taken.id}`);
  const start = r(t), end = r(Math.min(t + 1.6, scene.end));
  if (start < scene.start || start >= scene.end) throw new Error(`move the playhead into ${scene.id}, where ${id} is`);
  if (l.morph && start < l.morph.end) throw new Error(`${id} is still changing until ${l.morph.end} s`);
  if (end - start < 0.5) throw new Error('no time left in the scene for the change');
  const p = pose(keysOf(l), start, rest);
  const next: Layer = { id: allocator(tl)('layers'), scene: l.scene, source, mode: 'live', ...(l.shadow && { shadow: l.shadow }), ...(l.order !== undefined && { order: l.order }),
    morph: { from: id, start, end, ease: 'cinematic', swap: true }, keyframes: [{ t: end, x: Math.round(p.x), y: Math.round(p.y), scale: r(p.scale) }] };
  return [...(l.hold === undefined ? [{ op: 'update', id, set: { hold: start } } as Op] : []), { op: 'add', collection: 'layers', element: next as unknown as El }];
}

/** Ops that make a layer drift, up and closer, through the stretch around `t` in which it is still. */
export function driftOps(tl: Timeline, id: string, t: number): Op[] {
  const { l, layers, scene, rest } = layerOf(tl, id), delay = l.delay ?? 0, [from, to] = ownTime(layers, l);
  const keys = [...l.keyframes].sort((a, b) => a.t - b.t), i = keys.findLastIndex((k) => k.t + delay <= t + 1e-6), a = keys[i], b = keys[i + 1];
  if (!a || t < Math.max(scene.start, from) || t > Math.min(scene.end, to) || a.opacity === 0) throw new Error(`${id} is not on screen at the playhead`);
  if (b && !same(a, b, rest)) throw new Error(`${id} already moves at the playhead: choose a moment in which it is still`);
  const stop = r(b?.t ?? Math.min(scene.end, to) - delay), len = stop - a.t;
  if (len < 0.5) throw new Error(`the time ${id} is still here is too short for a drift`);
  const next: LayerKeyframe = { ...(b ?? a), t: stop, y: r((a.y ?? rest.y) - 0.9 * len), scale: r((a.scale ?? 1) * (1 + 0.002 * len)), ease: 'linear' };
  return [{ op: 'update', id, set: { keyframes: [...keys.slice(0, i + 1), next, ...keys.slice(i + 2)] } }];
}

// ---------- direct edits in the preview ----------

/** Index of the layer's keyframe at t (half a frame of tolerance), or -1. */
export const keyAt = (tl: Timeline, l: Layer, t: number) => l.keyframes.findIndex((k) => Math.abs(k.t + (l.delay ?? 0) - t) <= 0.5 / tl.video.fps);

/**
 * Ops that move a layer or a title by dx, dy frame pixels and scale it by k. At one of its keyframes a layer
 * changes that keyframe; between them, all of them, so its motion stays as it was.
 */
export function poseOps(tl: Timeline, id: string, t: number, { dx, dy, k = 1 }: { dx: number; dy: number; k?: number }): Op[] {
  const at = locate(tl, id);
  if (!at || (!dx && !dy && k === 1)) return [];
  const { width, height } = tl.video, clamp = (v: number, lo = 0) => round4(Math.min(1, Math.max(lo, v)));
  if (at.collection === 'captions') {
    const c = at.element as unknown as Caption;
    if (c.style !== 'title') return [];
    return [{ op: 'update', id, set: { x: clamp(c.x! + dx / width), y: clamp(c.y! + dy / height), size: clamp(c.size! * k, 0.01) } }];
  }
  if (at.collection !== 'layers') return [];
  const l = at.element as unknown as Layer, only = keyAt(tl, l, t);
  const stage = (tl.scenes.find((s) => s.id === l.scene) as ProductScene).stage, rest = stage ? [width / 2, height / 2] : [0, 0];
  const zoom = tl.tracks.camera.length ? sample([...tl.tracks.camera].sort((a, b) => a.t - b.t), ['zoom'], t).zoom : 1;
  const next = (f: LayerKeyframe): LayerKeyframe => ({ ...f, x: r((f.x ?? rest[0]) + dx / zoom), y: r((f.y ?? rest[1]) + dy / zoom), ...(k !== 1 && { scale: Math.max(0.05, r((f.scale ?? 1) * k)) }) });
  return [{ op: 'update', id, set: { keyframes: l.keyframes.map((f, i) => (only < 0 || only === i ? next(f) : f)) } }];
}

/** Where a box (its center moving by dx, dy) sticks: the center of the frame and the edges of the safe box. guides: lines to draw. */
export function snapBox(b: { x: number; y: number; w: number; h: number }, frame: { width: number; height: number }, safe: { left: number; top: number; right: number; bottom: number } | null, within = 10) {
  const axis = (from: number, size: number, center: number, lo?: number, hi?: number) => {
    const all = [[center, from + size / 2], ...(lo === undefined ? [] : [[lo, from], [hi!, from + size]])];
    const [line, at] = all.reduce((a, c) => (Math.abs(c[0] - c[1]) < Math.abs(a[0] - a[1]) ? c : a));
    return Math.abs(line - at) <= within ? { move: line - at, line } : { move: 0, line: null };
  };
  const x = axis(b.x, b.w, frame.width / 2, safe?.left, safe?.right), y = axis(b.y, b.h, frame.height / 2, safe?.top, safe?.bottom);
  return { dx: x.move, dy: y.move, guides: { x: x.line, y: y.line } };
}

/** The timeline with the app of a stage scene in sight and none of its pieces, to choose an element from it. */
export function appView(tl: Timeline, id: string): Timeline {
  const s = tl.scenes.find((x) => x.id === id);
  if (s?.kind !== 'product' || !s.stage) return tl;
  const bare = { ...tl, tracks: { ...tl.tracks, layers: (tl.tracks.layers ?? []).filter((l) => l.scene !== id) } };
  return applyAll(bare, tidy(bare, [{ op: 'update', id, set: {}, unset: ['stage'] }])).timeline;
}

/** The timeline with neither the pieces of a scene nor any text, to see its background and light alone. */
export const backdropOnly = (tl: Timeline, id: string): Timeline =>
  ({ ...tl, tracks: { ...tl.tracks, captions: [], layers: (tl.tracks.layers ?? []).filter((l) => l.scene !== id) } });

/** The op that lifts an element of the product scene at `t` to a live layer: a slow rise, or a slow entrance on a stage. */
export function liftLayer(tl: Timeline, source: string, t: number): Op[] {
  const scene = sceneAt(tl, t);
  if (scene?.kind !== 'product') throw new Error('a layer lifts an element of a product scene: move the playhead into one');
  const till = (s: number) => r(Math.min(t + s, scene.end)), x = tl.video.width / 2, y = tl.video.height / 2;
  const layer: Layer = { id: allocator(tl)('layers'), scene: scene.id, source, mode: 'live',
    ...(scene.stage ? { shadow: LOOKS[lookOf(scene)].shadow, keyframes: [{ t: r(t), x, y: y + 60, scale: 1, opacity: 0, blur: 12 }, { t: till(1.6), x, y, scale: 1, opacity: 1, blur: 0, ease: 'cinematic' as const }] }
      : { keyframes: [{ t: r(t), x: 0, y: 0, scale: 1, opacity: 1 }, { t: till(2.4), x: 0, y: -24, scale: 1.08, opacity: 1, ease: 'cinematic' as const }] }) };
  return [{ op: 'add', collection: 'layers', element: layer as unknown as El }];
}
