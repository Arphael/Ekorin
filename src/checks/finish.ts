// The finish of a film: calm movement, no dead moments, and clean changes from one piece to the next. All
// warnings. finishTiming needs the timeline alone; seenChecks reads what the page showed at lookTimes.
import type { Timeline } from '../compose/timeline.ts';
import { EASE } from '../compose/runtime/motion.js';
import { keysOf, ownTime, pose, restOf } from '../compose/runtime/layers.js';
import type { Box, CheckResult } from './checks.ts';

type Found = { t: number; reason: string; checks: CheckResult[] };
type Pose = { x: number; y: number; scale: number; opacity: number; blur?: number; reveal?: number; scroll?: number };

const CALM = 0.25;     // long sides of the frame per second
const MAX_STILL = 0.8; // seconds
const MAX_SILENT = 3;  // seconds with pieces and no title
const DRIFT = 0.5;     // stage pixels per second below which nothing seems to move
const FAST = 0.02;     // long sides per second above which a movement is a transition, not a drift
const STEP = 0.1;      // seconds between two looks
const SEEN = 0.5, FAINT = 0.1;
const BREATH = 5;      // looks with an empty stage that already are a gap

const round = (n: number) => Math.round(n * 1000) / 1000;
const warning = (t: number, check: string, target: string, measured: string, threshold: string): Found =>
  ({ t: round(t), reason: `${check} of ${target}`, checks: [{ check, target, measured, threshold, result: 'warn' }] });

const stagesOf = (tl: Timeline) => tl.scenes.filter((s) => s.kind === 'product' && s.stage);

/** Where each layer of a scene is at t: null when it is not drawn. */
function places(tl: Timeline, scene: string) {
  const staged = tl.scenes.some((s) => s.id === scene && s.kind === 'product' && s.stage);
  const layers = tl.tracks.layers ?? [], rest = restOf(staged, tl.video.width, tl.video.height);
  return layers.filter((l) => l.scene === scene).map((l) => {
    const [from, to] = ownTime(layers, l), source = layers.find((x) => x.id === l.morph?.from);
    const at = (t: number): (Pose & { morph: boolean }) | null => {
      const p = pose(keysOf(l), t, rest) as Pose;
      if (l.morph && source && t > l.morph.start && t < l.morph.end) {
        const a = pose(keysOf(source), t, rest) as Pose;
        const q = EASE[(l.morph.ease ?? 'cinematic') as keyof typeof EASE]((t - l.morph.start) / (l.morph.end - l.morph.start));
        return { ...p, x: a.x + (p.x - a.x) * q, y: a.y + (p.y - a.y) * q, opacity: a.opacity + (p.opacity - a.opacity) * q, morph: true };
      }
      return t < from || t > to || p.opacity < FAINT ? null : { ...p, morph: false };
    };
    return { id: l.id, at };
  });
}

/** Pixels per second of a layer in each frame it is drawn, and the most that `calm` lets pass (Studio's speed graph). */
export function speeds(tl: Timeline, id: string): { limit: number; points: { t: number; speed: number }[] } {
  const l = tl.tracks.layers!.find((x) => x.id === id)!, s = tl.scenes.find((x) => x.id === l.scene)!, { fps } = tl.video;
  const { at } = places(tl, l.scene).find((x) => x.id === id)!, points: { t: number; speed: number }[] = [];
  let was: Pose | null = null;
  for (let f = Math.ceil(s.start * fps); f < s.end * fps; f++) {
    const now = at(f / fps);
    if (now) points.push({ t: round(f / fps), speed: was ? Math.hypot(now.x - was.x, now.y - was.y) * fps : 0 });
    was = now;
  }
  return { limit: CALM * Math.max(tl.video.width, tl.video.height), points };
}

