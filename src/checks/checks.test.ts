import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseColor, contrastRatio, sampledContrast, safeArea, safeBox, insideArea, keyframesOf, evaluateItem, scrolls, nextVersion, occlusions, captionClashes, timingChecks, SAFE_PRESETS, type Measured } from './checks.ts';
import { composeTimeline } from '../compose/timeline.ts';
import type { Layer } from '../compose/layers.ts';
import type { Steps } from '../cli/steps.ts';

test('colors and WCAG contrast', () => {
  assert.deepEqual(parseColor('rgb(255, 255, 255)'), [255, 255, 255, 1]);
  assert.deepEqual(parseColor('rgba(0, 0, 0, 0.5)'), [0, 0, 0, 0.5]);
  assert.equal(parseColor('color(srgb 1 0 0)'), null);
  assert.equal(Math.round(contrastRatio([0, 0, 0], [255, 255, 255]) * 10) / 10, 21);
  assert.equal(contrastRatio([119, 119, 119], [255, 255, 255]).toFixed(2), '4.48');
});

test('sampled contrast uses the low end of the background and blends translucent text', () => {
  const white = Array(95).fill([255, 255, 255]);
  const dark = Array(5).fill([0, 0, 0]);
  assert.ok(sampledContrast([0, 0, 0, 1], [...white, ...dark]) > 20, 'a few dark pixels (antialiasing, icons) are ignored');
  assert.ok(sampledContrast([0, 0, 0, 1], [...Array(50).fill([255, 255, 255]), ...Array(50).fill([30, 30, 30])]) < 2);
  assert.ok(sampledContrast([0, 0, 0, 0.2], white) < 2, 'translucent text is blended over the background');
});

test('safe areas: measured presets by frame shape, cut-outs, intersection, none and default', () => {
  const tt = safeArea({ platforms: ['tiktok'], safe_zone: 'auto' }, 1080, 1920);
  assert.deepEqual([tt.left, tt.top, tt.right, tt.bottom].map(Math.round), [120, 240, 960, 1260]);
  assert.deepEqual(tt.exclude.map((e) => [e.x0, e.y0, e.x1, e.y1].map(Math.round)), [[780, 840, 1080, 1920]]);
  assert.match(tt.sources[0], /TikTok In-Feed/);
  // The L shape: high on the right is safe, low on the right is under the action column.
  assert.equal(insideArea({ x: 700, y: 300, w: 200, h: 100 }, tt), true);
  assert.equal(insideArea({ x: 700, y: 1000, w: 200, h: 100 }, tt), false);
  assert.equal(insideArea({ x: 200, y: 1000, w: 500, h: 100 }, tt), true);

  const yt = safeArea({ platforms: ['shorts'] }, 1080, 1920);
  assert.deepEqual([yt.left, yt.top, yt.right, yt.bottom].map(Math.round), [48, 288, 888, 1248]);
  const both = safeArea({ platforms: ['tiktok', 'shorts'] }, 1080, 1920);
  assert.deepEqual([both.left, both.top, both.right, both.bottom].map(Math.round), [120, 288, 888, 1248]);
  assert.equal(both.preset, 'tiktok+shorts');
  assert.equal(both.exclude.length, 1);

  // Horizontal TikTok has no measured preset: provisional 5 %, and the source says so.
  const wide = safeArea({ platforms: ['tiktok'] }, 1920, 1080);
  assert.equal(Math.round(wide.left), 96);
  assert.match(wide.sources[0], /provisional/);
  assert.ok(SAFE_PRESETS.youtube.square?.exclude?.length);

  // YouTube horizontal: centre is safe; the top-left (channel) and bottom-left (title) corners are not.
  const h = safeArea({ platforms: ['youtube'] }, 1920, 1080);
  assert.deepEqual([h.left, h.top, h.right, h.bottom].map(Math.round), [38, 38, 1768, 937]);
  assert.equal(h.exclude.length, 5);
  assert.equal(insideArea({ x: 600, y: 300, w: 600, h: 300 }, h), true);
  assert.equal(insideArea({ x: 60, y: 60, w: 200, h: 60 }, h), false);
  assert.equal(insideArea({ x: 60, y: 800, w: 400, h: 80 }, h), false);
  assert.equal(insideArea({ x: 900, y: 800, w: 300, h: 80 }, h), true);
  // 720p scales the same fractions.
  assert.equal(Math.round(safeArea({ platforms: ['youtube'] }, 1280, 720).exclude[0].x1), Math.round(352 * 1280 / 1920));

  assert.deepEqual(safeArea({ platforms: ['tiktok'], safe_zone: 'none' }, 1000, 2000),
    { left: 0, top: 0, right: 1000, bottom: 2000, exclude: [], preset: 'none', sources: [] });
  assert.equal(safeArea({}, 1000, 2000).preset, 'default');
});

