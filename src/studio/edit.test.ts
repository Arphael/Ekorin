import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Timeline } from '../compose/timeline.ts';
import { applyAll } from './core.ts';
import { validateTimeline } from '../compose/timeline.ts';
import { addTitle, appView, blocks, duplicateScene, insertBlock, liftLayer, lookOps, moveScene, poseOps, resizeScene, shiftOp, snapBox, titleOps, transitionOps } from './edit.ts';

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
  // The copy of a caption is proved by the copy of its action.
  const claimed = tl();
  claimed.tracks.captions.push({ id: 'cap-09', start: 4, end: 5, text: 'Found', proof: 'act-01' });
  const twice = run(claimed, duplicateScene(claimed, 'sc-01')).tracks;
  assert.deepEqual(twice.captions.filter((c) => c.text === 'Found').map((c) => c.proof), ['act-01', 'act-02']);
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
    keyframes: [{ t: 3, x: 0, y: 0, scale: 1, opacity: 1 }, { t: 5.4, x: 0, y: -24, scale: 1.08, opacity: 1, ease: 'cinematic' }] });
  assert.throws(() => liftLayer(tl(), '.x', 1), /product scene/);
});

// Two stage scenes joined by a dissolve; the second one has everything that is tied to a second of the film.
const film = (): Timeline => {
  const light = (a: number, b: number) => ({ color: 'rgba(0,0,255,.3)', size: 0.4, keyframes: [{ t: a, x: 0.2, y: 0.5 }, { t: b, x: 0.8, y: 0.5 }] });
  return { ...tl(), scenes: [
    { id: 'sc-01', kind: 'product', start: 0, end: 3, route: 'route-a', fromStep: 'all', stage: { background: '#111', light: light(0, 3) } },
    { id: 'sc-02', kind: 'product', start: 3, end: 8, route: 'route-a', fromStep: 'all', stage: { background: '#222', light: light(3, 8) }, transition: { type: 'dissolve', duration: 1 } },
  ], tracks: { ...tl().tracks, camera: [tl().tracks.camera[0]], cursor: [], actions: [{ id: 'act-01', t: 4, step: 'routes/route-a/steps.json#search' }], captions: [{ id: 'cap-01', start: 4, end: 6, text: 'Find it.' }], audio: [], layers: [
    { id: 'lay-01', scene: 'sc-02', source: '.card', mode: 'live', hold: 5, keyframes: [{ t: 3.5, x: 500, y: 900 }] },
    { id: 'lay-02', scene: 'sc-02', source: '.panel', mode: 'live', delay: 0.5, morph: { from: 'lay-01', start: 5, end: 6 }, keyframes: [{ t: 5.5, x: 500, y: 900 }, { t: 7, x: 600, y: 900, scale: 2 }] },
  ] } };
};
const steps = { 'route-a': { format: 'ekorin.steps/1', steps: [{ id: 'open', do: 'goto', value: '/' }, { id: 'all', expect: 'text', target: '#a', value: '1' }, { id: 'search', do: 'click', target: '#b' }] } } as never;
const valid = (t: Timeline) => assert.deepEqual(validateTimeline(t, steps), []);

test('moving or copying a scene moves its light, holds and morphs, and drops a transition left without its scene', () => {
  valid(film());
  const moved = run(film(), moveScene(film(), 'sc-02', 0));
  valid(moved);
  assert.equal(moved.scenes[0].transition, undefined);
  assert.deepEqual((moved.scenes[0] as any).stage.light.keyframes.map((k: any) => k.t), [0, 5]);
  assert.deepEqual([moved.tracks.layers![0].hold, moved.tracks.layers![1].morph], [2, { from: 'lay-01', start: 2, end: 3 }]);
  const twice = run(film(), duplicateScene(film(), 'sc-02'));
  valid(twice);
  assert.deepEqual(twice.tracks.layers!.at(-1)!.morph, { from: 'lay-03', start: 10, end: 11 });
  assert.deepEqual((shiftOp('layers', film().tracks.layers![1] as never, 1) as any).set.morph, { from: 'lay-01', start: 6, end: 7 });
});

test('resizeScene: what follows shifts, the light stretches, and a scene keeps room for its contents', () => {
  const longer = run(film(), resizeScene(film(), 'sc-01', 5));
  valid(longer);
  assert.deepEqual(longer.scenes.map((s) => [s.start, s.end]), [[0, 5], [5, 10]]);
  assert.deepEqual((longer.scenes[0] as any).stage.light.keyframes.map((k: any) => k.t), [0, 5]);
  assert.deepEqual([longer.video.duration, longer.tracks.layers![0].hold], [10, 7]);
  assert.throws(() => resizeScene(film(), 'sc-02', 3), /lay-02 .*4\.5 s/);
  valid(run(film(), resizeScene(film(), 'sc-02', 4.5)));
  assert.throws(() => resizeScene(film(), 'sc-01', 0), /above 0/);
  assert.deepEqual(resizeScene(film(), 'sc-01', 3), []);
});

