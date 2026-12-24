// composition/timeline.json (doc 02 §2, ekorin.timeline/1), with the approved changes of 2026-12-16:
// a product scene replays its route's verified steps (fromStep = first filmed step; earlier steps are
// applied before the scene starts) instead of loading a state snapshot.
import type { Step, Steps } from '../cli/steps.ts';
import type { AudioClip } from '../render/audio.ts';
import { validateLayers, type Layer } from './layers.ts';
import { FORMATS, projectionOf } from './reframe.ts';
import { EASES } from './runtime/motion.js';

/** Behind the pieces of a stage scene. The light's x and y (0-1) are its center; size (its radius) is a share of the long side. */
export interface Stage {
  background: string; grain?: number;
  light?: { color: string; size: number; keyframes: { t: number; x?: number; y?: number; opacity?: number; ease?: Ease }[] };
}
/** From the scene before, which must end where this one starts. Seconds, at the beginning of this scene. */
export interface Transition { type: 'dissolve'; duration: number }
/** With `stage`, the app is hidden and only its layers show, placed freely in the frame. */
export type ProductScene = { id: string; kind: 'product'; start: number; end: number; route: string; fromStep: string; stage?: Stage; transition?: Transition };
/** Shown from composition/scenes/<id>.html (src/compose/scenes.ts). */
export type FreeScene = { id: string; kind: 'free'; start: number; end: number; route?: undefined; fromStep?: undefined; transition?: Transition };
export type Scene = ProductScene | FreeScene;
export const productScenes = (tl: { scenes: Scene[] }) => tl.scenes.filter((s): s is ProductScene => s.kind === 'product');
export type Ease = 'linear' | 'inOutCubic' | 'outQuint' | 'cinematic' | 'smooth';
export interface Font { family: string; src: string; weight?: number; license: string }
export interface Caption {
  id: string; start: number; end: number; text: string; style?: string; important?: boolean; evidence?: string;
  /** The action that proves what it says: showing it earlier is a warning. */
  proof?: string;
  /** Style title only: x and y (0-1) of its top and, by align, its left, center or right; size, a share of the short side. */
  x?: number; y?: number; size?: number; align?: 'left' | 'center' | 'right'; weight?: number; color?: string;
  /** Seconds coming in and leaving, inside start-end. */
  enter?: number; exit?: number; motion?: 'rise' | 'fade' | 'blur';
  /** Letter spacing in em; share by which it slowly grows from start to end. */
  tracking?: number; drift?: number;
  /** A picture of the workspace's assets/, `size` tall, in the place of the text, which describes it (a logo). */
  image?: string;
}
export interface Timeline {
  schema: string;
  video: { width: number; height: number; fps: number; duration: number; fonts?: Font[] };
  projection: { viewport: [number, number]; scale: number };
  scenes: Scene[];
  tracks: {
    camera: { id: string; t: number; x: number; y: number; zoom: number; ease: Ease }[];
    cursor: { id: string; t: number; target?: string; offset?: [number, number]; click?: boolean; action?: string }[];
    /** type: seconds a fill takes, letter by letter. */
    actions: { id: string; t: number; step: string; type?: number }[];
    captions: Caption[];
    audio: AudioClip[];
    layers?: Layer[];
  };
}

const SCHEMA = 'ekorin.timeline/1';
const FPS = [24, 25, 30, 50, 60];
const FIRST_ACTION = 1.5, GAP = 1.5, LEAD = 0.6, TAIL = 2;
const CLICKS = new Set(['click', 'fill', 'check', 'select']);

/** CSS selector for a steps.json target (testid=x or CSS). */
export const selectorOf = (target: string) =>
  target.startsWith('testid=') ? `[data-testid="${target.slice(7)}"]` : target;

const round = (n: number) => Math.round(n * 1000) / 1000;
const pad = (n: number) => String(n).padStart(2, '0');

interface BriefLike { video?: { format?: unknown; resolution?: unknown; fps?: unknown; duration_s?: unknown } }

