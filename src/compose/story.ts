// Film templates (doc 02 §19). story.json says what the film tells, without coordinates: how it opens, its
// moments (a title, the verified step it rests on and the piece of the app that shows it) and its close.
// composeStory places it in a frame. The sizes of the pieces are measured in the app between two passes.
import type { Step, Steps } from '../cli/steps.ts';
import { LOOKS, TALL, TITLE_STYLES, type Look, type TitleStyle } from '../studio/edit.ts';
import { MIN_PRODUCT, contrastRatio, type Area } from '../checks/checks.ts';
import type { Layer } from './layers.ts';
import type { Caption, Timeline } from './timeline.ts';

/** plays: the last action up to `after` happens in sight, once its piece has settled; its title comes after it. */
export interface Moment { title: string; after: string; /** Or up to three, which come in one after another. */ piece: string | string[]; plays?: boolean }
export interface Story {
  format: 'ekorin.story/1'; route: string; look?: Look;
  /** The one it was last composed with, for ekorin variant. */
  template?: StoryTemplate;
  /** piece: the app as the route finds it, under the title. */
  opening: { title: string; piece?: string }; moments: Moment[]; closing: { title: string; call?: string };
}
/** w, h: frame pixels at scale 1, once cut. text: its smallest text, in the same pixels. The rest is what the piece needs to stand alone, as in a layer. */
export interface PieceSize extends Pick<Layer, 'crop' | 'background' | 'radius' | 'width'> { w: number; h: number; text?: number;
  /** Where the center of its picture is from its own, if it has a large one. */
  picture?: { x: number; y: number };
  /** App pixels: for a small piece whose words break, the width at which they do not. */
  whole?: number;
  /** A later piece of a group in which the app acts in sight: it was there before the action. */
  there?: boolean }
export interface Box { left: number; top: number; right: number; bottom: number }
/** box: where titles go. area: the safe area with its cut-outs, for the pieces.
 * sizes: what was measured of each piece. titles: the width of each title. Without them the pieces are left at that scale, to be measured. */
export interface StoryFrame { width: number; height: number; fps: number; box: Box; area?: Area; sizes?: Record<string, PieceSize>; titles?: Record<string, number> }

export const STORY_TEMPLATES = ['launch', 'spotlight', 'steps'] as const;
export type StoryTemplate = (typeof STORY_TEMPLATES)[number];
/** What the brief decides. duration: seconds asked for; music, voice: a licensed file and how long it is. */
export interface StoryOptions {
  template?: StoryTemplate; pace?: 'slow' | 'medium' | 'fast'; duration?: number; captions?: boolean;
  colors?: string[]; logo?: string; cta?: string; music?: { file: string; seconds: number }; voice?: { file: string; seconds: number };
}

const isText = (v: unknown): v is string => typeof v === 'string' && !!v.trim();
const partsOf = (m: Moment) => [m.piece].flat();
const selectorOf = (piece: string) => (piece.startsWith('testid=') ? `[data-testid="${piece.slice(7)}"]` : piece);

export function validateStory(story: Story, steps: Steps, template: StoryTemplate = 'launch'): string[] {
  const s = story as unknown as Record<string, any>;
  if (!s || typeof s !== 'object' || Array.isArray(s)) return ['story.json must be an object'];
  const errors: string[] = [];
  const known = (at: string, o: unknown, keys: string[]) => { for (const k of Object.keys(o ?? {})) if (!keys.includes(k)) errors.push(`unknown field ${at}${k}`); };
  known('', s, ['format', 'route', 'look', 'template', 'opening', 'moments', 'closing']);
  known('opening.', s.opening, ['title', 'piece']); known('closing.', s.closing, ['title', 'call']);
  if (s.format !== 'ekorin.story/1') errors.push('format must be ekorin.story/1');
  if (s.look !== undefined && !Object.hasOwn(LOOKS, s.look)) errors.push(`look must be ${Object.keys(LOOKS).join(' or ')}`);
  if (s.template !== undefined && !STORY_TEMPLATES.includes(s.template)) errors.push(`template must be ${STORY_TEMPLATES.join(', ')}`);
  if (!isText(s.opening?.title)) errors.push('opening.title is required');
  if (s.opening?.piece !== undefined && !isText(s.opening.piece)) errors.push('opening.piece must be testid=<id> or a CSS selector');
  if (!isText(s.closing?.title)) errors.push('closing.title is required');
  if (s.closing?.call !== undefined && !isText(s.closing.call)) errors.push('closing.call must be a text');
  const moments = Array.isArray(s.moments) ? s.moments : [];
  const [few, many] = template === 'spotlight' ? [1, 2] : [2, 5];
  if (moments.length < few || moments.length > many) errors.push(template === 'spotlight' ? 'spotlight has 1 or 2 moments' : 'a story has 2 to 5 moments');
  let last = -1;
  moments.forEach((m: Partial<Moment> | null, i: number) => {
    const at = `moments[${i}]`;
    known(`${at}.`, m, ['title', 'after', 'piece', 'plays']);
    if (!isText(m?.title)) errors.push(`${at}.title is required`);
    const parts = Array.isArray(m?.piece) ? m.piece : [m?.piece];
    if (!parts.length || parts.length > 3 || !parts.every(isText) || new Set(parts).size < parts.length) errors.push(`${at}.piece is required: testid=<id> or a CSS selector, or a list of up to three different ones`);
    const n = steps.steps.findIndex((x) => x.id === m?.after);
    if (n < 0) errors.push(`${at}.after: ${s.route} has no step "${m?.after}"`);
    else if (n < last) errors.push(`${at}.after: ${m!.after} comes before the step of the moment before it`);
    else {
      if (m?.plays !== undefined && typeof m.plays !== 'boolean') errors.push(`${at}.plays must be true or false`);
      else if (m?.plays) {
        const act = steps.steps.slice(Math.max(1, last + 1), n + 1).filter((x) => x.do).at(-1)?.do;
        if (!act) errors.push(`${at}.plays: no step does anything between the moment before it and "${m.after}"`);
        else if (act === 'goto' || act === 'reload') errors.push(`${at}.plays: ${act} replaces the page, and its piece with it`);
      }
      last = n;
    }
  });
  return errors;
}

