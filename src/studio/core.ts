// Studio core (doc 03 §3-§4): pure editing of composition/timeline.json, shared by Studio and the CLI.
// Every edit is an operation on an element id; each has an inverse (undo). diffTimeline gives the ops
// from one timeline to another, by id; merge applies another author's changes onto ours and reports
// the ids both changed differently (conflicts), so nobody's edit is silently lost.
import type { Timeline } from '../compose/timeline.ts';

type Json = null | boolean | number | string | Json[] | { [k: string]: Json };
type Element = { id: string; [k: string]: unknown };

/** Where elements live. `@video` and `@projection` are the two settings objects, edited like elements. */
export const COLLECTIONS = ['scenes', 'camera', 'cursor', 'actions', 'captions', 'audio', 'layers'] as const;
export type Collection = (typeof COLLECTIONS)[number];
const SETTINGS = { '@video': 'video', '@projection': 'projection' } as const;

export type Op =
  | { op: 'update'; id: string; set: Record<string, unknown>; unset?: string[] }
  | { op: 'add'; collection: Collection; element: Element; index?: number }
  | { op: 'remove'; id: string };

const clone = <T>(v: T): T => structuredClone(v);
const eq = (a: unknown, b: unknown) => stable(a) === stable(b);

/** The elements of a collection; `create` adds a missing optional track (only when adding to it). */
function list(tl: Timeline, c: Collection, create = false): Element[] {
  if (c === 'scenes') return tl.scenes as unknown as Element[];
  const tracks = tl.tracks as unknown as Record<string, Element[] | undefined>;
  return create ? (tracks[c] ??= []) : tracks[c] ?? [];
}

/** The element with this id and where it is. */
export function locate(tl: Timeline, id: string): { collection: Collection; index: number; element: Element } | null {
  for (const c of COLLECTIONS) {
    const index = list(tl, c).findIndex((e) => e.id === id);
    if (index >= 0) return { collection: c, index, element: list(tl, c)[index] };
  }
  return null;
}

/** Applies one operation to a copy; returns the new timeline and the operation that undoes it. */
export function apply(tl: Timeline, op: Op): { timeline: Timeline; inverse: Op } {
  const next = clone(tl);
  if (op.op === 'add') {
    if (!COLLECTIONS.includes(op.collection)) throw new Error(`unknown collection ${op.collection}`);
    if (!op.element?.id) throw new Error('an added element needs an id');
    if (op.element.id in SETTINGS || locate(next, op.element.id)) throw new Error(`id ${op.element.id} already exists`);
    const l = list(next, op.collection, true);
    const index = op.index === undefined ? l.length : Math.max(0, Math.min(op.index, l.length));
    l.splice(index, 0, clone(op.element));
    return { timeline: next, inverse: { op: 'remove', id: op.element.id } };
  }
  if (op.op === 'remove') {
    const at = locate(next, op.id);
    if (!at) throw new Error(`no element ${op.id}`);
    list(next, at.collection).splice(at.index, 1);
    return { timeline: next, inverse: { op: 'add', collection: at.collection, element: at.element, index: at.index } };
  }
  if (op.op === 'update') {
    const target = (op.id in SETTINGS
      ? (next as unknown as Record<string, Record<string, unknown>>)[SETTINGS[op.id as keyof typeof SETTINGS]]
      : locate(next, op.id)?.element) as Record<string, unknown> | undefined;
    if (!target) throw new Error(`no element ${op.id}`);
    if ('id' in (op.set ?? {}) || op.unset?.includes('id')) throw new Error('an id cannot change (remove and add instead)');
    const set: Record<string, unknown> = {}, unset: string[] = [];
    for (const k of [...Object.keys(op.set ?? {}), ...(op.unset ?? [])]) {
      if (k in target) set[k] = clone(target[k]); else unset.push(k);
    }
    for (const [k, v] of Object.entries(op.set ?? {})) target[k] = clone(v);
    for (const k of op.unset ?? []) delete target[k];
    return { timeline: next, inverse: { op: 'update', id: op.id, set, ...(unset.length ? { unset } : {}) } };
  }
  throw new Error(`unknown operation ${(op as { op: string }).op}`);
}

/** Several operations as one step; the inverse undoes them in reverse order. */
export function applyAll(tl: Timeline, ops: Op[]): { timeline: Timeline; inverse: Op[] } {
  const inverse: Op[] = [];
  for (const op of ops) { const r = apply(tl, op); tl = r.timeline; inverse.unshift(r.inverse); }
  return { timeline: tl, inverse };
}