/** Initial timeline for one route: a product scene, a static camera, the cursor on each action. */
export function composeTimeline(route: string, steps: Steps, brief: BriefLike) {
  const warnings: string[] = [];
  const list = steps.steps;
  if (list[0]?.do !== 'goto') throw new Error(`${route}: the first step must be a goto (the scene starts by loading the app)`);
  if (list.length < 2) throw new Error(`${route}: no steps after the first goto`);

  const v = brief.video ?? {};
  const res = Array.isArray(v.resolution) && v.resolution.length === 2 ? v.resolution as [number, number]
    : FORMATS[v.format as string] ?? FORMATS['9:16'];
  const fps = FPS.includes(v.fps as number) ? v.fps as number : 30;

  const actions: Timeline['tracks']['actions'] = [];
  const cursor: Timeline['tracks']['cursor'] = [];
  list.slice(1).filter((s) => s.do).forEach((s, i) => {
    const t = round(FIRST_ACTION + i * GAP);
    const id = `act-${pad(i + 1)}`;
    actions.push({ id, t, step: `routes/${route}/steps.json#${s.id}` });
    if (s.target && CLICKS.has(s.do!)) {
      cursor.push({ id: `cur-${pad(cursor.length + 1)}`, t: round(t - LEAD), target: selectorOf(s.target) });
      cursor.push({ id: `cur-${pad(cursor.length + 1)}`, t, click: true, action: id });
    }
  });
  const needed = round((actions.at(-1)?.t ?? 0) + TAIL);
  const duration = typeof v.duration_s === 'number' && v.duration_s > 0 ? v.duration_s : needed;
  for (const a of actions) if (a.t >= duration) warnings.push(`${a.id} at ${a.t} s is past the duration (${duration} s)`);

  const timeline: Timeline = {
    schema: SCHEMA,
    video: { width: res[0], height: res[1], fps, duration },
    projection: projectionOf(res),
    scenes: [{ id: 'sc-01', kind: 'product', start: 0, end: duration, route, fromStep: list[1].id }],
    tracks: {
      camera: [{ id: 'cam-01', t: 0, x: 0.5, y: 0.5, zoom: 1, ease: 'linear' }],
      cursor, actions, captions: [], audio: [],
    },
  };
  return { timeline, warnings };
}

// ---------- validation ----------