export function finishTiming(tl: Timeline): Found[] {
  const out: Found[] = [], { width, height, fps } = tl.video, long = Math.max(width, height);
  const titles = tl.tracks.captions.filter((c) => c.style === 'title');
  for (const s of stagesOf(tl)) {
    const layers = places(tl, s.id), first = Math.ceil(s.start * fps), last = Math.floor(s.end * fps);
    const worst = new Map<string, { t: number; speed: number }>();
    const close = (id: string) => {
      const w = worst.get(id);
      if (w) out.push(warning(w.t, 'calm', `layer ${id}`, `${Math.round(w.speed * long)} px/s`, `at most ${Math.round(CALM * long)} px/s`));
      worst.delete(id);
    };
    let still = s.start, silent = s.start, was = layers.map((l) => l.at(first / fps));
    const stopped = (t: number) => { if (t - still > MAX_STILL + 1e-6) out.push(warning(still, 'stillness', `scene ${s.id}`, `nothing moves for ${(t - still).toFixed(1)} s`, `at most ${MAX_STILL} s`)); };
    const quiet = (t: number) => { if (t - silent > MAX_SILENT + 1e-6) out.push(warning(silent, 'message', `scene ${s.id}`, `${(t - silent).toFixed(1)} s with pieces and no title`, `at most ${MAX_SILENT} s`)); };
    for (let f = first + 1; f < last; f++) {
      const t = f / fps, now = layers.map((l) => l.at(t));
      let moves = false;
      layers.forEach((l, i) => {
        const a = was[i], b = now[i];
        if (!a !== !b) moves = true;
        const speed = a && b ? (Math.hypot(b.x - a.x, b.y - a.y) * fps) / long : 0;
        if (speed > CALM) { if (speed > (worst.get(l.id)?.speed ?? 0)) worst.set(l.id, { t, speed }); } else close(l.id);
        if (!a || !b) return;
        if (speed * long > DRIFT || b.morph || Math.abs(b.scale - a.scale) * fps > 1e-3 || Math.abs(b.opacity - a.opacity) > 1e-3
          || a.blur !== b.blur || a.reveal !== b.reveal || a.scroll !== b.scroll) moves = true;
      });
      const shown = titles.filter((c) => t >= c.start && t < c.end);
      if (shown.some((c) => (c.drift && t < c.end) || t < c.start + (c.enter ?? 0) || t > c.end - (c.exit ?? 0))) moves = true;
      if (moves || (!shown.length && !now.some(Boolean))) { stopped(t); still = t; }
      if (shown.length || !now.some(Boolean)) { quiet(t); silent = t; }
      was = now;
    }
    for (const id of [...worst.keys()]) close(id);
    stopped(s.end); quiet(s.end);
  }
  // The brand closes the film: the largest title on screen at the end is not smaller than those before.
  const end = tl.video.duration - 1 / fps, size = (l: typeof titles) => Math.max(0, ...l.map((c) => c.size ?? 0));
  const closing = size(titles.filter((c) => c.start <= end && c.end > end)), largest = size(titles);
  if (titles.length && closing < largest) out.push(warning(end, 'brand', 'film', closing ? `its last title is ${closing} of the short side` : 'no title at the end', `at least ${largest}, like its largest title`));
  return out.sort((a, b) => a.t - b.t);
}

/** The moments worth looking at: while a piece of a stage scene enters, leaves, changes or travels. */
export function lookTimes(tl: Timeline): number[] {
  const out = new Set<number>(), long = Math.max(tl.video.width, tl.video.height), d = 1 / tl.video.fps;
  for (const s of stagesOf(tl)) {
    const layers = places(tl, s.id), from = s.start + (s.transition?.duration ?? 0);
    for (let t = Math.ceil(from / STEP) * STEP; t < s.end - d; t += STEP) {
      if (layers.some((l) => {
        const a = l.at(t), b = l.at(t + d);
        if (!a || !b) return !!a !== !!b;
        return b.morph || a.blur !== b.blur || a.reveal !== b.reveal || a.scroll !== b.scroll || Math.abs(a.opacity - b.opacity) > 1e-3 || Math.hypot(b.x - a.x, b.y - a.y) / d / long > FAST;
      })) out.add(round(Math.round(t * tl.video.fps) / tl.video.fps));
    }
  }
  return [...out];
}

/** A piece as drawn. In a morph, side 0 is what it was and side 1 what it becomes. shown: share of the text inside its piece. */
export interface Seen {
  id: string; morph: boolean; opacity: number; blur: number; scroll: number; box: Box;
  texts: { text: string; opacity: number; shown: number; lines: Box[]; side: number }[];
}
export interface Look { t: number; scene: string | null; pieces: Seen[]; titles: { id: string; opacity: number }[] }

const overlap = (a: Box, b: Box) => Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)) * Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));
const area = (l: Box[]) => l.reduce((n, b) => n + b.w * b.h, 0);
const covered = (lines: Box[], b: Box) => lines.reduce((n, l) => n + overlap(l, b), 0) / Math.max(1, area(lines));
const MAX_BLUR = 4; // stage pixels: a text cannot be read above it

