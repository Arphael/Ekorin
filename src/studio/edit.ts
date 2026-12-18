// Scene and layer edits of Studio (doc 03 §1 g, h) as plain operations, so they undo as one step and
// merge by id like any other edit. A scene owns a block of film time, from its start to the next scene's
// start (the last one to the end of the film), and the camera keys, cursor points, actions, captions and
// layers that start inside it: moving the scene moves them. Audio stays in film time (music spans scenes).
import type { Scene, Timeline } from '../compose/timeline.ts';
import type { Layer } from '../compose/layers.ts';
import { locate, type Collection, type Op } from './core.ts';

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
  if (c === 'layers') return { keyframes: (e.keyframes as { t: number }[]).map((k) => ({ ...k, t: r(k.t + dt) })) };
  if (c === 'captions') return { start: r((e.start as number) + dt), end: r((e.end as number) + dt) };
  return { t: r((e.t as number) + dt) };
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
  return ids.map((id) => { const at = locate(tl, id)!; return { op: 'update', id, set: shifted(at.collection as Moving, at.element as El, dt) } as Op; });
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
    ops.push({ op: 'add', collection: 'scenes', element: { ...b.scene, start: r(at), end: r(at + b.scene.end - b.start) } as El });
    ops.push(...shiftOps(tl, b.ids, r(at - b.start)));
    at += len;
  }
  return ops;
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
    ops.push({ op: 'update', id: b.scene.id, set: { start: r(b.scene.start + len), end: r(b.scene.end + len) } });
    ops.push(...shiftOps(tl, b.ids, len));
  }
  const next = allocator(tl);
  const ids = new Map<string, string>();
  for (const s of fragment.scenes) ids.set(s.id, s.kind === 'free' ? s.id : next('scenes'));
  for (const c of MOVING) for (const e of track(fragment, c)) ids.set(e.id, next(c));
  const index = list.filter((b) => b.start < at).length;
  fragment.scenes.forEach((s, i) => ops.push({ op: 'add', collection: 'scenes', index: index + i, element: { ...s, id: ids.get(s.id)!, start: r(s.start + at), end: r(s.end + at) } as El }));
  for (const c of MOVING) for (const e of track(fragment, c)) {
    const copy: El = { ...structuredClone(e), id: ids.get(e.id)!, ...shifted(c, e, at) };
    if (c === 'cursor' && typeof copy.action === 'string') copy.action = ids.get(copy.action) ?? copy.action;
    if (c === 'layers') { copy.scene = ids.get(copy.scene as string) ?? copy.scene; copy.mode = 'live'; } // a shape file belongs to its layer id
    ops.push({ op: 'add', collection: c, element: copy });
  }
  ops.push({ op: 'update', id: '@video', set: { duration: r(tl.video.duration + len) } });
  return ops;
}

/** Ops that duplicate a product scene's block right after it (a verified scene reused, doc 03 §1 g). */
export function duplicateScene(tl: Timeline, id: string): Op[] {
  const b = blocks(tl).find((x) => x.scene.id === id);
  if (!b) throw new Error(`no scene ${id}`);
  if (b.scene.kind !== 'product') throw new Error(`${id} is not a product scene (a free scene is copied from its template)`);
  const fragment: Timeline = { ...tl, video: { ...tl.video, duration: r(b.end - b.start) }, scenes: [{ ...b.scene, start: 0, end: r(b.scene.end - b.start) }],
    tracks: { camera: [], cursor: [], actions: [], captions: [], audio: [], layers: [] } };
  for (const c of MOVING) for (const e of track(tl, c)) {
    if (b.ids.includes(e.id)) (fragment.tracks as unknown as Record<string, El[]>)[c].push({ ...e, ...shifted(c, e, -b.start) });
  }
  return insertBlock(tl, fragment, b.end);
}

/** The op that lifts an element of the product scene at `t` to a live layer: at rest, then rising. */
export function liftLayer(tl: Timeline, source: string, t: number): Op[] {
  const scene = tl.scenes.find((s) => t >= s.start && t < s.end);
  if (scene?.kind !== 'product') throw new Error('a layer lifts an element of a product scene: move the playhead into one');
  const end = r(Math.min(t + 0.6, scene.end));
  const layer: Layer = { id: allocator(tl)('layers'), scene: scene.id, source, mode: 'live',
    keyframes: [{ t: r(t), x: 0, y: 0, scale: 1, opacity: 1 }, { t: end, x: 0, y: -40, scale: 1.15, opacity: 1, ease: 'outQuint' }] };
  return [{ op: 'add', collection: 'layers', element: layer as unknown as El }];
}
