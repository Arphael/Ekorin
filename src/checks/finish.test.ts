import { test } from 'node:test';
import assert from 'node:assert/strict';
import { finishTiming, lookTimes, seenChecks, speeds, type Look, type Seen } from './finish.ts';
import type { Timeline } from '../compose/timeline.ts';

const film = (o: { layers?: object[]; captions?: object[]; duration?: number }) => ({
  schema: 'ekorin.timeline/1', video: { width: 1000, height: 500, fps: 30, duration: o.duration ?? 6 }, projection: { viewport: [500, 250], scale: 2 },
  scenes: [{ id: 's', kind: 'product', start: 0, end: o.duration ?? 6, route: 'r', fromStep: 'a', stage: { background: '#000' } }],
  tracks: { camera: [], cursor: [], audio: [], actions: [], captions: o.captions ?? [], layers: (o.layers ?? []).map((l) => ({ scene: 's', source: '#a', mode: 'live', ...l })) },
}) as unknown as Timeline;
const names = (list: { checks: { check: string; target: string }[] }[]) => list.flatMap((k) => k.checks.map((c) => `${c.check} ${c.target}`));
const timing = (o: Parameters<typeof film>[0]) => names(finishTiming(film(o)));
const title = (o: object) => ({ id: 'ttl', start: 0, end: 6, text: 'Find it.', style: 'title', x: 0, y: 0, size: 0.1, drift: 0.01, ...o });

test('calm: a piece or a morph above a quarter of the frame per second', () => {
  const go = (x: number) => timing({ captions: [title({})], layers: [{ id: 'a', keyframes: [{ t: 0, x: 0, y: 0 }, { t: 1, x, y: 0, ease: 'linear' }, { t: 6, x: x + 10, y: 0 }] }] });
  assert.deepEqual(go(400), ['calm layer a']);
  assert.deepEqual(go(200), []);
});

test('speeds: how fast a piece goes in each frame, in pixels per second, with the limit of calm', () => {
  const f = film({ layers: [{ id: 'a', keyframes: [{ t: 1, x: 0 }, { t: 2, x: 300, ease: 'linear' }] }, { id: 'b', morph: { from: 'a', start: 4, end: 5 }, keyframes: [{ t: 5, x: 400 }] }] });
  const { limit, points } = speeds(f, 'a');
  assert.equal(limit, 250);
  assert.deepEqual([points[0].t, points.at(-1)!.t], [0, 4], 'until another piece takes over');
  assert.equal(points.find((p) => p.t === 0.5)!.speed, 0);
  assert.ok(Math.abs(points.find((p) => p.t === 1.5)!.speed - 300) < 1);
  assert.ok(Math.max(...speeds(f, 'b').points.map((p) => p.speed)) > 100, 'its own morph counts');
});

test('stillness: everything on screen stops for more than 0.8 s', () => {
  const still = [{ id: 'a', keyframes: [{ t: 0, x: 0 }] }];
  assert.deepEqual(timing({ captions: [title({ drift: undefined })], layers: still }), ['stillness scene s']);
  assert.deepEqual(timing({ captions: [title({})], layers: still }), []);
  assert.deepEqual(timing({ captions: [title({ drift: undefined })], layers: [{ id: 'a', keyframes: [{ t: 0, x: 0 }, { t: 6, x: 8, ease: 'linear' }] }] }), []);
});

test('message: pieces for more than 3 s without a title', () => {
  const layers = [{ id: 'a', keyframes: [{ t: 0, x: 0 }, { t: 6, x: 8, ease: 'linear' }] }];
  assert.deepEqual(timing({ layers, captions: [title({ end: 2 })] }), ['message scene s', 'brand film']);
  assert.deepEqual(timing({ layers, captions: [title({ end: 3 }), title({ id: 'b', start: 4 })] }), []);
});

test('brand: the last title is smaller than another one', () => {
  const layers: object[] = [];
  const end = (size: number) => timing({ layers, captions: [title({ end: 3 }), title({ id: 'b', start: 3, size }), title({ id: 'c', start: 4, size: 0.04 })] });
  assert.deepEqual(end(0.08), ['brand film']);
  assert.deepEqual(end(0.1), []);
});

test('lookTimes: only while something moves, changes or leaves', () => {
  const t = lookTimes(film({ layers: [{ id: 'a', keyframes: [{ t: 1, opacity: 0 }, { t: 2, opacity: 1 }, { t: 6, x: 510 }] }] }));
  assert.ok(t.length >= 8 && t.length <= 12, String(t));
  assert.ok(t.every((x) => x >= 1 && x <= 2.1), 'a slow drift is not a transition');
});

const text = (o: Partial<Seen['texts'][number]> = {}) => ({ text: 'Total', opacity: 1, shown: 1, lines: [{ x: 10, y: 10, w: 100, h: 20 }], side: 0, ...o });
const piece = (o: Partial<Seen> = {}): Seen => ({ id: 'a', morph: false, opacity: 1, blur: 0, scroll: 0, box: { x: 0, y: 0, w: 200, h: 100 }, texts: [text()], ...o });
const look = (t: number, pieces: Seen[], titles: Look['titles'] = [], scene: string | null = 's'): Look => ({ t, scene, pieces, titles });
const seen = (...l: Look[]) => names(seenChecks(l));