const r = (n: number) => Math.round(n * 1000) / 1000;
/** Seconds at a medium pace. */
const TIMES: Record<StoryTemplate, { opening: number; moment: number; closing: number }> = {
  launch: { opening: 4, moment: 5.8, closing: 5.6 }, steps: { opening: 4, moment: 5.8, closing: 5 }, spotlight: { opening: 3.6, moment: 5.6, closing: 4.8 },
};
const PACE = { slow: 1.2, medium: 1, fast: 0.85 };
const SPOTLIGHT = [12, 20]; // seconds
const STRETCH = [0.8, 1.3]; // how far a film goes to last what the brief asks
const CHANGE = 2;    // a piece turns into itself in another state
/** A change of piece, in seconds from the start of its moment: the title first, then the old piece leaves, then the new one comes in. */
const HANDOFF = { title: 0.05, stays: 0.25, gone: 0.65, comes: 0.6, settled: 1.9 };
/** When the app acts in sight, in seconds: how long a text takes to be typed, how soon after an act its title comes, and what the moment lasts more. */
const PLAY = { typing: 0.8, seen: 0.35, longer: 1.6 };
/** A first piece with a picture opens on it, close, and draws back until the whole piece is seen. */
const CLOSE = { zoom: 1.7, comes: 0.2, there: 1.4, settled: 3.4, title: 2.6, longer: 1.5 };
/** Shares of a moment: the ones in between go by faster, and the last one stays. */
const RHYTHM = { between: 0.88, last: 1.1 };
/** Pieces of a group, in seconds: from one to the next, how long one is seen before the app acts on it, and what the moment lasts more when they come after an action. */
const GROUP = { next: 0.3, read: 0.4, longer: 0.7, gap: 0.03 }; // gap: of the short side
/** How far pieces travel, in long sides: they come from below or from the right, and leave up or to the left. */
const TRAVEL = { in: 0.055, out: 0.022 };
/** With a piece in the opening: when it comes in, and what the opening lasts more. */
const OPEN = { comes: 0.7, settled: 2, longer: 1 };
const FOOT = 0.88; // of the height: where a long piece ends in a tall frame
const SCROLL = 0.013; // long sides per second
const EDGE = 0.95; // of the width: where a long piece ends on the right
const FIRST = { comes: 0.35, settled: 1.65 }; // after the opening nothing has to leave
const LINE = 1.05;   // line height of a title
const REACH = 0.1; // of the long side: how far from the middle of its room a piece may sit, so that no change has to run
const PROJECTION = 2; // frame pixels of an app pixel
const GLYPH = 0.54;  // average width of a letter, in ems
const GAP = { wide: 0.09, tall: 0.05 }; // of the short side, between a title and its piece
const CALL = 0.055; // of the short side, between the brand and its call
const UNDER_VOICE = -14; // dB of the music while someone speaks
const LARGEST = 2.6, LARGEST_TALL = 3.2; // a small piece is a detail, not a poster
const NARROWEST = 160; // app pixels a piece can be laid out in