/** intended: the note of the layers that declare `overlap`: what they cover or repeat is reported, not warned about. */
export function seenChecks(looks: Look[], intended: Record<string, string> = {}): Found[] {
  const out: Found[] = [], open = new Map<string, { from: number; last: number; n: number; found: Found }>();
  const finish = (key: string) => {
    const o = open.get(key)!;
    open.delete(key);
    if (key.startsWith('brief:') && o.n < (key.startsWith('brief:none:') ? BREATH : 2)) return; // shorter than two looks: not seen; an empty stage, a breath between two shots
    if (o.last > o.from) o.found.checks[0].measured += `, until ${o.last.toFixed(1)} s`;
    out.push(o.found);
  };
  looks.forEach((l, i) => {
    // A stretch ends with its transition.
    if (i && l.t - looks[i - 1].t > STEP * 1.5) for (const key of [...open.keys()]) finish(key);
    if (l.scene === null) return;
    const now = new Set<string>(), before = looks[i - 1], after = looks[i + 1];
    const note = (key: string, check: string, target: string, measured: string, threshold: string) => {
      now.add(key);
      const o = open.get(key);
      if (o) { o.last = l.t; o.n++; } else open.set(key, { from: l.t, last: l.t, n: 1, found: warning(l.t, check, target, measured, threshold) });
    };
    const between = (key: string, p: string, q: string, measured: string, threshold: string) => {
      const why = intended[p] ?? intended[q];
      note(key, 'transition', `layer ${p}, layer ${q}`, measured, why ? `intended: ${why}` : threshold);
      if (why) open.get(key)!.found.checks[0].result = 'intended';
    };
    const readable = (p: Seen, t: Seen['texts'][number]) => p.blur <= MAX_BLUR && t.opacity >= SEEN;
    l.pieces.forEach((p, n) => {
      const above = l.pieces.slice(n + 1);
      const scrolls = [before, after].some((x) => { const q = x?.pieces.find((y) => y.id === p.id); return !!q && q.scroll !== p.scroll; });
      for (const t of p.texts) {
        if (!readable(p, t)) continue;
        const name = `layer ${p.id} "${t.text}"`, whole = 'texts whole or not there';
        if (!p.morph && !scrolls && t.shown > 0.05 && t.shown < 0.95) note(`cut:${name}`, 'text-cut', name, 'cut by the edge of its piece', whole);
        const by = above.find((q) => { const c = covered(t.lines, q.box); return q.opacity >= SEEN && c > 0.05 && c < 0.95; });
        if (by && !scrolls) note(`cut:${name}`, 'text-cut', name, `cut by layer ${by.id}`, whole);
      }
      for (const q of above) {
        const faded = (x: Seen) => x.opacity > FAINT && x.opacity < 0.9;
        if (faded(p) && faded(q) && overlap(p.box, q.box) > 0.1 * Math.min(area([p.box]), area([q.box])))
          between(`cross:${p.id}:${q.id}`, p.id, q.id, 'cross while both are half faded', 'one leaves before the other comes in');
      }
      if (p.morph && p.opacity >= SEEN) {
        const side = (k: number) => p.texts.filter((t) => t.side === k), top = (k: number) => Math.max(0, ...side(k).map((t) => t.opacity));
        // A line more or less is a card that grows or shrinks: only words that replace others are read over them.
        const differ = [0, 1].every((k) => side(k).some((t) => t.opacity >= 0.25 && t.shown > 0.05 && !side(1 - k).some((u) => u.text === t.text)));
        if (Math.min(top(0), top(1)) >= 0.25 && differ) note(`brief:two:${p.id}`, 'transition', `layer ${p.id}`, 'two texts at once', 'one text at a time');
        if (p.texts.length && Math.max(top(0), top(1)) < 0.25) note(`brief:empty:${p.id}`, 'transition', `layer ${p.id}`, 'empty while it changes', 'one text at a time');
      }
    });
    // The same piece twice: the first words of the one with fewer texts are also in the other, and neither covers the other whole.
    const words = l.pieces.map((p, n) => p.texts.filter((t) => t.opacity >= 0.3 && p.blur <= MAX_BLUR && t.shown > 0.5 && t.text.length > 3
      && !l.pieces.slice(n + 1).some((q) => q.opacity >= 0.9 && covered(t.lines, q.box) >= 0.95)).map((t) => t.text));
    for (const [n, a] of words.entries()) {
      for (const [m, b] of words.entries()) {
        const [few, many] = a.length <= b.length ? [a, b] : [b, a], p = l.pieces[n].id, q = l.pieces[m].id;
        if (m > n && few.length && many.includes(few[0])) between(`twice:${p}:${q}`, p, q, `"${few[0]}" is seen twice`, 'once');
      }
    }
    if (!l.titles.some((c) => c.opacity >= SEEN) && !l.pieces.some((p) => p.opacity >= SEEN && p.blur <= MAX_BLUR * 2))
      note(`brief:none:${l.scene}`, 'transition', `scene ${l.scene}`, 'nothing on screen is clear', 'a piece or a title at half its opacity');
    for (const key of [...open.keys()]) if (!now.has(key)) finish(key);
  });
  for (const key of [...open.keys()]) finish(key);
  return out.sort((a, b) => a.t - b.t);
}