const steps: Steps = { format: 'ekorin.steps/1', steps: [
  { id: 'open', do: 'goto', value: '/' },
  { id: 'search', do: 'fill', target: 'testid=search', value: 'lens' },
  { id: 'six', expect: 'text', target: 'testid=result-count', value: '6 items' },
  { id: 'url', expect: 'url', value: '/x' },
  { id: 'gone', expect: 'count', target: 'testid=banner', value: '0' },
  { id: 'reload', do: 'reload' },
] };

test('keyframes: scene start, each action on its target and with its verified result, important captions', () => {
  const { timeline } = composeTimeline('route-a', steps, {});
  timeline.tracks.captions.push({ id: 'cap-1', start: 1, end: 3, text: 'Fast search', important: true },
    { id: 'cap-2', start: 3, end: 4, text: 'Plain' });
  const kf = keyframesOf(timeline, { 'route-a': steps });
  assert.deepEqual(kf.map((k) => [k.t, k.reason]), [
    [0, 'scene sc-01 starts'], [1.467, 'act-01 (search) on its target'], [1.9, 'act-01 (search)'], [2, 'caption cap-1'], [3.4, 'act-02 (reload)'],
  ]);
  // The element acted on is checked as it is clicked: the action may remove it (a button closing its panel).
  assert.deepEqual(kf[1].targets, ['[data-testid="search"]']);
  // An expectation that something is absent (count 0) has nothing on screen to check.
  assert.deepEqual(kf[2].targets, ['[data-testid="result-count"]']);
  assert.deepEqual(kf[4].targets, []);
});

const caption = { kind: 'caption' as const, id: 'cap-1', exists: true, rect: { x: 100, y: 1500, w: 800, h: 100 },
  fontPx: 50, cssFontPx: 50, bold: true, color: 'rgb(255, 255, 255)', overflow: false };
const area = { left: 50, top: 200, right: 1030, bottom: 1700, exclude: [], preset: 'tiktok', sources: [] };

test('a text that goes by inside a piece that scrolls may leave the safe area or the frame, and it is said', () => {
  const low = { ...caption, kind: 'layer' as const, rect: { x: 100, y: 1880, w: 300, h: 60 }, overflow: true }, ctx = { area, width: 1080, height: 1920, background: Array(10).fill([20, 20, 20]) as [number, number, number][] };
  const of = (passing: boolean) => Object.fromEntries(evaluateItem(low, { ...ctx, passing }).map((c) => [c.check, c.result]));
  assert.deepEqual([of(false)['safe-zone'], of(false).clipping], ['fail', 'fail']);
  assert.deepEqual([of(true)['safe-zone'], of(true).clipping, of(true).overflow], ['intended', 'intended', 'fail']);
  assert.ok(scrolls({ keyframes: [{ t: 0 }, { t: 1, scroll: 20 }] } as never) && !scrolls({ keyframes: [{ t: 0, scroll: 20 }, { t: 1, scroll: 20 }] } as never));
});

