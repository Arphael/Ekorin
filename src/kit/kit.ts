// The campaign pieces of a cut (doc 02 §20), worked out from its timeline: subtitles, the seconds of its
// stills and its loop, and the checks of copy.md. src/cli/commands/kit.ts writes the files.
import type { Caption, Timeline } from '../compose/timeline.ts';
import { moments } from '../studio/edit.ts';
import { LIMITS, lengthOf } from './limits.ts';

export interface Cue { start: number; end: number; text: string }
const r = (n: number) => Math.round(n * 1000) / 1000;
const line = (s: string) => s.replace(/\s+/g, ' ').trim();
const CROSS = 1, SHORTEST = 0.5; // seconds two texts may cross; a cue below it cannot be read

/** The texts of the film as subtitles: one cue at a time, its lines from top to bottom. */
export function cues(tl: Timeline): Cue[] {
  const all = tl.tracks.captions.filter((c) => !c.image).map((c) => ({ ...c }));
  for (const a of all) for (const b of all) if (b.start > a.start && b.start < a.end && b.end > a.end && a.end - b.start <= CROSS) a.end = b.start;
  const marks = [...new Set(all.flatMap((c) => [c.start, c.end]))].sort((a, b) => a - b), out: Cue[] = [];
  for (const [i, start] of marks.slice(0, -1).entries()) {
    const end = marks[i + 1], text = all.filter((c) => c.start <= start && c.end >= end).sort((a, b) => (a.y ?? 1) - (b.y ?? 1)).map((c) => line(c.text)).join('\n');
    if (!text) continue;
    const last = out.at(-1);
    if (last && last.end === start && (last.text === text || end - start < SHORTEST)) last.end = end;
    else out.push({ start, end, text });
  }
  return out;
}

const clock = (t: number, mark: string) => {
  const ms = Math.round(t * 1000), two = (n: number) => String(n).padStart(2, '0');
  return `${two(Math.floor(ms / 3600000))}:${two(Math.floor(ms / 60000) % 60)}:${two(Math.floor(ms / 1000) % 60)}${mark}${String(ms % 1000).padStart(3, '0')}`;
};
const span = (c: Cue, mark: string) => `${clock(c.start, mark)} --> ${clock(c.end, mark)}`;
const plain = (s: string) => s.replaceAll('-->', '→');
export const toSrt = (list: Cue[]) => list.map((c, i) => `${i + 1}\n${span(c, ',')}\n${plain(c.text)}\n`).join('\n');
export const toVtt = (list: Cue[]) => `WEBVTT\n\n${list.map((c) => `${span(c, '.')}\n${plain(c.text).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')}\n`).join('\n')}`;

/** One still per moment: the largest title of each, when it is whole. */
export function stills(tl: Timeline): { name: string; t: number }[] {
  const titles = tl.tracks.captions.filter((c) => c.style === 'title' && !c.image);
  const small = (id: string, t: number) => { const c = titles.find((x) => x.id === id)!; return titles.some((x) => x.start <= t && x.end > t && x.size! > c.size!); };
  return moments(tl).filter((m) => !small(m.id, m.t)).map((m, i) => ({ name: `${String(i + 1).padStart(2, '0')}-${m.id.replace(/-title$/, '')}`, t: m.t }));
}

/** The cover shows the app: the first title that rests on a step. Without one, the first title, or the middle of the film. */
export function coverAt(tl: Timeline): number {
  const list = moments(tl), proved = new Set(tl.tracks.captions.filter((c: Caption) => c.proof).map((c) => c.id));
  return (list.find((m) => proved.has(m.id)) ?? list[0])?.t ?? tl.video.duration / 2;
}

/** The part that repeats: 6 to 10 seconds from the first piece, and the ones after it that melt into its start. */
export function loopPart(tl: Timeline): { start: number; seconds: number; fade: number } | null {
  const fade = 0.6, { duration } = tl.video, seconds = r(Math.min(8, duration - fade));
  if (seconds < 6) return null;
  const pieces = (tl.tracks.layers ?? []).map((l) => Math.min(...l.keyframes.map((k) => k.t)));
  return { start: r(Math.min(pieces.length ? Math.max(0, Math.min(...pieces)) : 0, duration - seconds - fade)), seconds, fade };
}

// ---------- copy.md ----------
export interface CopyContext { platforms: string[]; seconds: number; /** Verified steps of each route of the cut. */ evidence: Record<string, string[]> }
const BLANK = /\[write [^\]]*\]/i;

