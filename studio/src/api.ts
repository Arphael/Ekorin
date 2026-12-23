// Studio's API client (src/studio/server.ts). The session token comes in index.html; writes send it.
import type { Timeline } from '../../src/compose/timeline.ts';
import type { Conflict } from '../../src/studio/core.ts';

const token = document.querySelector<HTMLMetaElement>('meta[name="ekorin-token"]')?.content ?? '';

async function post<T>(api: string, body: unknown): Promise<{ status: number; data: T }> {
  const r = await fetch(`/studio/api/${api}`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-ekorin-token': token }, body: JSON.stringify(body) });
  return { status: r.status, data: await r.json().catch(() => ({})) as T };
}

export async function loadState(): Promise<{ timeline: Timeline; errors: string[]; workspace: string }> {
  const r = await fetch('/studio/api/state');
  if (!r.ok) throw new Error(r.status === 403 ? 'Open Studio with the link printed by ekorin studio.' : `state: HTTP ${r.status}`);
  return r.json();
}
export const validate = (timeline: Timeline) => post<{ errors: string[] }>('validate', { timeline }).then((r) => r.data.errors ?? []);
export type SaveResult =
  | { kind: 'saved'; timeline: Timeline; message: string; applied: unknown[] }
  | { kind: 'conflict'; conflicts: Conflict[]; disk: Timeline }
  | { kind: 'invalid'; errors: string[] };
export async function save(base: Timeline, timeline: Timeline): Promise<SaveResult> {
  const r = await post<Record<string, never>>('save', { base, timeline });
  if (r.status === 200) return { kind: 'saved', ...(r.data as object) } as SaveResult;
  if (r.status === 409) return { kind: 'conflict', ...(r.data as object) } as SaveResult;
  if (r.status === 422) return { kind: 'invalid', ...(r.data as object) } as SaveResult;
  throw new Error(`save: HTTP ${r.status}`);
}
export function onDiskChange(fn: (e: { author: string; summary: string; timeline: Timeline }) => void): () => void {
  const es = new EventSource('/studio/api/events');
  es.addEventListener('changed-on-disk', (e) => fn(JSON.parse((e as MessageEvent).data)));
  return () => es.close();
}

// ---------- phase C tools (scenes, audio, layers, checks) ----------
async function call<T>(api: string, body: unknown): Promise<T> {
  const r = await post<T & { error?: string }>(api, body);
  if (r.status !== 200) throw new Error(r.data.error ?? `${api}: HTTP ${r.status}`);
  return r.data;
}
export interface Library { audio: { src: string; licensed: boolean }[]; routes: { route: string; problems: string[] }[]; templates: string[] }
export async function library(): Promise<Library> {
  const r = await fetch('/studio/api/library');
  if (!r.ok) throw new Error(`library: HTTP ${r.status}`);
  return r.json();
}
export const audioUrl = (src: string) => `/studio/api/audio?src=${encodeURIComponent(src)}`;
export const fragment = (route: string) => call<{ fragment: Timeline }>('fragment', { route }).then((r) => r.fragment);
export const newScene = (template: string, id: string) => call<object>('scene', { template, id });
export interface CheckRun { ok: boolean; safeArea: string; keyframes: { t: number; reason: string; checks: { check: string; target: string; measured: number | string; threshold: number | string; result: 'pass' | 'fail' | 'warn' | 'intended' }[] }[] }
export const check = (timeline: Timeline) => call<CheckRun>('check', { timeline });
export interface Moment { id: string; text: string; t: number; image: string; approved: string | null }
export const moments = (timeline: Timeline) => call<{ moments: Moment[] }>('moments', { timeline }).then((r) => r.moments);
export const convert = (id: string) => call<{ message: string }>('convert', { id }).then((r) => r.message);
export type Shape = { type: string; text?: string; fill?: string; [k: string]: unknown };
export interface Shapes { file: { shapes: Shape[]; original: Shape[]; ssim: number; unsupported: string[] }; blocker: string | null }
export async function shapes(id: string): Promise<Shapes> {
  const r = await fetch(`/studio/api/shapes?id=${encodeURIComponent(id)}`);
  const d = await r.json();
  if (!r.ok) throw new Error(d.error ?? `shapes: HTTP ${r.status}`);
  return d;
}
export const saveShapes = (id: string, list: Shape[]) => call<Shapes>('shapes', { id, shapes: list });