const num = (v: unknown) => typeof v === 'number' && Number.isFinite(v);
const between = (v: unknown, lo: number, hi: number) => num(v) && (v as number) >= lo && (v as number) <= hi;
/** A CSS value written into a style: no declarations of its own and nothing loaded from elsewhere. */
export const cssValue = (v: unknown) => typeof v === 'string' && !!v.trim() && !/[;{}]|url\(|image-set\(/i.test(v);
const STEP_REF = /^routes\/([a-z0-9][a-z0-9-]*)\/steps\.json#(.+)$/;

function stageErrors(s: ProductScene, tl: Timeline): string[] {
  const g = s.stage!, out: string[] = [];
  if (!cssValue(g.background)) out.push('stage.background: a CSS color or gradient (no url)');
  if (g.grain !== undefined && !between(g.grain, 0, 1)) out.push('stage.grain must be between 0 and 1');
  const [w, h] = tl.projection?.viewport ?? [0, 0], scale = tl.projection?.scale;
  if (w * scale < tl.video.width || h * scale < tl.video.height) out.push('a stage needs a projection (viewport x scale) that can cover the frame');
  const l = g.light;
  if (l !== undefined) {
    if (!cssValue(l.color)) out.push('stage.light.color: a CSS color');
    if (!between(l.size, 0.01, 2)) out.push('stage.light.size must be between 0.01 and 2');
    if (!Array.isArray(l.keyframes) || !l.keyframes.length) out.push('stage.light needs at least one keyframe');
    else l.keyframes.forEach((k, i) => {
      if (!between(k.t, s.start, s.end)) out.push(`stage.light keyframe t ${k.t} is outside its scene`);
      if (i && k.t <= l.keyframes[i - 1].t) out.push('stage.light keyframes must be in time order');
      for (const key of ['x', 'y'] as const) if (k[key] !== undefined && !num(k[key])) out.push(`stage.light ${key} must be a number`);
      if (k.opacity !== undefined && !between(k.opacity, 0, 1)) out.push('stage.light opacity must be between 0 and 1');
      if (k.ease !== undefined && !EASES.includes(k.ease)) out.push(`stage.light ease must be one of ${EASES.join(', ')}`);
    });
  }
  return out;
}

/** Why a scene cannot dissolve from the one before it. */
export function transitionErrors(s: Scene, prev: Scene | undefined): string[] {
  const { type, duration } = s.transition!, out: string[] = [];
  if (type !== 'dissolve') out.push('transition.type must be dissolve');
  if (!num(duration) || duration <= 0 || duration >= s.end - s.start) out.push('transition.duration must be above 0 and shorter than the scene');
  if (!prev || prev.end !== s.start) out.push('a transition needs a scene that ends where this one starts');
  else if (prev.kind === 'free' && s.kind === 'free') out.push('a transition between two free scenes is not supported');
  else if (prev.kind === 'product' && s.kind === 'product' && !(prev.stage && s.stage)) out.push('a transition between two product scenes needs a stage in both');
  return out;
}

export const TITLE_KEYS = ['x', 'y', 'size', 'align', 'weight', 'color', 'enter', 'exit', 'motion', 'tracking', 'drift', 'image'] as const;
function titleErrors(c: Caption): string[] {
  const used = TITLE_KEYS.filter((k) => c[k] !== undefined);
  if (c.style !== 'title') return used.length ? [`${used.join(', ')}: only for style title`] : [];
  const out: string[] = [];
  if (!between(c.x, 0, 1)) out.push('x must be between 0 and 1');
  if (!between(c.y, 0, 1)) out.push('y must be between 0 and 1');
  if (!num(c.size) || c.size! <= 0 || c.size! > 1) out.push('size must be above 0 and at most 1');
  if (c.align !== undefined && !['left', 'center', 'right'].includes(c.align)) out.push('align must be left, center or right');
  if (c.motion !== undefined && !['rise', 'fade', 'blur'].includes(c.motion)) out.push('motion must be rise, fade or blur');
  if (c.tracking !== undefined && !between(c.tracking, -0.2, 1)) out.push('tracking must be between -0.2 and 1 em');
  if (c.drift !== undefined && !between(c.drift, 0, 0.2)) out.push('drift must be between 0 and 0.2');
  if (c.image !== undefined && !(typeof c.image === 'string' && /^assets\/[^\\:?#]+$/.test(c.image) && !c.image.split('/').includes('..'))) out.push('image must be a file inside assets/');
  if (c.weight !== undefined && !between(c.weight, 1, 1000)) out.push('weight must be between 1 and 1000');
  if (c.color !== undefined && !cssValue(c.color)) out.push('color: a CSS color');
  const enter = c.enter ?? 0, exit = c.exit ?? 0;
  if (!num(enter) || !num(exit) || enter < 0 || exit < 0 || enter + exit >= c.end - c.start) out.push('enter and exit must be seconds that leave time to read in between');
  return out;
}

/** The composition uses files of the workspace's assets/ (a cut keeps a copy of them). */
export const usesAssets = (tl: Timeline) => tl.scenes.some((s) => s.kind === 'free') || !!tl.video.fonts?.length;

export function validateTimeline(tl: Timeline, routes: Record<string, Steps>): string[] {
  const errors: string[] = [];
  const err = (s: string) => errors.push(s);
  if (tl.schema !== SCHEMA) err(`schema: expected ${SCHEMA}`);
  const { width, height, fps, duration } = tl.video ?? {} as Timeline['video'];
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 240 || height < 240) err('video.width/height: integers of at least 240');
  if (!FPS.includes(fps)) err(`video.fps: one of ${FPS.join(', ')}`);
  if (!num(duration) || duration <= 0) err('video.duration: seconds above 0');
  for (const f of tl.video?.fonts ?? []) {
    if (typeof f.family !== 'string' || !/^[\w -]+$/.test(f.family)) err('video.fonts: family: letters, digits, spaces and dashes');
    if (typeof f.src !== 'string' || !/^assets\/[\w./-]+\.woff2$/.test(f.src) || f.src.includes('..')) err('video.fonts: src: a .woff2 file inside assets/');
    if (typeof f.license !== 'string' || !f.license.trim()) err('video.fonts: license: the font needs one');
    if (f.weight !== undefined && !between(f.weight, 1, 1000)) err('video.fonts: weight must be between 1 and 1000');
  }
  const vp = tl.projection?.viewport;
  if (!Array.isArray(vp) || vp.length !== 2 || !vp.every((n) => Number.isInteger(n) && n > 0)) err('projection.viewport: [width, height]');
  if (!num(tl.projection?.scale) || tl.projection.scale <= 0) err('projection.scale: a number above 0');

  const ids = new Set<string>();
  const all = [...tl.scenes, ...Object.values(tl.tracks).flat()] as { id?: string }[];
  for (const x of all) { if (!x.id) err('an element has no id'); else if (ids.has(x.id)) err(`duplicate id ${x.id}`); else ids.add(x.id); }
  const inRange = (t: unknown) => num(t) && (t as number) >= 0 && (t as number) <= duration;

  let prevEnd = 0;
  const sceneOf = (t: number) => tl.scenes.find((s) => t >= s.start && t < s.end);
  for (const [n, s] of tl.scenes.entries()) {
    if (s.transition) for (const e of transitionErrors(s, tl.scenes[n - 1])) err(`${s.id}: ${e}`);
    if (!inRange(s.start) || !inRange(s.end) || s.end <= s.start || s.start < prevEnd) err(`${s.id}: start/end must be ordered, not overlap and stay within the duration`);
    prevEnd = s.end;
    if (s.kind === 'free') {
      if (!/^[a-z0-9][a-z0-9-]*$/.test(s.id)) err(`${s.id}: a free scene id is its file name (lowercase letters, digits and dashes)`);
      if ('route' in s || 'fromStep' in s) err(`${s.id}: a free scene has no route or fromStep`);
      if ('stage' in s) err(`${s.id}: a free scene has no stage`);
      continue;
    }
    if (s.kind !== 'product') { err(`${s.id}: kind must be product or free`); continue; }
    if (s.stage) for (const e of stageErrors(s, tl)) err(`${s.id}: ${e}`);
    const st = routes[s.route];
    if (!st) { err(`${s.id}: route ${s.route} has no steps.json`); continue; }
    const i = st.steps.findIndex((x) => x.id === s.fromStep);
    if (st.steps[0]?.do !== 'goto') err(`${s.id}: the first step of ${s.route} must be a goto`);
    if (i < 1) err(`${s.id}: fromStep ${s.fromStep} must be a step of ${s.route} after its first goto`);
  }

  for (const c of tl.tracks.camera) {
    if (!inRange(c.t)) err(`${c.id}: t outside the video`);
    if (!num(c.x) || c.x < 0 || c.x > 1) err(`${c.id}: x must be between 0 and 1`);
    if (!num(c.y) || c.y < 0 || c.y > 1) err(`${c.id}: y must be between 0 and 1`);
    if (!num(c.zoom) || c.zoom < 1) err(`${c.id}: zoom must be at least 1`);
    if (!EASES.includes(c.ease)) err(`${c.id}: ease must be one of ${EASES.join(', ')}`);
  }

  const actionIds = new Set<string>();
  let last: { scene: string; index: number } | null = null;
  const sorted = [...tl.tracks.actions].sort((x, y) => x.t - y.t);
  for (const [n, a] of sorted.entries()) {
    actionIds.add(a.id);
    if (!num(a.t) || a.t < 0 || a.t >= duration) { err(`${a.id}: t must be inside the video`); continue; }
    const m = a.step?.match(STEP_REF);
    if (!m) { err(`${a.id}: step must look like routes/<route>/steps.json#<step id>`); continue; }
    const st = routes[m[1]];
    const index = st?.steps.findIndex((x) => x.id === m[2]) ?? -1;
    const step: Step | undefined = st?.steps[index];
    if (!step) { err(`${a.id}: ${a.step} is missing`); continue; }
    if (!step.do) { err(`${a.id}: ${m[2]} is not a do step`); continue; }
    const scene = sceneOf(a.t);
    if (!scene || scene.route !== m[1]) { err(`${a.id}: no scene of ${m[1]} at ${a.t} s`); continue; }
    if (index < st.steps.findIndex((x) => x.id === scene.fromStep)) err(`${a.id}: ${m[2]} comes before the scene starts (fromStep ${scene.fromStep})`);
    if (last && last.scene === scene.id && index <= last.index) err(`${a.id}: actions must follow the step order of the route`);
    last = { scene: scene.id, index };
    if (a.type === undefined) continue;
    const limit = Math.min(scene.end, sorted[n + 1]?.t ?? Infinity);
    if (step.do !== 'fill' || !step.value) err(`${a.id}: type is only for fill steps with a text`);
    else if (!num(a.type) || a.type <= 0 || a.t + a.type >= limit) err(`${a.id}: type must be above 0 and end before the next action and the end of the scene`);
  }

  for (const c of tl.tracks.cursor) {
    if (!inRange(c.t)) err(`${c.id}: t outside the video`);
    if (!c.target && !c.click) err(`${c.id}: needs a target or click`);
    if (c.action && !actionIds.has(c.action)) err(`${c.id}: action ${c.action} does not exist`);
    if (c.target && sceneOf(c.t)?.kind === 'free') err(`${c.id}: the cursor points at the product, not inside the free scene ${sceneOf(c.t)!.id}`);
  }
  for (const c of tl.tracks.captions) {
    if (!inRange(c.start) || !inRange(c.end) || c.end <= c.start) err(`${c.id}: start/end must be ordered and inside the video`);
    if (!/^[\w-]+$/.test(c.id ?? '')) err(`caption ${c.id}: id: letters, digits, dashes and underscores`);
    if (c.style !== undefined && !/^[\w -]*$/.test(c.style)) err(`${c.id}: style: letters, digits, spaces, dashes and underscores`);
    if (typeof c.text !== 'string' || !c.text.trim()) err(`${c.id}: text is empty`);
    if (c.proof !== undefined && !actionIds.has(c.proof)) err(`${c.id}: proof: action ${c.proof} does not exist`);
    for (const e of titleErrors(c)) err(`${c.id}: ${e}`);
  }
  errors.push(...validateLayers(tl.tracks.layers ?? [], tl.scenes));
  return errors;
}