test('evaluateItem passes a good caption and names each failure', () => {
  const ok = evaluateItem(caption, { area, width: 1080, height: 1920, background: Array(10).fill([20, 20, 20]) });
  assert.ok(ok.every((c) => c.result === 'pass'), JSON.stringify(ok));
  const bad = evaluateItem({ ...caption, fontPx: 20, overflow: true, rect: { x: 100, y: 1650, w: 800, h: 100 } },
    { area, width: 1080, height: 1920, background: Array(10).fill([240, 240, 240]) });
  assert.deepEqual(bad.filter((c) => c.result === 'fail').map((c) => c.check).sort(), ['contrast', 'min-size', 'overflow', 'safe-zone']);
  const out = evaluateItem({ ...caption, rect: { x: 1000, y: 100, w: 200, h: 50 } }, { area, width: 1080, height: 1920, background: [] });
  assert.ok(out.some((c) => c.check === 'clipping' && c.result === 'fail'));
  const missing = evaluateItem({ kind: 'projection', id: '[data-testid="x"]', exists: false }, { area, width: 1080, height: 1920, background: [] });
  assert.deepEqual(missing.map((c) => [c.check, c.result]), [['present', 'fail']]);
});

test('a control without text (checkbox, range) is checked for presence, clipping and safe zone only', () => {
  const box = { kind: 'projection' as const, id: '[data-testid="available"]', exists: true, rect: { x: 100, y: 300, w: 26, h: 26 }, fontPx: 20, cssFontPx: 10, color: 'rgb(200, 200, 200)', overflow: false, text: '' };
  const out = evaluateItem(box, { area, width: 1080, height: 1920, background: Array(10).fill([255, 255, 255]) });
  assert.deepEqual(out.map((c) => [c.check, c.result]), [['clipping', 'pass'], ['safe-zone', 'pass']]);
});

test('product text uses the smaller threshold; large text needs 3:1', () => {
  const item = { ...caption, kind: 'projection' as const, id: '#t', fontPx: 30, cssFontPx: 15, bold: false };
  const small = evaluateItem(item, { area, width: 1080, height: 1920, background: Array(10).fill([128, 128, 128]) });
  assert.equal(small.find((c) => c.check === 'min-size')!.result, 'pass'); // 30 >= 2.6% of 1080
  assert.equal(small.find((c) => c.check === 'contrast')!.threshold, 4.5);
  const large = evaluateItem({ ...item, cssFontPx: 24 }, { area, width: 1080, height: 1920, background: Array(10).fill([128, 128, 128]) });
  assert.equal(large.find((c) => c.check === 'contrast')!.threshold, 3);
});

test('nextVersion never reuses a number', () => {
  assert.equal(nextVersion([]), 'v001');
  assert.equal(nextVersion(['v001', 'v003', 'previews', 'versions.json']), 'v004');
});

test('layers are checked only at rest: where they settle, mid-scene, and in other keyframes outside transitions', () => {
  const { timeline } = composeTimeline('route-a', steps, {});
  timeline.tracks.layers = [{ id: 'lay-1', scene: 'sc-01', source: '#card', mode: 'live', keyframes: [
    { t: 0.5, opacity: 0 }, { t: 1, opacity: 1 }, { t: 2.5, opacity: 1 }, { t: 3, x: 100, opacity: 1 },
  ] }];
  timeline.tracks.captions.push({ id: 'cap-1', start: 2.5, end: 3.1, text: 'Moving past', important: true });
  const kf = keyframesOf(timeline, { 'route-a': steps });
  assert.deepEqual(kf.map((k) => [k.t, k.reason, k.layers]), [
    [0, 'scene sc-01 starts', []],            // before the entrance: opacity 0
    [1, 'layer lay-1 at rest', ['lay-1']],
    [1.467, 'act-01 (search) on its target', ['lay-1']],
    [1.9, 'act-01 (search)', ['lay-1']],
    [2.5, 'layer lay-1 at rest', ['lay-1']],   // mid-scene, held
    [2.8, 'caption cap-1', []],               // in a transition: not checked
    [3, 'layer lay-1 at rest', ['lay-1']],
    [3.4, 'act-02 (reload)', ['lay-1']],
  ]);
});

