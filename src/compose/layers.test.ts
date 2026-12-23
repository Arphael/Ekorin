import { test } from 'node:test';
import assert from 'node:assert/strict';
import { layerBlocker, shapeDiff, validateLayers, type Layer, type ShapeFile } from './layers.ts';
import { pose } from './runtime/layers.js';

const scenes = [{ id: 'sc-01', kind: 'product', start: 0, end: 5 }, { id: 'outro', kind: 'free', start: 5, end: 7 }];
const layer = (o: Partial<Layer> = {}): Layer => ({ id: 'lay-1', scene: 'sc-01', source: '[data-testid="x"]', mode: 'live', keyframes: [{ t: 1, opacity: 0 }, { t: 2, opacity: 1, ease: 'outQuint' }], ...o });

test('layer validation', () => {
  assert.deepEqual(validateLayers([layer()], scenes), []);
  const e = validateLayers([
    layer({ id: 'A', scene: 'outro', mode: 'x' as never }),
    layer({ id: 'b', keyframes: [{ t: 3, scale: 0 }, { t: 2, opacity: 2, ease: 'bounce' as never }, { t: 9 }] }),
    layer({ id: 'c', keyframes: [], confirmed: ' ' }),
  ], scenes);
  for (const m of ['A: id: lowercase', 'A: scene outro is not a product scene', 'A: mode must be live or shape', 'b: scale must be above 0',
    'b: keyframes must be in time order', 'b: opacity must be between 0 and 1', 'b: ease must be one of', 'b: keyframe t 9 is outside its scene', 'c: needs at least one keyframe'])
    assert.ok(e.some((x) => x.startsWith(m)), `${m}\n${e.join('\n')}`);
});

test('pose interpolates with the ease of the arriving keyframe and holds at the ends', () => {
  const kf = [{ t: 1, y: 40, opacity: 0 }, { t: 2, y: 0, opacity: 1, ease: 'linear' }];
  assert.deepEqual(pose(kf, 0), { x: 0, y: 40, scale: 1, opacity: 0, t: 1 });
  assert.deepEqual(pose(kf, 1.5), { x: 0, y: 20, scale: 1, opacity: 0.5 });
  assert.equal(pose(kf, 3).opacity, 1);
  assert.deepEqual(pose([], 1), { x: 0, y: 0, scale: 1, opacity: 1 });
});

test('fidelity guard looks inside groups', () => {
  const original = [{ type: 'group', opacity: 0.5, children: [{ type: 'rect', fill: '#fff' }, { type: 'text', text: 'Street kit' }] }] as ShapeFile['shapes'];
  const f = (shapes: ShapeFile['shapes']) => ({ original, shapes } as ShapeFile);
  assert.deepEqual(shapeDiff(f([{ type: 'group', opacity: 1, children: [{ type: 'rect', fill: '#000' }, { type: 'text', text: 'Street kit' }] }] as ShapeFile['shapes'])), { content: [], presentation: 2 });
  assert.deepEqual(shapeDiff(f([{ type: 'group', opacity: 0.5, children: [{ type: 'rect', fill: '#fff' }, { type: 'text', text: 'Night kit' }] }] as ShapeFile['shapes'])).content, ['text "Street kit" -> text "Night kit"']);
});