/** The largest rectangles inside a room that stay clear of the cut-outs. */
function rooms(room: Box, cuts: Area['exclude']): Box[] {
  const cut = cuts.find((c) => c.x0 < room.right && c.x1 > room.left && c.y0 < room.bottom && c.y1 > room.top);
  if (!cut) return room.right > room.left && room.bottom > room.top ? [room] : [];
  return [{ ...room, right: cut.x0 }, { ...room, left: cut.x1 }, { ...room, bottom: cut.y0 }, { ...room, top: cut.y1 }].flatMap((r) => (r.right > r.left && r.bottom > r.top ? rooms(r, cuts) : []));
}

type Rgb = [number, number, number];
const rgbOf = (hex: string) => hex.match(/[0-9a-f]{2}/gi)!.slice(0, 3).map((x) => parseInt(x, 16)) as Rgb;
function hslOf([red, green, blue]: Rgb): Rgb {
  const [R, G, B] = [red / 255, green / 255, blue / 255], max = Math.max(R, G, B), d = max - Math.min(R, G, B), l = max - d / 2;
  const h = !d ? 0 : max === R ? ((G - B) / d + 6) % 6 : max === G ? (B - R) / d + 2 : (R - G) / d + 4;
  return [h * 60, d ? d / (1 - Math.abs(2 * l - 1)) : 0, l];
}
const fromHsl = ([h, s, l]: Rgb) => [0, 8, 4].map((n) => {
  const k = (n + h / 30) % 12;
  return Math.round(255 * (l - s * Math.min(l, 1 - l) * Math.max(-1, Math.min(k - 3, 9 - k, 1))));
}) as Rgb;

/** The light of the stage and the color of small titles, from the brand's first color that is not a grey. Texts keep 4.5:1 on the lit background.
 * Paper is lit in white: a color would only stain it. */
function brandLight(colors: string[], light: boolean): { glow: string; accent: string } {
  const found = colors.map((c) => hslOf(rgbOf(c))).find(([, s, l]) => s > 0.15 && l > 0.04 && l < 0.96);
  if (!found) return { glow: LOOKS[light ? 'light' : 'dark'].light, accent: light ? '#0f5c4d' : '#a9bcff' };
  const [h, s] = found, tone = light ? [255, 255, 255] : fromHsl([h, Math.min(1, s * 1.4), 0.66]);
  const base = rgbOf(light ? '#f0ebe1' : '#343841'), title = rgbOf(light ? '#14231f' : '#f4f5f7');
  const lit = (a: number) => base.map((x, i) => x * (1 - a) + tone[i] * a) as Rgb;
  let alpha = light ? 0.85 : 0.24, tint = light ? 0.24 : 0.83;
  while (alpha > 0.04 && contrastRatio(title, lit(alpha)) < 6) alpha -= 0.02;
  while (tint > 0.02 && tint < 0.98 && contrastRatio(fromHsl([h, s, tint]), lit(alpha)) < 4.6) tint += light ? -0.02 : 0.02;
  return { glow: `rgba(${tone.join(',')},${r(alpha)})`, accent: `#${fromHsl([h, s, tint]).map((x) => x.toString(16).padStart(2, '0')).join('')}` };
}

/** Every second of the film times k. */
function stretch(tl: Timeline, k: number): Timeline {
  if (k === 1) return tl;
  const by = <T extends object>(o: T, ...keys: (keyof T)[]): T => ({ ...o, ...Object.fromEntries(keys.filter((x) => typeof o[x] === 'number').map((x) => [x, r((o[x] as number) * k)])) });
  return { ...tl, video: by(tl.video, 'duration'),
    scenes: tl.scenes.map((s) => ({ ...by(s, 'start', 'end'), ...(s.stage?.light && { stage: { ...s.stage, light: { ...s.stage.light, keyframes: s.stage.light.keyframes.map((f) => by(f, 't')) } } }) })),
    tracks: { ...tl.tracks, actions: tl.tracks.actions.map((a) => by(a, 't', 'type')), captions: tl.tracks.captions.map((c) => by(c, 'start', 'end', 'enter', 'exit')),
      layers: tl.tracks.layers!.map((l) => ({ ...by(l, 'hold'), ...(l.morph && { morph: by(l.morph, 'start', 'end') }), keyframes: l.keyframes.map((f) => by(f, 't')) })) } };
}

/**
 * launch: an opening, moments in which each piece gives way to the next one, and the brand.
 * steps: the same, with its moments numbered. spotlight: one thing, or two, in 12 to 20 seconds.
 * narrower: app pixels in which to lay out a piece whose texts are too small at the size it fits, to measure it again.
 */