test('occlusion: a warning, intended with overlap, never for what the layer stands for or for captions', () => {
  const at = (kind: Measured['kind'], id: string, x: number, label?: string): Measured => ({ kind, id, exists: true, rect: { x, y: 0, w: 100, h: 20 }, label });
  const items = [
    at('projection', '[data-testid="count"]', 0), at('projection', '[data-testid="card"]', 0), at('projection', '#far', 500),
    at('caption', 'cap-1', 0), at('layer', 'layer:a:0', 0, 'layer a "Kit"'), at('layer', 'layer:b:0', 0, 'layer b "Promo"'),
    at('projection', '#edge', 97),
  ];
  const r = occlusions([
    { id: 'a', box: { x: 0, y: 0, w: 100, h: 20 }, related: ['[data-testid="card"]'] },
    { id: 'b', box: { x: 0, y: 0, w: 100, h: 20 }, related: [], overlap: 'the promo covers the count on purpose' },
  ], items);
  assert.deepEqual(r.map((c) => [c.target, c.measured, c.result]), [
    ['layer a', 'covers [data-testid="count"]', 'warn'],
    ['layer b', 'covers [data-testid="count"]', 'intended'],
    ['layer b', 'covers [data-testid="card"]', 'intended'],
    ['layer b', 'covers layer a "Kit"', 'intended'],
  ]);
  assert.equal(r[1].threshold, 'intended: the promo covers the count on purpose');
});

test('keyframes of stage scenes, titles and typing', () => {
  const { timeline } = composeTimeline('a', steps, {});
  const plain = keyframesOf(timeline, { a: steps });
  assert.ok(plain.some((k) => k.targets.length), 'a normal scene checks the app');
  const tl = structuredClone(timeline);
  (tl.scenes[0] as { stage?: object }).stage = { background: '#111' };
  tl.tracks.captions = [{ id: 't', start: 1, end: 3, text: 'x', style: 'title', x: 0.5, y: 0.5, size: 0.1, enter: 0.8, exit: 0.6, important: true }];
  tl.tracks.actions[0].type = 0.6;
  const k = keyframesOf(tl, { a: steps });
  assert.ok(k.every((x) => !x.targets.length && !x.before), 'the app is hidden: only its pieces are checked');
  assert.ok(k.some((x) => x.t === 2 && x.captions.includes('t')));
  for (const x of k) if (x.captions.includes('t')) assert.ok(x.t >= 1.8 && x.t <= 2.4, `title checked at ${x.t}, while it moves`);
  assert.ok(k.some((x) => x.t === 2.5 && x.reason.startsWith('act-01')), 'after the last letter');
});

test('a morph is checked before and after it, never during; a scene, once its transition ends', () => {
  const { timeline: tl } = composeTimeline('a', steps, {});
  Object.assign(tl.scenes[0], { stage: { background: '#111' }, end: 4 });
  tl.scenes.push({ ...tl.scenes[0], id: 'sc-02', start: 4, end: 8, transition: { type: 'dissolve', duration: 1 } } as never);
  tl.video.duration = 8;
  const at = (id: string, scene: string, t: number, o = {}) => ({ id, scene, source: '#x', mode: 'live' as const, keyframes: [{ t }], ...o });
  tl.tracks.layers = [at('a', 'sc-01', 0), at('b', 'sc-01', 0, { morph: { from: 'a', start: 1, end: 3 } }), at('c', 'sc-02', 4)];
  const k = keyframesOf(tl, { a: steps });
  const times = (id: string) => k.filter((x) => x.layers?.includes(id)).map((x) => x.t);
  assert.ok(times('a').includes(1) && times('a').every((t) => t <= 1), `a: ${times('a')}`);
  assert.ok(times('b').includes(3) && times('b').every((t) => t >= 3), `b: ${times('b')}`);
  assert.ok(times('c').length && times('c').every((t) => t >= 5), `c: ${times('c')}`);
});

// ---------- films made of pieces: titles, pace, reading time, claims ----------
const text = (kind: Measured['kind'], id: string, x: number, o: Partial<Measured> = {}): Measured =>
  ({ kind, id, exists: true, text: 'Some text', rect: { x, y: 0, w: 100, h: 20 }, ...o });