test('fidelity guard: presentation edits pass, content edits block until evidence or confirmation', () => {
  const original = [{ type: 'rect', fill: '#fff' }, { type: 'text', text: '24 items', fill: '#111' }, { type: 'image', href: '/a.png' }] as ShapeFile['shapes'];
  const file = (shapes: ShapeFile['shapes']) => ({ format: 'ekorin.shape/1', origin: {}, ssim: 1, width: 1, height: 1, shapes, original } as ShapeFile);
  const recolored = file([{ type: 'rect', fill: '#000' }, { type: 'text', text: '24 items', fill: '#c00', x: 4 }, original[2]]);
  assert.deepEqual(shapeDiff(recolored), { content: [], presentation: 2 });
  assert.equal(layerBlocker(layer({ mode: 'shape' }), recolored, () => true), null);
  const edited = file([original[0], { type: 'text', text: '99 items', fill: '#111' }]);
  assert.deepEqual(shapeDiff(edited).content, ['text "24 items" -> text "99 items"', 'removed image /a.png']);
  assert.match(layerBlocker(layer({ mode: 'shape' }), edited, () => true)!, /^layer lay-1 content-changed \(text "24 items" -> text "99 items"; removed image/);
  assert.equal(layerBlocker(layer({ mode: 'shape', evidence: 'routes/a/evidence/verify.json' }), edited, () => true), null);
  assert.match(layerBlocker(layer({ mode: 'shape', evidence: 'missing.json' }), edited, () => false)!, /content-changed/);
  assert.equal(layerBlocker(layer({ mode: 'shape', confirmed: 'illustrative number' }), edited, () => false), null);
});

test('morph.swap is true or false', () => {
  const stage = [{ ...scenes[0], stage: { background: '#111' } }];
  const put = (swap: unknown) => validateLayers([layer({ id: 'a' }), layer({ id: 'b', morph: { from: 'a', start: 1, end: 2, swap } } as never)], stage).join('\n');
  assert.equal(put(true), '');
  assert.match(put('yes'), /b: morph.swap must be true or false/);
  const align = (v: unknown) => validateLayers([layer({ id: 'a' }), layer({ id: 'b', morph: { from: 'a', start: 1, end: 2, align: v } } as never)], stage).join('\n');
  assert.equal(align('bottom'), '');
  assert.match(align('left'), /b: morph.align must be top or bottom/);
});

test('piece options: shadow, order, delay, crop, reveal and blur', () => {
  const ok = layer({ shadow: 'studio', order: 2, delay: 0.3, background: '#fff', radius: 14, crop: { top: 60, left: -12 }, revealFrom: 'left',
    keyframes: [{ t: 1, blur: 12, reveal: 0 }, { t: 2, ease: 'cinematic' }, { t: 3, x: 5, ease: 'smooth' }] } as never);
  assert.deepEqual(validateLayers([ok], scenes), []);
  const e = validateLayers([layer({ shadow: 'big', order: 'x', delay: 4, background: 'url(x)', radius: -1, crop: { top: 'x' }, revealFrom: 'middle', keyframes: [{ t: 1, blur: -1, reveal: 2 }, { t: 2 }] } as never)], scenes).join('\n');
  for (const m of ['shadow', 'order', 'delay', 'background', 'radius', 'crop', 'revealFrom', 'blur', 'reveal must']) assert.ok(e.includes(`lay-1: ${m}`), `${m}\n${e}`);
});

test('scroll is a number of app pixels, and hide names an element and its second', () => {
  const put = (o: object) => validateLayers([layer(o as never)], scenes).join('\n');
  assert.equal(put({ hide: [{ source: '#a', until: 2 }], keyframes: [{ t: 1, scroll: 0 }, { t: 2, scroll: 40 }] }), '');
  assert.match(put({ keyframes: [{ t: 1, scroll: 'x' }] }), /lay-1: scroll/);
  for (const hide of ['#a', [{ source: ' ', until: 2 }], [{ source: '#a' }], [{ source: '#a', until: 9 }], [null]]) assert.match(put({ hide }), /lay-1: hide/, JSON.stringify(hide));
});

test('hold, morph, width and fade belong to stage scenes and stay inside them', () => {
  const staged = [{ ...scenes[0], stage: { background: '#111' } }, { ...scenes[0], id: 'sc-02', start: 5, end: 9, stage: { background: '#111' } }];
  const a = layer({ id: 'a', hold: 2 }), b = layer({ id: 'b', width: 300, fade: 0.4, morph: { from: 'a', start: 2, end: 3, ease: 'cinematic' } });
  assert.deepEqual(validateLayers([a, b], staged), []);
  const bad = (l: Partial<Layer>, more: Layer[] = [], sc = staged) => validateLayers([a, layer({ id: 'b', ...l }), ...more], sc).join('\n');
  assert.match(validateLayers([a, b], scenes).join('\n'), /a: hold needs a scene with a stage[^]*b: morph needs a scene with a stage/);
  assert.match(bad({ hold: 7 }), /b: hold/);
  assert.match(bad({ width: 0 }), /b: width/);
  assert.match(bad({ fade: 2 }), /b: fade/);
  assert.match(bad({ morph: { from: 'zz', start: 2, end: 3 } }), /b: morph.from/);
  assert.match(bad({ morph: { from: 'b', start: 2, end: 3 } }), /b: morph.from/);
  assert.match(bad({ morph: { from: 'a', start: 3, end: 3 } }), /b: morph.start/);
  assert.match(bad({ morph: { from: 'a', start: 2, end: 3, ease: 'smooth' } }), /b: morph.ease/);
  assert.match(bad({ morph: { from: 'a', start: 2, end: 3 } }, [layer({ id: 'c', morph: { from: 'a', start: 3, end: 4 } })]), /c: a already turns into b/);
  assert.match(bad({ morph: { from: 'a', start: 2, end: 3 } }, [layer({ id: 'c', morph: { from: 'b', start: 2.5, end: 4 } })]), /c: morph.start.*b/);
});
