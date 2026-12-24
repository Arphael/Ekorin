// ekorin kit: what is worked out from the film alone (subtitles, moments, loop, publication texts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { copyProblems, coverAt, cues, loopPart, stills, toSrt, toVtt } from './kit.ts';
import { LIMITS, lengthOf } from './limits.ts';
import type { Caption, Timeline } from '../compose/timeline.ts';

const title = (id: string, start: number, end: number, text: string, o: Partial<Caption> = {}): Caption => ({ id, start, end, text, style: 'title', x: 0.5, y: 0.4, size: 0.12, ...o });
const film = (captions: Caption[], duration = 20) => ({ video: { width: 1920, height: 1080, fps: 30, duration }, tracks: { captions, layers: [{ id: 'moment-1', keyframes: [{ t: 4.6 }, { t: 5.8 }] }] } }) as unknown as Timeline;
const FILM = film([
  title('opening', 0.2, 4.9, 'Your kit,\nconsidered.'),
  title('moment-1-number', 5.1, 11, '1 / 2', { size: 0.045, y: 0.3 }), title('moment-1-title', 5.1, 11, 'Find it.', { proof: 'act-01', important: true }),
  title('logo', 13.4, 20, 'Gear', { image: 'assets/logo.svg' }), title('brand', 13.4, 20, 'Gear <3', { size: 0.148 }), title('call', 14.6, 20, 'Plan it', { size: 0.045, y: 0.6 }),
]);

test('cues: every text once at a time, in reading order, without pictures', () => {
  assert.deepEqual(cues(FILM).map((c) => [c.start, c.end, c.text]), [
    [0.2, 4.9, 'Your kit, considered.'], [5.1, 11, '1 / 2\nFind it.'], [13.4, 14.6, 'Gear <3'], [14.6, 20, 'Gear <3\nPlan it']]);
  const cross = cues(film([title('a', 0, 5.3, 'One'), title('b', 5, 9, 'Two')]));
  assert.deepEqual(cross.map((c) => [c.start, c.end, c.text]), [[0, 5, 'One'], [5, 9, 'Two']], 'two titles that cross are not one cue');
});

test('SRT and WebVTT: their own clock, numbers and escapes', () => {
  const c = [{ start: 0.2, end: 4.9, text: 'A --> B' }, { start: 3661.5, end: 3662, text: 'Gear <3 & co' }];
  assert.equal(toSrt(c), '1\n00:00:00,200 --> 00:00:04,900\nA → B\n\n2\n01:01:01,500 --> 01:01:02,000\nGear <3 & co\n');
  assert.equal(toVtt(c), 'WEBVTT\n\n00:00:00.200 --> 00:00:04.900\nA → B\n\n01:01:01.500 --> 01:01:02.000\nGear &lt;3 &amp; co\n');
});

test('stills: one per moment, when its title is whole; the cover shows the app', () => {
  assert.deepEqual(stills(FILM).map((s) => s.name), ['01-opening', '02-moment-1', '03-brand']);
  const [, first] = stills(FILM);
  assert.ok(first.t > 6 && first.t < 11);
  assert.equal(coverAt(FILM), first.t);
  assert.equal(coverAt(film([], 12)), 6, 'a film without titles: its middle');
});

test('the loop: 6 to 10 seconds from the first piece, with room to join its ends', () => {
  const l = loopPart(FILM)!;
  assert.ok(l.seconds >= 6 && l.seconds <= 10 && l.start >= 4.6 && l.start + l.seconds + l.fade <= 20, JSON.stringify(l));
  assert.ok(loopPart(film([], 8))!.start + loopPart(film([], 8))!.seconds + loopPart(film([], 8))!.fade <= 8);
  assert.equal(loopPart(film([], 6)), null);
});

const EVIDENCE = { 'route-a': ['search-lens', 'saved-toast'] };
const COPY = `# Copy

## youtube
Title: Build a kit in one place

Find a lens and save your selection.

Claims:
- "Find a lens" -> route-a#search-lens
- "save your selection" -> route-a#saved-toast

## x
Find a lens. https://example.com/a-very-long-address

Claims:
- "Find a lens" -> route-a#search-lens
`;
const problems = (text: string, seconds = 30, platforms = ['youtube', 'x']) => copyProblems(text, { platforms, seconds, evidence: EVIDENCE });

test('copy.md: a text per network, each claim with a verified step', () => {
  assert.deepEqual(problems(COPY), []);
  const has = (text: string, want: RegExp, ...more: [number?, string[]?]) => assert.match(problems(text, ...more).join('\n'), want);
  has(COPY.replace('## x', '## mastodon'), /mastodon: not one of/);
  has(COPY, /tiktok: there is no text for it/, 30, ['youtube', 'x', 'tiktok']);
  has(COPY.replace('#search-lens', '#nope'), /youtube: route-a has no verified step "nope"/);
  has(COPY.replace('route-a#saved-toast', 'route-z#saved-toast'), /no evidence of route-z/);
  has(COPY.replace('"save your selection"', '"save all"'), /"save all" is not in the text/);
  has(COPY.replace('Find a lens and', 'Find a lens 10x faster and'), /youtube: "10x" is a figure outside any claim/);
  has(COPY.replace(/Claims:\n- "Find a lens" -> route-a#search-lens\n$/, ''), /x: no Claims/);
  has(COPY.replace(/Claims:\n- "Find a lens" -> route-a#search-lens\n$/, 'Claims:\n- anything\n'), /x: cannot read "- anything"/);
  assert.deepEqual(problems(COPY.replace(/Claims:\n- "Find a lens" -> route-a#search-lens\n$/, 'Claims: none\n')), []);
  has(COPY.replace('Title: Build a kit in one place\n', ''), /youtube: needs a "Title:" line/);
  has('TODO', /youtube: there is no text/);
  assert.deepEqual(problems(COPY.replaceAll('\n', '\r\n')), []);
  has(COPY.replace('Find a lens.', '[write the post here]'), /x: still has the text of the template/);
});

test('copy.md: the limits each network publishes', () => {
  const x = (t: string) => `## x\n${t}\n\nClaims: none\n`, of = (p: string, t: string, s = 30) => copyProblems(`## ${p}\n${t}\n\nClaims: none\n`, { platforms: [p], seconds: s, evidence: {} }).join();
  assert.deepEqual(problems(x('a'.repeat(280)), 30, ['x']), []);
  assert.match(problems(x('a'.repeat(281)), 30, ['x']).join(), /x: 281 characters, at most 280/);
  assert.match(of('reels', '#a '.repeat(31)), /31 hashtags, at most 30/);
  assert.match(of('youtube', `Title: ${'a'.repeat(101)}\nText`), /title: 101 characters, at most 100/);
  assert.match(of('youtube', 'Title: a\nb < c'), /youtube: does not accept "<"/);
  assert.match(of('shorts', 'Title: a\nText', 200), /shorts: the film lasts 200 s, and it accepts 0 to 180/);
  assert.equal(of('linkedin', 'a'.repeat(9000)), '', 'no published limit, no limit');
  assert.deepEqual([lengthOf('hi https://example.com/abc', 'x'), lengthOf('👨‍👩‍👧', 'x'), lengthOf('日本', 'x'), lengthOf('👍', 'utf16'), lengthOf('👍')], [26, 2, 4, 2, 1]);
  for (const [p, l] of Object.entries(LIMITS)) assert.ok(l.sources.length && l.sources.every((s) => s.startsWith('https://')), p);
});