const summary = (r: { check: string; target: string; measured: unknown; result: string }[]) => r.map((c) => [c.check, c.target, c.measured, c.result]);

test('a title over a piece is a warning; over text that shows through, a failure', () => {
  const title = text('caption', 'ttl', 0, { title: true });
  const piece = (o = {}) => [{ id: 'card', box: { x: 50, y: 0, w: 300, h: 200 }, ...o }];
  assert.deepEqual(summary(captionClashes([title], piece())), [['title-overlap', 'caption ttl', 'covers layer card', 'warn']]);
  assert.deepEqual(captionClashes([title], piece({ overlap: 'on purpose' })).map((c) => c.result), ['intended']);
  assert.deepEqual(captionClashes([title], [{ id: 'card', box: { x: 200, y: 0, w: 300, h: 200 } }]), [], 'next to it');
  const onText = captionClashes([title, text('layer', 'layer:card:0', 60, { label: 'layer card "Lens"' })], piece({ overlap: 'on purpose' }));
  assert.deepEqual(summary(onText), [['title-overlap', 'caption ttl', 'covers layer card', 'intended'], ['title-overlap', 'caption ttl', 'crosses the text of layer card "Lens"', 'fail']]);
});

test('a title is compared by its lines, not by its box; a caption with a box hides what is under it: a warning', () => {
  const lines = [{ x: 0, y: 0, w: 100, h: 10 }, { x: 0, y: 10, w: 40, h: 10 }];
  const under = text('projection', '#count', 60, { rect: { x: 60, y: 11, w: 30, h: 9 } });
  assert.deepEqual(captionClashes([text('caption', 'ttl', 0, { title: true, lines }), under], []), []);
  assert.deepEqual(summary(captionClashes([text('caption', 'cap', 0, { lines }), under], [])), [['title-overlap', 'caption cap', 'covers #count', 'warn']]);
  assert.deepEqual(summary(captionClashes([text('caption', 'a', 0, { title: true }), text('caption', 'b', 50)], [])),
    [['title-overlap', 'caption a', 'crosses the text of caption b', 'fail']]);
});

test('a title is measured from the moment it can be read until it leaves, also over a piece that moves', () => {
  const { timeline: tl } = composeTimeline('a', steps, {});
  Object.assign(tl.scenes[0], { stage: { background: '#111' } });
  tl.tracks.captions = [{ id: 'ttl', start: 1, end: 3, text: 'x', style: 'title', x: 0.5, y: 0.5, size: 0.1, enter: 0.5, exit: 0.5 }];
  tl.tracks.layers = [
    { id: 'drift', scene: 'sc-01', source: '#x', mode: 'live', keyframes: [{ t: 0, x: 0 }, { t: 3.5, x: 400, ease: 'linear' }] },
    { id: 'hidden', scene: 'sc-01', source: '#y', mode: 'live', keyframes: [{ t: 0, opacity: 0 }] },
  ];
  const k = keyframesOf(tl, { a: steps }).filter((x) => x.captions.includes('ttl'));
  for (const t of [1.5, 2, 2.5]) {
    const at = k.find((x) => x.t === t);
    assert.deepEqual([at?.layers, at?.drawn], [[], ['drift']], `at ${t}`);
  }
});

const film = (o: { layers?: Layer[]; captions?: object[]; camera?: object[] }) => {
  const { timeline: tl } = composeTimeline('a', steps, { video: { format: '16:9' } });
  Object.assign(tl.scenes[0], { stage: { background: '#111' } });
  Object.assign(tl.tracks, { layers: o.layers ?? [], captions: o.captions ?? [], camera: o.camera ?? [] });
  return tl;
};
const moving = (seconds: number, o = {}): Layer => ({ id: 'card', scene: 'sc-01', source: '#x', mode: 'live',
  keyframes: [{ t: 1, x: 400, y: 500, ...o }, { t: 1 + seconds, x: 1360, y: 500, ease: 'cinematic', ...o }] });