/** Undo/redo in memory (doc 03 §3); `validate` returns errors, and an edit with errors is not applied. */
export class History {
  private undos: Op[][] = [];
  private redos: Op[][] = [];
  timeline: Timeline;
  private validate: (tl: Timeline) => string[];
  constructor(timeline: Timeline, validate: (tl: Timeline) => string[] = () => []) { this.timeline = timeline; this.validate = validate; }
  get canUndo() { return this.undos.length > 0; }
  get canRedo() { return this.redos.length > 0; }

  /** Applies the ops as one step; returns the validation errors (nothing changes when there are any). */
  edit(ops: Op[]): string[] {
    const r = applyAll(this.timeline, ops);
    const errors = this.validate(r.timeline);
    if (errors.length) return errors;
    this.timeline = r.timeline;
    this.undos.push(r.inverse);
    this.redos = [];
    return [];
  }
  undo() { this.step(this.undos, this.redos); }
  redo() { this.step(this.redos, this.undos); }
  /** A new base (after a reload or a merge): the stacks no longer apply. */
  reset(tl: Timeline) { this.timeline = tl; this.undos = []; this.redos = []; }
  private step(from: Op[][], to: Op[][]) {
    const ops = from.pop();
    if (!ops) return;
    const r = applyAll(this.timeline, ops);
    this.timeline = r.timeline;
    to.push(r.inverse);
  }
}

// ---------- stable serialization ----------