test('transitionOps: set, change and remove', () => {
  const none = run(film(), transitionOps('sc-02', undefined));
  assert.equal(none.scenes[1].transition, undefined);
  assert.deepEqual(run(none, transitionOps('sc-02', 0.8)).scenes[1].transition, { type: 'dissolve', duration: 0.8 });
});

test('poseOps: at a keyframe it edits that one, elsewhere the whole piece; titles move and grow', () => {
  const keys = (ops: ReturnType<typeof poseOps>) => run(film(), ops).tracks.layers![1].keyframes.map((k) => [k.x, k.y, k.scale]);
  assert.deepEqual(keys(poseOps(film(), 'lay-02', 7.5, { dx: 10, dy: -20 })), [[500, 900, undefined], [610, 880, 2]]); // 7 s and its delay
  assert.deepEqual(keys(poseOps(film(), 'lay-02', 6.5, { dx: 10, dy: -20 })), [[510, 880, undefined], [610, 880, 2]]);
  assert.deepEqual(keys(poseOps(film(), 'lay-02', 6.5, { dx: 0, dy: 0, k: 1.5 })), [[500, 900, 1.5], [600, 900, 3]]);
  // Without a stage x and y are offsets; under a zoomed camera a frame pixel is a smaller move.
  assert.deepEqual(run(tl(), poseOps(tl(), 'lay-01', 7, { dx: 15, dy: 0 })).tracks.layers![0].keyframes.map((k) => [k.x, k.y]), [[10, 0], [10, 0]]);
  const titled = run(film(), titleOps(film(), 'cap-01', true));
  const at = titled.tracks.captions[0];
  const next = run(titled, poseOps(titled, 'cap-01', 5, { dx: 108, dy: 192, k: 1.1 })).tracks.captions[0];
  assert.deepEqual([next.x, next.y, next.size], [at.x! + 0.1, at.y! + 0.1, Math.round(at.size! * 1.1 * 1e4) / 1e4].map((v) => Math.round(v * 1e4) / 1e4));
});

test('titles: added in the colors of the scene, and back to a plain caption', () => {
  const dark = run(film(), lookOps(film(), 'sc-02', 'dark')), light = run(film(), lookOps(film(), 'sc-02', 'light'));
  const color = (t: Timeline) => run(t, addTitle(t, 'cap-02', 6)).tracks.captions.at(-1)!.color;
  assert.notEqual(color(dark), color(light));
  const t = run(dark, addTitle(dark, 'cap-02', 6));
  valid(t);
  assert.equal(t.tracks.captions[1].end, 8);
  const short = run(film(), titleOps({ ...film() }, 'cap-01', true));
  valid(short);
  assert.deepEqual(run(short, titleOps(short, 'cap-01', false)).tracks.captions[0], film().tracks.captions[0]);
});

test('lookOps: a stage keeps the pieces where they were, and leaves only when nothing needs it', () => {
  const staged = run(tl(), lookOps(tl(), 'sc-01', 'dark'));
  assert.deepEqual(staged.tracks.layers![0].keyframes.map((k) => [k.t, k.x, k.y]), [[5, 540, 960], [6, 540, 960]]);
  assert.deepEqual((staged.scenes[1] as any).stage.light.keyframes.map((k: any) => k.t), [2, 8]);
  const back = run(staged, lookOps(staged, 'sc-01', null));
  assert.equal((back.scenes[1] as any).stage, undefined);
  assert.deepEqual(back.tracks.layers![0].keyframes.map((k) => [k.x, k.y]), [[0, 0], [0, 0]]);
  assert.throws(() => lookOps(film(), 'sc-02', null), /lay-01.*hold/);
  valid(run(film(), lookOps(film(), 'sc-01', null))); // the dissolve into sc-02 goes with it
  assert.throws(() => lookOps(tl(), 'intro', 'dark'), /product scene/);
});

test('liftLayer in a stage scene comes in slowly at the center; appView shows the app to choose from', () => {
  const t = run(film(), liftLayer(film(), '.x', 3.2));
  valid(t);
  assert.deepEqual(t.tracks.layers!.at(-1)!.keyframes.map((k) => [k.t, k.x, k.opacity]), [[3.2, 540, 0], [4.8, 540, 1]]);
  const view = appView(film(), 'sc-02');
  valid(view);
  assert.equal((view.scenes[1] as any).stage, undefined);
  assert.deepEqual(view.tracks.layers, []);
});

test('snapBox: a piece sticks to the center of the frame and to the safe box, only when it is close', () => {
  const frame = { width: 1000, height: 1000 }, safe = { left: 100, top: 100, right: 900, bottom: 700 };
  assert.deepEqual(snapBox({ x: 394, y: 106, w: 200, h: 50 }, frame, safe), { dx: 6, dy: -6, guides: { x: 500, y: 100 } });
  assert.deepEqual(snapBox({ x: 693, y: 300, w: 200, h: 50 }, frame, safe), { dx: 7, dy: 0, guides: { x: 900, y: null } });
  assert.deepEqual(snapBox({ x: 95, y: 300, w: 200, h: 50 }, frame, null), { dx: 0, dy: 0, guides: { x: null, y: null } });
});