test('pace: a piece, a morph or a camera that moves too fast is a warning', () => {
  const pace = (o: Parameters<typeof film>[0]) => timingChecks(film(o)).flatMap((k) => k.checks).map((c) => [c.check, c.target, c.result]);
  assert.deepEqual(pace({ layers: [moving(0.3)] }), [['pace', 'layer card', 'warn']]);
  assert.deepEqual(pace({ layers: [moving(1.6)] }), []);
  assert.deepEqual(pace({ layers: [moving(0.3, { opacity: 0 })] }), [], 'nobody sees it');
  const still = (id: string, x: number, o = {}): Layer => ({ id, scene: 'sc-01', source: '#x', mode: 'live', keyframes: [{ t: 0, x, y: 500 }], ...o });
  assert.deepEqual(pace({ layers: [still('a', 300), still('b', 1500, { morph: { from: 'a', start: 1, end: 1.3 } })] }), [['pace', 'layer b', 'warn']]);
  assert.deepEqual(pace({ layers: [still('a', 300), still('b', 1500, { morph: { from: 'a', start: 1, end: 3 } })] }), []);
  const big = still('b', 1500, { morph: { from: 'a', start: 1, end: 3 } });
  big.keyframes[0].scale = 1.9;
  assert.deepEqual(pace({ layers: [still('a', 300), big] }), [], 'its own scale is no jump when the morph ends');
  const cam = (zoom: number, t: number) => ({ id: `c${t}`, t, x: 0.5, y: 0.5, zoom, ease: 'inOutCubic' });
  assert.deepEqual(pace({ camera: [cam(1, 1), cam(2, 1.3)] }), [['pace', 'camera', 'warn']]);
  assert.deepEqual(pace({ camera: [cam(1, 1), cam(1.2, 3)] }), []);
});

test('reading: a text needs time on screen for its words, not counting its entrance and exit', () => {
  const read = (o: object) => timingChecks(film({ captions: [{ id: 'ttl', start: 0.5, end: 3, text: 'A week that fits.', style: 'title', x: 0, y: 0, size: 0.1, ...o }] }))
    .flatMap((k) => k.checks).map((c) => [c.check, c.target, c.result]);
  assert.deepEqual(read({}), []);
  assert.deepEqual(read({ end: 1.5 }), [['reading', 'caption ttl', 'warn']]);
  assert.deepEqual(read({ enter: 1.2, exit: 1 }), [['reading', 'caption ttl', 'warn']]);
});

test('claim: a text shown before the action that proves it is a warning', () => {
  const claim = (start: number, proof?: string) => timingChecks(film({ captions: [{ id: 'cap', start, end: start + 2, text: 'Saved', proof }] }))
    .flatMap((k) => k.checks).map((c) => [c.check, c.target, c.result]);
  const act = film({}).tracks.actions[0];
  assert.deepEqual(claim(act.t, act.id), []);
  assert.deepEqual(claim(act.t - 0.5, act.id), [['claim', 'caption cap', 'warn']]);
  assert.deepEqual(claim(act.t - 0.5), []);
});

test('safeBox: the largest box around the vertical center line, clear of every cut-out', () => {
  for (const [platforms, w, h] of [[['tiktok', 'reels'], 1080, 1920], [['youtube'], 1920, 1080], [['shorts'], 1080, 1920], [[], 1080, 1080]] as [string[], number, number][]) {
    const area = safeArea({ platforms }, w, h), b = safeBox(area, w, h);
    assert.ok(insideArea({ x: b.left, y: b.top, w: b.right - b.left, h: b.bottom - b.top }, area), platforms.join());
    assert.ok(Math.abs(b.left + b.right - w) < 1 && b.right - b.left > w * 0.4 && b.bottom - b.top > h * 0.2, JSON.stringify(b));
  }
  const tt = safeBox(safeArea({ platforms: ['tiktok'] }, 1080, 1920), 1080, 1920);
  assert.deepEqual([tt.left, tt.right, tt.top, tt.bottom].map(Math.round), [120, 960, 240, 840]);
});