export function composeStory(story: Story, steps: Steps, frame: StoryFrame, options: StoryOptions = {}): { timeline: Timeline; warnings: string[]; narrower: Record<string, number> } {
  const { width, height } = frame, short = Math.min(width, height), wide = width / height > 1.2, tall = height > width;
  const box = { left: frame.box.left + 4, top: frame.box.top + 4, right: frame.box.right - 4, bottom: frame.box.bottom - 4 }; // a glyph may pass its line by a pixel
  const look = LOOKS[story.look ?? 'dark'], light = story.look === 'light', color = light ? '#14231f' : '#f4f5f7', { glow, accent } = brandLight(options.colors ?? [], light), scene = 'film';
  const warnings: string[] = [], narrower: Record<string, number> = {}, n = story.moments.length, template = options.template ?? 'launch', times = TIMES[template];
  const picture = story.moments[0].plays || partsOf(story.moments[0]).length > 1 ? undefined : frame.sizes?.['moment-1']?.picture;
  const lasts = (m: Moment, i: number) => times.moment * (n < 3 || !i ? 1 : i === n - 1 ? RHYTHM.last : RHYTHM.between) + (m.plays ? PLAY.longer + (partsOf(m).length > 1 ? GROUP.longer : 0) : 0) + (picture && !i ? CLOSE.longer : 0);
  const opening = times.opening + (story.opening.piece ? OPEN.longer : 0), start = (i: number) => r(opening + story.moments.slice(0, i).reduce((t, m, j) => t + lasts(m, j), 0)), closing = start(n), duration = r(closing + times.closing);
  const spoken = options.captions !== false, numbered = spoken && template === 'steps', call = story.closing.call ?? options.cta;
  // ---------- how long it lasts ----------
  const wished = options.duration ? options.duration / duration : PACE[options.pace ?? 'medium'];
  const [shortest, longest] = options.duration ? STRETCH : template === 'spotlight' ? SPOTLIGHT.map((x) => x / duration) : [0, Infinity];
  const pace = Math.min(longest, Math.max(shortest, wished)), near = REACH * Math.min(1, pace) * Math.max(width, height);
  if (options.duration && pace !== wished) warnings.push(`video.duration_s asks for ${options.duration} s, and this story takes ${r(duration * pace)} s at best: change its moments`);
  if (!spoken) warnings.push('style.captions is false: the pieces have no titles, and ekorin check will say that nothing explains them');

  // ---------- where things go ----------
  const sizeOf = (style: TitleStyle, text: string, room: number) => {
    const longest = Math.max(...text.split('\n').map((l) => l.length));
    return r(Math.min(tall ? TALL[style] : TITLE_STYLES[style].size, room / (longest * GLYPH * short)));
  };
  const gap = (wide ? GAP.wide : GAP.tall) * short, middle = box.left + (box.right - box.left) * 0.42;
  const digits = tall ? TALL.call : TITLE_STYLES.call.size, above = numbered ? digits * short * 1.6 : 0;
  const rows = (text: string, size: number) => text.split('\n').length * size * short * LINE;
  const titles = story.moments.map((m) => { const size = sizeOf('moment', m.title, (wide ? middle : box.right) - box.left); return { size, h: spoken ? rows(m.title, size) + above : 0 }; });
  // Every piece lives beside or under the titles, in the free rectangle where it is largest.
  const edge = frame.area ?? { ...box, exclude: [] }, side = { left: edge.left, top: edge.top, right: edge.right, bottom: edge.bottom };
  const besideTitle = (h: number, w: number) => rooms(!spoken ? side : wide ? { ...side, left: Math.min(middle, box.left + w) + gap } : { ...side, left: box.left, top: box.top + h + gap }, edge.exclude);
  const free = besideTitle(Math.max(...titles.map((t) => t.h)), Math.max(...story.moments.map((_, i) => frame.titles?.[`moment-${i + 1}-title`] ?? Infinity)));
  const areaOf = (b: Box) => (b.right - b.left) * (b.bottom - b.top);
  const breath = 1.045, travel = 14, largest = tall ? LARGEST_TALL : LARGEST; // what a drift adds
  const placeOf = (id: string, free: Box[]): { room: Box; scale: number; long?: number; grown?: number } => {
    const s = frame.sizes?.[id];
    if (!s) return { room: free[0], scale: 1 };
    if (s.whole && !s.width) narrower[id] = s.whole;
    const fits = free.map((room) => ({ room, k: Math.min(largest, Math.min((room.right - room.left) / s.w, (room.bottom - room.top - travel) / s.h) / breath) }));
    const { room, k } = fits.sort((a, b) => b.k - a.k || areaOf(b.room) - areaOf(a.room))[0];
    const least = Math.ceil(MIN_PRODUCT * short * 10) / 10;
    // It can just be read: it goes less close.
    if (s.text && s.text * k < least && s.text * k * breath >= least * 1.006) return { room, scale: r(least * 1.001 / s.text), grown: Math.min(breath, k * breath * s.text / least / 1.001) };
    if (s.text && s.text * k < least) {
      // Too long to be read whole: in a tall frame it takes the width, goes down to the foot and scrolls.
      const across = width * EDGE - box.left, top = free[0].top, enough = least / s.text;
      if (tall && s.h * enough > (height * FOOT - top) * 1.1) {
        const app = Math.floor(across / enough / PROJECTION + (s.crop?.left ?? 0) + (s.crop?.right ?? 0));
        if (!s.width && s.w * enough > across && app >= NARROWEST) narrower[id] = app;
        else if (s.w * enough > across + 1) warnings.push(`${id}: its smallest text is ${(s.text * across / s.w).toFixed(1)} px and needs ${least}: choose a smaller piece`);
        const scale = r(across / s.w), shown = Math.min(s.h * scale, height * FOOT - top);
        return { room: { left: box.left, right: box.left + across, top, bottom: top + shown }, scale, long: Math.floor((s.h - shown / scale) / PROJECTION) };
      }
      const need = least / s.text * breath, tallest = (b: Box) => Math.min(1, (b.bottom - b.top - travel) / (s.h * need));
      const best = [...free].sort((a, b) => tallest(b) - tallest(a) || areaOf(b) - areaOf(a))[0];
      const app = Math.floor((best.right - best.left) / need / PROJECTION + (s.crop?.left ?? 0) + (s.crop?.right ?? 0));
      if (!s.width && app >= NARROWEST && app * PROJECTION < s.w) narrower[id] = app;
      else warnings.push(`${id}: its smallest text is ${(s.text * k).toFixed(1)} px and needs ${least}: choose a smaller piece`);
    }
    return { room, scale: r(k) };
  };
  /** Several pieces at the same scale: in a column whose steps go to the right, or in a row, as they come out larger. */
  const groupOf = (ids: string[]): { scale: number; at: { x: number; y: number }[] } => {
    const s = ids.map((id) => frame.sizes?.[id] ?? { w: 0, h: 0 }), space = GROUP.gap * short, gaps = space * (ids.length - 1);
    const sum = (k: 'w' | 'h') => s.reduce((n, x) => n + x[k], 0), most = (k: 'w' | 'h') => Math.max(1, ...s.map((x) => x[k]));
    const whole = Math.max(0, ...s.map((x) => (x as PieceSize).whole ?? 0));
    if (whole) ids.forEach((id, j) => { if (!(s[j] as PieceSize).width) narrower[id] = whole; });
    // A tall frame is filled by a column, as long as it can be read.
    const least = Math.ceil(MIN_PRODUCT * short * 10) / 10, texts = s.map((x) => (x as PieceSize).text).filter(Boolean) as number[], worth = (x: { k: number; row: boolean }) => x.k * (tall && !x.row && Math.min(...texts) * x.k >= least ? 2 : 1);
    const { room, k, row } = free.flatMap((room) => [false, true].map((row) => ({ room, row,
      k: Math.min(largest, (room.right - room.left - (row ? gaps : 0)) / (row ? sum('w') || 1 : most('w')), (room.bottom - room.top - travel - (row ? 0 : gaps)) / (row ? most('h') : sum('h') || 1)) / breath }))).sort((a, b) => worth(b) - worth(a))[0];
    const scale = frame.sizes ? r(k) : 1, across = room.right - room.left;
    // Too small to be read: side by side, the widest ones give way until all of them fit. In a tall frame they stay in a column.
    const need = least * 1.003 / Math.min(...texts) * breath, given: number[] = [];
    const tallest = (b: Box) => Math.min(1, (b.bottom - b.top - travel) / (most('h') * need)), best = [...free].sort((a, b) => tallest(b) - tallest(a) || b.right - b.left - (a.right - a.left))[0];
    let left = (best.right - best.left - gaps) / need;
    s.map((x, j) => ({ w: x.w, j })).sort((a, b) => a.w - b.w).forEach(({ w, j }, k) => { given[j] = Math.min(w, left / (s.length - k)); left -= given[j]; });
    if (tall) s.forEach((x, j) => { given[j] = Math.min(x.w, across / need); });
    const gives = s.map((x, j) => given[j] < x.w), app = (j: number) => Math.floor(given[j] / PROJECTION + ((s[j] as PieceSize).crop?.left ?? 0) + ((s[j] as PieceSize).crop?.right ?? 0));
    if (Math.min(...texts) * scale < least && !whole && gives.includes(true) && s.every((x, j) => !(x as PieceSize).width && (!gives[j] || app(j) >= NARROWEST))) ids.forEach((id, j) => { if (gives[j]) narrower[id] = app(j); });
    else ids.forEach((id, j) => { const { text } = s[j] as PieceSize; if (text && text * scale < least) warnings.push(`${id}: its smallest text is ${(text * scale).toFixed(1)} px and needs ${least}: choose fewer or smaller pieces`); });
    const step = row ? 0 : Math.max(0, across - most('w') * scale * breath) / Math.max(1, ids.length - 1), high = (row ? most('h') : sum('h')) * scale + (row ? 0 : gaps);
    let x = room.left + most('w') * scale * (breath - 1) / 2, y = wide ? (room.top + room.bottom - high + travel) / 2 : room.top + travel + most('h') * scale * (breath - 1) / 2;
    return { scale, at: s.map((p, j) => {
      const at = { x: x + p.w * scale / 2 + step * j, y: y + (row && wide ? high : p.h * scale) / 2 };
      if (row) x += p.w * scale + space; else y += p.h * scale + space;
      return at;
    }) };
  };

  // ---------- the app, step by step ----------
  const list = steps.steps, reach = story.moments.map((m) => list.findIndex((s) => s.id === m.after));
  const actions: Timeline['tracks']['actions'] = [];
  const acted: (number | undefined)[] = []; // when the app has acted in sight
  const said: number[] = []; // when each title comes, in seconds of its moment
  const act = (s: Step, t: number, o = {}) => actions.push({ id: `act-${String(actions.length + 1).padStart(2, '0')}`, t: r(t), step: `routes/${story.route}/steps.json#${s.id}`, ...o });
  const same = (i: number) => i > 0 && partsOf(story.moments[i - 1]).includes(partsOf(story.moments[i])[0]);
  const settled = (i: number) => (same(i) ? CHANGE : i ? HANDOFF.settled : picture ? CLOSE.settled : FIRST.settled);
  const proofs = story.moments.map((m, i) => {
    const due = list.slice(Math.max(1, i ? reach[i - 1] + 1 : 1), reach[i] + 1).filter((s: Step) => s.do), last = m.plays ? due.pop() : undefined;
    // While the piece before holds its state, just before the change.
    const from = start(i) - 1.8, every = Math.min(0.3, 1.5 / Math.max(1, due.length));
    due.forEach((s, j) => act(s, from + j * every));
    const typing = last?.do === 'fill' && last.value ? PLAY.typing : 0;
    // What the app already had is seen before the app acts on it.
    const had = partsOf(m).map((_, j) => j).filter((j) => j && frame.sizes?.[`moment-${i + 1}-${j + 1}`]?.there), ready = had.length ? Math.max(settled(i), (i ? HANDOFF : FIRST).settled + Math.max(...had) * GROUP.next + GROUP.read) : settled(i);
    if (last) act(last, start(i) + ready, typing ? { type: typing } : {});
    acted.push(last && start(i) + ready + (typing || 0.1));
    said.push(last ? ready + (typing ? typing + 0.05 : PLAY.seen) : picture && !i ? CLOSE.title : HANDOFF.title);
    return actions.at(-1)?.id;
  });

  // ---------- titles and pieces ----------
  const title = (id: string, style: TitleStyle, text: string, from: number, to: number, o: Partial<Caption>): Caption =>
    ({ id, start: r(from), end: r(to), text, color, ...TITLE_STYLES[style], style: 'title', align: 'center', x: 0.5, ...o });
  const captions: Caption[] = [];
  const centered = (id: string, style: TitleStyle, text: string, from: number, to: number, middleY: number, o: Partial<Caption> = {}) => {
    const size = Math.min(sizeOf(style, text, box.right - box.left), sizeOf('brand', story.closing.title, box.right - box.left)); // the brand is never the smaller one
    captions.push(title(id, style, text, from, to, { size, y: r((middleY - rows(text, size) / 2) / height), ...o }));
    return size;
  };
  const center = (box.top + box.bottom) / 2;
  const layers: Layer[] = [], placed = { scene, mode: 'live' as const, shadow: look.shadow }, long = Math.max(width, height);
  const [dx, dy] = wide ? [long, 0] : [0, long];
  if (!story.opening.piece) centered('opening', 'opening', story.opening.title, 0.2, opening, center, { exit: 0.7 });
  else {
    const id = 'opening-piece', size = sizeOf('opening', story.opening.title, (wide ? middle : box.right) - box.left), h = rows(story.opening.title, size);
    captions.push(title('opening', 'opening', story.opening.title, 0.2, opening, { size: Math.min(size, sizeOf('brand', story.closing.title, box.right - box.left)), align: 'left', x: r(box.left / width), y: r((wide ? center - h / 2 : box.top) / height), exit: 0.7 }));
    layers.push(pieceOf(id, story.opening.piece, placeOf(id, besideTitle(h, Infinity)), { comes: OPEN.comes, settled: OPEN.settled, leaves: opening - 0.65, gone: opening - 0.1, hold: opening - 2 }));
  }
  /** A piece that comes in, goes closer (or scrolls, if it is long) and leaves. at: its center, when a group has decided it. */
  function pieceOf(id: string, piece: string, spot: { room: Box; scale: number; long?: number; grown?: number; at?: { x: number; y: number } }, when: { comes: number; settled: number; leaves: number; gone?: number; hold?: number; from?: string; close?: { x: number; y: number }; start?: number; under?: number }): Layer {
    const { w, h: tallness, text: _text, picture: _picture, whole: _whole, there: _there, ...own } = frame.sizes?.[id] ?? { w: 0, h: 0 }, { room, scale, long: rest } = spot, measured = !!frame.sizes, h = tallness * scale, mid = (room.left + room.right) / 2, cy = (room.top + room.bottom) / 2;
    const grown = measured && rest === undefined ? spot.grown ?? breath : 1, up = measured && rest === undefined ? travel : 0;
    // Close to its title (left edges together, under it in a tall frame), but within REACH.
    const x = spot.at?.x ?? (measured && spoken && rest === undefined ? Math.max(room.left + w * scale * breath / 2, mid - near) : mid);
    const y = spot.at?.y ?? (!measured || rest !== undefined ? cy : wide || !spoken ? cy + travel / 2 : Math.max(room.top + travel + h * breath / 2, cy - near));
    // A long piece never stops: what it shows at its foot goes by. As the last one, it goes down and stays under the brand.
    const stays = rest && when.under !== undefined, until = stays ? duration : when.gone ?? when.leaves, speed = rest ? Math.min(SCROLL * long / scale / PROJECTION, rest / (until - when.comes)) : 0;
    const by = (t: number) => (rest ? { scroll: r(speed * (t - when.comes)) } : {}), down = stays ? Math.max(0, when.under! - room.top) : 0;
    const there = { x: r(x), y: r(y), scale }, end = { x: r(x), y: r(y - up), scale: r(scale * grown), ...by(when.leaves) }, { close } = when;
    return { id, ...placed, source: selectorOf(piece), ...own, ...(rest && { crop: { ...own.crop, bottom: (own.crop?.bottom ?? 0) + rest } }), order: layers.length,
      ...(when.hold !== undefined && { hold: r(when.hold) }),
      ...(when.from && { morph: { from: when.from, start: r(when.start!), end: r(when.settled), ease: 'cinematic' as const } }),
      keyframes: [
        ...(close ? ((near) => [
          { t: r(when.comes), ...near(CLOSE.zoom), opacity: 0, blur: 6 },
          { t: r(when.start! + CLOSE.there), ...near(CLOSE.zoom * 0.97), opacity: 1, blur: 0, ease: 'outQuint' as const },
        ])((zoom: number) => ({ x: r(width / 2 - close.x * scale * zoom), y: r(height / 2 - close.y * scale * zoom), scale: r(scale * zoom) }))
          : when.from ? [] : [{ t: r(when.comes), x: r(x + dx * TRAVEL.in), y: r(y + dy * TRAVEL.in), scale: r(scale * 0.94), opacity: 0, blur: 6 }]),
        { t: r(when.settled), ...there, ...by(when.settled), opacity: 1, ...(close ? { blur: 0, ease: 'smooth' as const } : !when.from && { blur: 0, ease: 'outQuint' as const }) },
        { ...end, t: r(when.leaves), opacity: 1, ease: 'linear' as const },
        ...(stays ? [{ ...end, ...by(closing + 1.3), t: r(closing + 1.3), y: r(y + down), opacity: 1, ease: 'smooth' as const }, { ...end, ...by(duration), t: duration, y: r(y + down - travel), opacity: 1, ease: 'linear' as const }]
          : when.gone === undefined ? [] : [{ ...end, ...by(when.gone), t: r(when.gone), x: r(x - dx * TRAVEL.out), y: r(y - up - dy * TRAVEL.out), opacity: 0, ease: 'inOutCubic' as const }]),
      ] };
  }
  const firsts: Layer[] = [];
  const lockup = rows(story.closing.title, sizeOf('brand', story.closing.title, box.right - box.left)), under = center + lockup / 2 + (call ? (CALL + digits * LINE - 0.05) * short : 0) + gap * 1.6 + (options.logo ? 0.08 * short : 0);
  story.moments.forEach((m, i) => {
    const id = `moment-${i + 1}`, from = start(i), last = i === n - 1, leave = last ? closing - 0.2 : start(i + 1), parts = partsOf(m), idOf = (k: number, j: number) => `moment-${k + 1}${j ? `-${j + 1}` : ''}`;
    const top = wide ? center - titles[i].h / 2 : box.top, place = { align: 'left' as const, x: r(box.left / width) };
    if (numbered) captions.push(title(`${id}-number`, 'call', `${i + 1} / ${n}`, from + said[i], leave, { ...place, size: digits, y: r(top / height), color: accent, weight: 500, enter: 1.3, exit: 0.7 }));
    if (spoken) captions.push(title(`${id}-title`, 'moment', m.title, from + said[i], leave, {
      size: titles[i].size, ...place, y: r((top + above) / height),
      ...(proofs[i] && { proof: proofs[i] }), important: true, evidence: `routes/${story.route}/evidence/verify.json` }));
    const into = i ? HANDOFF : FIRST, group = parts.length > 1 ? groupOf(parts.map((_, j) => idOf(i, j))) : undefined;
    parts.forEach((piece, j) => {
      const before = i ? partsOf(story.moments[i - 1]).indexOf(piece) : -1, stays = !last && partsOf(story.moments[i + 1]).includes(piece);
      const late = j && acted[i] !== undefined && !frame.sizes?.[idOf(i, j)]?.there ? acted[i]! - from - into.comes + 0.05 : j * GROUP.next, close = !i && picture;
      const l = pieceOf(idOf(i, j), piece, group ? { room: free[0], scale: group.scale, at: group.at[j] } : placeOf(id, free), {
        start: from, comes: from + (close ? CLOSE.comes : into.comes + late), settled: from + (before >= 0 ? CHANGE : close ? CLOSE.settled : into.settled + late),
        ...(before >= 0 && { from: idOf(i - 1, before) }), ...(close && { close }), ...(!last && { hold: start(i + 1) - 2 }),
        ...(last && !group && { under }), leaves: stays ? leave : last ? leave - 0.7 : leave + HANDOFF.stays, ...(!stays && { gone: last ? leave : leave + HANDOFF.gone }) });
      layers.push(l);
      if (!j) firsts.push(l);
    });
  });
  const words = rows(story.closing.title, sizeOf('brand', story.closing.title, box.right - box.left)) / short + (call ? 0.05 + CALL : 0);
  const emblem = options.logo ? Math.min(0.11, r(((box.bottom - box.top) / short - words) / 1.4 - 0.01)) : 0, middleOfBrand = center - (call ? 0.05 * short : 0) + emblem * short * 0.7;
  const brand = centered('brand', 'brand', story.closing.title, closing, duration, middleOfBrand);
  if (options.logo) captions.splice(-1, 0, title('logo', 'brand', story.closing.title.replace(/\n/g, ' '), closing, duration, { size: emblem, image: options.logo, y: r((middleOfBrand - rows(story.closing.title, brand) / 2 - emblem * short * 1.4) / height) }));
  if (call) {
    const y = middleOfBrand + rows(story.closing.title, brand) / 2 + CALL * short;
    captions.push(title('call', 'call', call, closing + 1.2, duration, { size: digits, y: r(y / height), color: accent }));
  }
  const { music, voice } = options, length = r(duration * pace), heard = music ? r(Math.min(music.seconds, length)) : 0;
  if (heard && heard < length) warnings.push(`audio.music lasts ${heard} s and the film ${length} s: its end has no music`);
  if (voice && voice.seconds > length) warnings.push(`audio.voice lasts ${r(voice.seconds)} s and the film ${length} s: its end is cut. Record it shorter, or make the film longer (video.duration_s, more moments)`);
  const audio: Timeline['tracks']['audio'] = heard ? [{ id: 'music', src: `../${options.music!.file}`, start: 0, in: 0, out: heard, fadeIn: r(Math.min(1, heard / 4)), fadeOut: r(Math.min(2.5, heard / 3)), ...(voice && { gain: UNDER_VOICE }) }] : [];
  if (voice) audio.push({ id: 'voice', src: `../${voice.file}`, start: 0, in: 0, out: r(Math.min(voice.seconds, length)) });

  return { warnings, narrower, timeline: stretch({
    schema: 'ekorin.timeline/1', video: { width, height, fps: frame.fps, duration },
    projection: { viewport: [Math.round(width / 2), Math.round(Math.max(width, height) / 2)], scale: PROJECTION },
    scenes: [{ id: scene, kind: 'product', start: 0, end: duration, route: story.route, fromStep: list[1].id, stage: { background: look.background, grain: 0.03,
      // It starts low, goes to each piece as it settles, and ends on the brand.
      light: { color: glow, size: light ? 0.45 : 0.55, keyframes: [{ t: 0, x: 0.5, y: r(center / height), opacity: 0.3 },
        ...firsts.map((l, i) => l.keyframes.find((k) => k.t === r(start(i) + settled(i)))!).map((k) => ({ t: k.t, x: r(k.x! / width), y: r(k.y! / height), opacity: 1, ease: 'smooth' as const })),
        { t: r(closing + 1.4), x: 0.5, y: r(center / height), opacity: 1, ease: 'smooth' }, { t: duration, x: 0.5, y: r(center / height), opacity: 0.6, ease: 'smooth' }] } } }],
    tracks: { camera: [], cursor: [], actions, captions, layers, audio },
  }, pace) };
}
