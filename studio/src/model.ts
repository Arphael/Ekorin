// What Studio knows about the timeline's elements: tracks, kinds, new ids and conflict resolution.
import type { Timeline } from '../../src/compose/timeline.ts';
import { apply, applyAll, locate, merge, type Collection, type Conflict, type Op } from '../../src/studio/core.ts';

export type El = { id: string; [k: string]: unknown };
export interface Track { key: Collection; label: string; color: string; span: boolean; editable: boolean }

/** Tracks top to bottom. Spans have start/end (or keyframes, for layers); the rest are points at t. */
export const TRACKS: Track[] = [
  { key: 'scenes', label: 'Scenes', color: 'var(--track-scene)', span: true, editable: false },
  { key: 'camera', label: 'Camera', color: 'var(--track-camera)', span: false, editable: true },
  { key: 'cursor', label: 'Cursor', color: 'var(--track-cursor)', span: false, editable: true },
  { key: 'actions', label: 'Actions', color: 'var(--track-action)', span: false, editable: false },
  { key: 'captions', label: 'Captions', color: 'var(--track-caption)', span: true, editable: true },
  { key: 'layers', label: 'Layers', color: 'var(--track-layer)', span: true, editable: true },
  { key: 'audio', label: 'Audio', color: 'var(--track-audio)', span: true, editable: true },
];

export function elements(tl: Timeline, key: Collection): El[] {
  if (key === 'scenes') return tl.scenes as unknown as El[];
  return ((tl.tracks as unknown as Record<string, El[] | undefined>)[key] ?? []);
}

/** [start, end] of an element on the ruler. */
export function spanOf(key: Collection, e: El): [number, number] {
  if (key === 'layers') { const k = (e.keyframes as { t: number }[]) ?? []; return [k[0]?.t ?? 0, k.at(-1)?.t ?? 0]; }
  if (key === 'audio') { const s = e.start as number; return [s, s + ((e.out as number) - (e.in as number))]; }
  if ('start' in e) return [e.start as number, e.end as number];
  return [e.t as number, e.t as number];
}

const PREFIX: Partial<Record<Collection, string>> = { captions: 'cap', camera: 'cam', cursor: 'cur', layers: 'lay', audio: 'aud' };
/** The next free id of a kind (cap-03 after cap-01 and cap-02), unique in the whole timeline. */
export function nextId(tl: Timeline, key: Collection): string {
  const p = PREFIX[key] ?? key;
  for (let n = 1; ; n++) { const id = `${p}-${String(n).padStart(2, '0')}`; if (!locate(tl, id)) return id; }
}

/** Ops that move an element by dt seconds (spans keep their length; layers move all keyframes). */
export function moveOps(key: Collection, e: El, dt: number): Op[] {
  const r = (n: number) => Math.round(n * 1000) / 1000;
  if (key === 'layers') return [{ op: 'update', id: e.id, set: { keyframes: (e.keyframes as { t: number }[]).map((k) => ({ ...k, t: r(k.t + dt) })) } }];
  if ('start' in e && 'end' in e) return [{ op: 'update', id: e.id, set: { start: r((e.start as number) + dt), end: r((e.end as number) + dt) } }];
  if ('start' in e) return [{ op: 'update', id: e.id, set: { start: r((e.start as number) + dt) } }];
  return [{ op: 'update', id: e.id, set: { t: r((e.t as number) + dt) } }];
}

export type Choice = 'mine' | 'theirs';
/**
 * The timeline to save after a conflict: what is on disk now, plus every change of mine that does not
 * conflict, plus my value for each conflicting id where the user chose mine.
 */
export function resolve(base: Timeline, mine: Timeline, disk: Timeline, conflicts: Conflict[], choices: Record<string, Choice>): Timeline {
  let tl = merge(base, disk, mine).timeline;
  for (const c of conflicts) {
    if (choices[c.id] !== 'mine') continue;
    if (c.id.startsWith('@')) { tl = apply(tl, { op: 'update', id: c.id, set: c.mine as Record<string, unknown> }).timeline; continue; }
    const ops: Op[] = [];
    if (locate(tl, c.id)) ops.push({ op: 'remove', id: c.id });
    const where = locate(mine, c.id);
    if (c.mine !== 'removed' && where) ops.push({ op: 'add', collection: where.collection, element: c.mine as El, index: where.index });
    tl = applyAll(tl, ops).timeline;
  }
  return tl;
}

export const fmtTime = (t: number) => {
  const m = Math.floor(t / 60), s = t - m * 60;
  return `${String(m).padStart(2, '0')}:${s.toFixed(2).padStart(5, '0')}`;
};