test('text-cut: by the edge of its piece or by another piece, not when hidden whole or scrolling', () => {
  assert.deepEqual(seen(look(1, [piece()])), []);
  assert.deepEqual(seen(look(1, [piece({ texts: [text({ shown: 0.5 })] })])), ['text-cut layer a "Total"']);
  assert.deepEqual(seen(look(1, [piece({ morph: true, texts: [text({ shown: 0.5 })] })])), [], 'a growing box uncovers its text');
  assert.deepEqual(seen(look(1, [piece({ scroll: 0, texts: [text({ shown: 0.5 })] })]), look(1.1, [piece({ scroll: 4, texts: [text({ shown: 0.5 })] })])), []);
  const over = (x: number) => piece({ id: 'b', box: { x, y: 0, w: 300, h: 100 }, texts: [] });
  assert.deepEqual(seen(look(1, [piece(), over(60)])), ['text-cut layer a "Total"']);
  assert.deepEqual(seen(look(1, [piece(), over(0)])), []);
  assert.deepEqual(seen(look(1, [piece(), { ...over(60), opacity: 0.2 }])), []);
  // One warning for the whole stretch.
  assert.equal(seen(look(1, [piece(), over(60)]), look(1.1, [piece(), over(62)])).length, 1);
});

test('transition: nothing legible, two faded pieces crossing, a text twice, two texts at once, an empty piece', () => {
  const faint = piece({ opacity: 0.3 });
  const empty = (n: number) => seen(...Array.from({ length: n }, (_, i) => look(1 + i / 10, [faint])));
  assert.deepEqual(empty(5), ['transition scene s']);
  assert.deepEqual(empty(4), [], 'a breath between two shots');
  assert.deepEqual(seen(look(1, [faint], [{ id: 'ttl', opacity: 1 }]), look(1.1, [faint], [{ id: 'ttl', opacity: 1 }])), []);
  assert.deepEqual(seen(look(1, [faint], [], null), look(1.1, [faint], [], null)), [], 'only in stage scenes');
  const shown = [{ id: 'ttl', opacity: 1 }];
  const half = (id: string, x: number) => piece({ id, opacity: 0.5, texts: [], box: { x, y: 0, w: 200, h: 100 } });
  assert.deepEqual(seen(look(1, [half('a', 0), half('b', 50)], shown)), ['transition layer a, layer b']);
  assert.deepEqual(seen(look(1, [half('a', 0), half('b', 500)], shown)), []);
  const far = piece({ id: 'b', box: { x: 400, y: 0, w: 200, h: 100 }, texts: [text({ lines: [{ x: 410, y: 10, w: 100, h: 20 }] })] });
  assert.deepEqual(seen(look(1, [piece(), far])), ['transition layer a, layer b']);
  assert.deepEqual(seen(look(1, [piece(), piece({ id: 'b' })])), [], 'covered by its own copy');
  const class_ = (id: string, code: string, x: number) => piece({ id, box: { x, y: 0, w: 200, h: 100 }, texts: [text({ text: code, lines: [{ x: x + 10, y: 10, w: 100, h: 20 }] }), text({ text: '09:00-10:30', lines: [{ x: x + 10, y: 40, w: 100, h: 20 }] })] });
  assert.deepEqual(seen(look(1, [class_('a', 'MAT-1', 0), class_('b', 'PHY-1', 400)])), [], 'two classes at the same hour');
  assert.deepEqual(seen(look(1, [class_('a', 'MAT-1', 0), class_('b', 'MAT-1', 400)])), ['transition layer a, layer b']);
  const grows = piece({ morph: true, texts: [text({ text: 'Lens', opacity: 0.5 }), text({ text: 'Lens', opacity: 0.5, side: 1 }), text({ text: '45 / day', opacity: 0.5, side: 1 })] });
  assert.deepEqual(seen(look(1, [grows])), [], 'a card that grows and shows one line more');
  const sides = (a: number, b: number) => piece({ morph: true, texts: [text({ text: 'PHY-B', opacity: a }), text({ text: 'PHY-C', opacity: b, side: 1 })] });
  assert.deepEqual(seen(look(1, [sides(0.5, 0.5)]), look(1.1, [sides(0.4, 0.6)])), ['transition layer a']);
  assert.deepEqual(seen(look(1, [sides(0.5, 0.5)])), [], 'too short to read');
  assert.deepEqual(seenChecks([look(1, [half('a', 0), half('b', 50)], shown)], { b: 'the header of the same card' })[0].checks[0].result, 'intended');
  assert.deepEqual(seen(look(1, [sides(1, 0)]), look(1.1, [sides(0, 1)])), []);
  assert.deepEqual(seen(look(1, [sides(0.1, 0)]), look(1.1, [sides(0, 0.1)])), ['transition layer a']);
});