/** JSON with sorted keys on one line (elements of a track, and comparisons). */
export function stable(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(stable).join(',')}]`;
  if (v && typeof v === 'object') return `{${Object.keys(v).sort().filter((k) => (v as Record<string, unknown>)[k] !== undefined).map((k) => `${JSON.stringify(k)}:${stable((v as Record<string, unknown>)[k])}`).join(',')}}`;
  return JSON.stringify(v ?? null);
}

/**
 * timeline.json as Studio and the agent write it: sorted keys, 2 spaces, and one element per line in
 * `scenes` and every track, so a git diff shows one line per changed element. Parsing and writing again
 * gives the same bytes.
 */
export function serialize(tl: Timeline): string {
  const ind = (n: number) => '  '.repeat(n);
  const elements = (arr: unknown[], depth: number) => (arr.length ? `[\n${arr.map((e) => ind(depth + 1) + stable(e)).join(',\n')}\n${ind(depth)}]` : '[]');
  const write = (v: unknown, depth: number, key?: string, parent?: string): string => {
    if (Array.isArray(v) && (key === 'scenes' || parent === 'tracks') && v.every((e) => e && typeof e === 'object' && !Array.isArray(e))) return elements(v, depth);
    if (Array.isArray(v)) return stable(v);
    if (v && typeof v === 'object') {
      const keys = Object.keys(v).sort().filter((k) => (v as Record<string, unknown>)[k] !== undefined);
      if (!keys.length) return '{}';
      return `{\n${keys.map((k) => `${ind(depth + 1)}${JSON.stringify(k)}: ${write((v as Record<string, unknown>)[k], depth + 1, k, key)}`).join(',\n')}\n${ind(depth)}}`;
    }
    return JSON.stringify(v);
  };
  return write(tl, 0) + '\n';
}

// ---------- semantic diff ----------

function settingsOps(a: Timeline, b: Timeline): Op[] {
  const out: Op[] = [];
  for (const [id, key] of Object.entries(SETTINGS)) {
    const x = (a as unknown as Record<string, Record<string, unknown>>)[key] ?? {}, y = (b as unknown as Record<string, Record<string, unknown>>)[key] ?? {};
    const op = patchOf(id, x, y);
    if (op) out.push(op);
  }
  return out;
}

function patchOf(id: string, x: Record<string, unknown>, y: Record<string, unknown>): Op | null {
  const set: Record<string, unknown> = {}, unset: string[] = [];
  for (const k of Object.keys(y)) if (!eq(x[k], y[k])) set[k] = clone(y[k]);
  for (const k of Object.keys(x)) if (!(k in y)) unset.push(k);
  if (!Object.keys(set).length && !unset.length) return null;
  return { op: 'update', id, set, ...(unset.length ? { unset } : {}) };
}

/** The operations that turn `a` into `b`, by element id (reordering alone is not a change). */
export function diffTimeline(a: Timeline, b: Timeline): Op[] {
  const out: Op[] = settingsOps(a, b);
  for (const c of COLLECTIONS) {
    const la = list(a, c), lb = list(b, c);
    const ida = new Map(la.map((e) => [e.id, e])), idb = new Map(lb.map((e) => [e.id, e]));
    for (const e of la) if (!idb.has(e.id)) out.push({ op: 'remove', id: e.id });
    lb.forEach((e, index) => {
      const was = ida.get(e.id);
      if (!was) out.push({ op: 'add', collection: c, element: e, index });
      else { const op = patchOf(e.id, was, e); if (op) out.push(op); }
    });
  }
  return out;
}

const idOf = (op: Op) => (op.op === 'add' ? op.element.id : op.id);

export interface Conflict { id: string; mine: Json | 'removed'; theirs: Json | 'removed'; base: Json | 'absent' }

/**
 * Applies `theirs` (changes since `base`) onto `mine`. A conflict is an id both sides changed since the
 * base to different results, or one removed while the other changed it; conflicting ids keep `mine`
 * and are reported, everything else from `theirs` is applied.
 */
export function merge(base: Timeline, mine: Timeline, theirs: Timeline): { timeline: Timeline; conflicts: Conflict[]; applied: Op[] } {
  const ours = diffTimeline(base, mine), other = diffTimeline(base, theirs);
  const touched = new Set(ours.map(idOf));
  const value = (tl: Timeline, id: string): Json | 'removed' => {
    if (id in SETTINGS) return clone((tl as unknown as Record<string, Json>)[SETTINGS[id as keyof typeof SETTINGS]]);
    return (clone(locate(tl, id)?.element) as Json) ?? 'removed';
  };
  const conflicts: Conflict[] = [];
  const applied: Op[] = [];
  let tl = mine;
  for (const op of other) {
    const id = idOf(op);
    if (touched.has(id)) {
      if (!eq(value(mine, id), value(theirs, id))) {
        const b = id in SETTINGS || locate(base, id) ? value(base, id) : 'absent';
        conflicts.push({ id, mine: value(mine, id), theirs: value(theirs, id), base: b === 'removed' ? 'absent' : b });
      }
      continue;
    }
    tl = apply(tl, op).timeline;
    applied.push(op);
  }
  return { timeline: tl, conflicts, applied };
}

/** Ids whose element differs between two timelines (added, removed or changed). */
export const changedIds = (a: Timeline, b: Timeline) => new Set(diffTimeline(a, b).map(idOf));

// ---------- commit message ----------

const fmt = (v: unknown) => (typeof v === 'number' ? `${Math.round(v * 1000) / 1000}` : typeof v === 'string' ? JSON.stringify(v.length > 24 ? `${v.slice(0, 23)}…` : v) : stable(v));
const TIME_KEYS = ['t', 'start'];

/** `studio: edit cap-1 text; move cam-2 3.2s→3.6s; add cap-3; remove cur-04` (doc 03 §3). */
export function describe(author: string, base: Timeline, next: Timeline): string {
  const parts = diffTimeline(base, next).map((op) => {
    if (op.op === 'add') return `add ${op.element.id}`;
    if (op.op === 'remove') return `remove ${op.id}`;
    const was = (op.id in SETTINGS ? (base as unknown as Record<string, Record<string, unknown>>)[SETTINGS[op.id as keyof typeof SETTINGS]] : locate(base, op.id)?.element) ?? {};
    const keys = [...Object.keys(op.set), ...(op.unset ?? [])];
    const time = keys.find((k) => TIME_KEYS.includes(k));
    if (time && keys.length === 1 + (keys.includes('end') ? 1 : 0)) return `move ${op.id} ${fmt(was[time])}s→${fmt(op.set[time])}s`;
    const plain = (v: unknown) => v === null || typeof v !== 'object';
    if (keys.length === 1 && keys[0] in op.set && plain(was[keys[0]]) && plain(op.set[keys[0]])) return `edit ${op.id} ${keys[0]} ${fmt(was[keys[0]])}→${fmt(op.set[keys[0]])}`;
    return `edit ${op.id} ${keys.sort().join(', ')}`;
  });
  return `${author}: ${parts.length ? parts.join('; ') : 'no changes'}`;
}
