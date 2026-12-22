import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseColor, contrastRatio, sampledContrast, safeArea, insideArea, keyframesOf, evaluateItem, nextVersion, occlusions, SAFE_PRESETS, type Measured } from './checks.ts';
import { composeTimeline } from '../compose/timeline.ts';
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
