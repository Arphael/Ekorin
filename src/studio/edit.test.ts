import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Timeline } from '../compose/timeline.ts';
import { applyAll } from './core.ts';
import { blocks, duplicateScene, insertBlock, liftLayer, moveScene } from './edit.ts';

const tl = (): Timeline => ({
  schema: 'ekorin.timeline/1',
  video: { width: 1080, height: 1920, fps: 30, duration: 8 },
  projection: { viewport: [540, 960], scale: 2 },
  scenes: [
    { id: 'intro', kind: 'free', start: 0, end: 2 },
    { id: 'sc-01', kind: 'product', start: 2, end: 8, route: 'route-a', fromStep: 'all' },
  ],
  tracks: {
    camera: [{ id: 'cam-01', t: 0, x: 0.5, y: 0.5, zoom: 1, ease: 'linear' }, { id: 'cam-02', t: 4, x: 0.5, y: 0.3, zoom: 1.5, ease: 'inOutCubic' }],
    cursor: [{ id: 'cur-01', t: 3, target: '[data-testid="search"]' }, { id: 'cur-02', t: 3.6, click: true, action: 'act-01' }],
    actions: [{ id: 'act-01', t: 3.6, step: 'routes/route-a/steps.json#search' }],
    captions: [{ id: 'cap-01', start: 0.5, end: 1.5, text: 'Hello' }, { id: 'cap-02', start: 4, end: 6, text: 'Search' }],
    audio: [{ id: 'aud-01', src: '../audio/music.mp3', start: 0, in: 0, out: 8 }],
    layers: [{ id: 'lay-01', scene: 'sc-01', source: '.card', mode: 'live', keyframes: [{ t: 5 }, { t: 6, scale: 1.2 }] }],
  },
});
const run = (t: Timeline, ops: ReturnType<typeof moveScene>) => applyAll(t, ops).timeline;

test('blocks: each scene owns its time up to the next scene, with the elements that start there', () => {
  const b = blocks(tl());
  assert.deepEqual(b.map((x) => [x.scene.id, x.start, x.end]), [['intro', 0, 2], ['sc-01', 2, 8]]);
  assert.deepEqual(b[0].ids, ['cam-01', 'cap-01']);
  assert.deepEqual(b[1].ids, ['cam-02', 'cur-01', 'cur-02', 'act-01', 'cap-02', 'lay-01']);
});

test('moveScene: blocks change order, their elements move with them, audio keeps film time', () => {
  const t = run(tl(), moveScene(tl(), 'sc-01', 0));
  assert.deepEqual(t.scenes.map((s) => [s.id, s.start, s.end]), [['sc-01', 0, 6], ['intro', 6, 8]]);
  assert.equal(t.tracks.camera.find((k) => k.id === 'cam-02')!.t, 2);
  assert.equal(t.tracks.camera.find((k) => k.id === 'cam-01')!.t, 6);
  assert.deepEqual(t.tracks.actions[0].t, 1.6);
  assert.deepEqual(t.tracks.captions.map((c) => [c.id, c.start, c.end]), [['cap-01', 6.5, 7.5], ['cap-02', 2, 4]]);
  assert.deepEqual(t.tracks.layers![0].keyframes.map((k) => k.t), [3, 4]);
  assert.equal(t.tracks.audio[0].start, 0);
  assert.equal(t.video.duration, 8);
  assert.deepEqual(moveScene(tl(), 'intro', 0), []);
});

test('duplicateScene: a copy with new ids right after it; later time shifts and the film grows', () => {
  const t = run(tl(), duplicateScene(tl(), 'sc-01'));
  assert.deepEqual(t.scenes.map((s) => [s.id, s.start, s.end]), [['intro', 0, 2], ['sc-01', 2, 8], ['sc-02', 8, 14]]);
  assert.equal(t.video.duration, 14);
  assert.deepEqual(t.tracks.actions.map((a) => [a.id, a.t, a.step]), [['act-01', 3.6, 'routes/route-a/steps.json#search'], ['act-02', 9.6, 'routes/route-a/steps.json#search']]);
  assert.deepEqual(t.tracks.cursor.find((c) => c.t === 9.6), { id: 'cur-04', t: 9.6, click: true, action: 'act-02' });
  assert.deepEqual(t.tracks.layers!.map((l) => [l.id, l.scene, l.keyframes[0].t]), [['lay-01', 'sc-01', 5], ['lay-02', 'sc-02', 11]]);
  assert.throws(() => duplicateScene(tl(), 'intro'), /product/);
});

test('insertBlock: a fragment (another route, or a free scene) placed at a block boundary', () => {
  const fragment: Timeline = { ...tl(), video: { ...tl().video, duration: 3 }, scenes: [{ id: 'sc-01', kind: 'product', start: 0, end: 3, route: 'route-b', fromStep: 'open-list' }],
    tracks: { camera: [{ id: 'cam-01', t: 0, x: 0.5, y: 0.5, zoom: 1, ease: 'linear' }], cursor: [], actions: [{ id: 'act-01', t: 1.5, step: 'routes/route-b/steps.json#open-list' }], captions: [], audio: [] } };
  const t = run(tl(), insertBlock(tl(), fragment, 2));
  assert.deepEqual(t.scenes.map((s) => [s.id, s.start, s.end]), [['intro', 0, 2], ['sc-02', 2, 5], ['sc-01', 5, 11]]);
  assert.deepEqual(t.tracks.actions.map((a) => [a.id, a.t]), [['act-01', 6.6], ['act-02', 3.5]]);
  assert.deepEqual(t.tracks.camera.map((k) => [k.id, k.t]), [['cam-01', 0], ['cam-02', 7], ['cam-03', 2]]);
  assert.equal(t.video.duration, 11);
  assert.throws(() => insertBlock(tl(), fragment, 3), /boundary/);
});

test('liftLayer: a live layer of the product scene at the playhead, resting then rising', () => {
  const ops = liftLayer(tl(), '[data-testid="result-count"]', 3);
  const t = run(tl(), ops);
  assert.deepEqual(t.tracks.layers![1], { id: 'lay-02', scene: 'sc-01', source: '[data-testid="result-count"]', mode: 'live',
    keyframes: [{ t: 3, x: 0, y: 0, scale: 1, opacity: 1 }, { t: 3.6, x: 0, y: -40, scale: 1.15, opacity: 1, ease: 'outQuint' }] });
  assert.throws(() => liftLayer(tl(), '.x', 1), /product scene/);
});