/** A starting copy.md, to be written by the agent. */
export const blankCopy = (platforms: string[]) => `# Copy

One section per network. After its text, list what it claims and the verified step that shows it, or write "Claims: none".
- "words of the text" -> <route>#<step>

${platforms.map((p) => `## ${p}\n${LIMITS[p]?.title ? 'Title: [write the title here]\n\n' : ''}[write the post here]\n\nClaims:\n`).join('\n')}`;

/** Everything wrong with copy.md: networks, limits, and claims without a verified step. */
export function copyProblems(text: string, ctx: CopyContext): string[] {
  const out: string[] = [], seen = new Set<string>();
  for (const part of text.replace(/\r\n/g, '\n').split(/^## +/m).slice(1)) {
    const [name, ...rest] = part.split('\n'), p = name.trim(), limit = LIMITS[p], err = (m: string) => out.push(`${p}: ${m}`);
    if (!limit) { err(`not one of ${Object.keys(LIMITS).join(', ')}`); continue; }
    if (seen.has(p)) err('is there twice');
    seen.add(p);
    const all = rest.join('\n'), at = all.search(/^Claims:/m), claims = at < 0 ? '' : all.slice(at).replace(/^Claims:/, '').trim();
    let body = (at < 0 ? all : all.slice(0, at)).trim();
    if (BLANK.test(body)) { err('still has the text of the template'); continue; }
    if (limit.title) {
      const title = body.match(/^Title: *(\S.*)$/m)?.[1].trim();
      if (!title) err('needs a "Title:" line');
      else {
        if (lengthOf(title) > limit.title) err(`title: ${lengthOf(title)} characters, at most ${limit.title}`);
        const banned = limit.banned && `${title}${body}`.match(limit.banned)?.[0];
        if (banned) err(`does not accept "${banned}"`);
      }
    }
    const post = limit.title ? body.replace(/^Title:.*$/m, '').trim() : body;
    if (!post) err('its text is empty');
    const long = lengthOf(post, limit.count);
    if (limit.text && long > limit.text) err(`${long} characters, at most ${limit.text}`);
    for (const [what, mark] of [['hashtags', '#'], ['mentions', '@']] as const) {
      const n = (post.match(new RegExp(`(?<![\\w/])${mark}[\\p{L}\\p{N}_]+`, 'gu')) ?? []).length;
      if (limit[what] && n > limit[what]!) err(`${n} ${what}, at most ${limit[what]}`);
    }
    if (limit.seconds && (ctx.seconds < limit.seconds[0] || ctx.seconds > limit.seconds[1])) err(`the film lasts ${ctx.seconds} s, and it accepts ${limit.seconds.join(' to ')}`);

    // What the text says about the product rests on a step of the cut.
    if (!claims) { err('no Claims: list them, or write "Claims: none"'); continue; }
    body = line(body);
    let free = body.replace(/https?:\/\/\S+/g, '').replace(/#[\p{L}\p{N}_]+/gu, '');
    if (claims !== 'none') for (const row of claims.split('\n').filter((l) => l.trim())) {
      const m = row.match(/^- *"(.+)" *-> *([a-z0-9-]+)#([\w-]+)\s*$/);
      if (!m) { err(`cannot read "${row.trim()}": write - "words of the text" -> <route>#<step>`); continue; }
      const [, words, route, step] = m;
      if (!body.includes(line(words))) err(`"${words}" is not in the text`);
      if (!ctx.evidence[route]) err(`no evidence of ${route} in this cut`);
      else if (!ctx.evidence[route].includes(step)) err(`${route} has no verified step "${step}"`);
      free = free.replaceAll(line(words), '');
    }
    for (const [figure] of free.matchAll(/\d[\d.,]*(?: ?[%×]|[\p{L}]+)?/gu)) err(`"${figure}" is a figure outside any claim`);
  }
  for (const p of ctx.platforms) if (!seen.has(p)) out.push(`${p}: there is no text for it`);
  return out;
}
