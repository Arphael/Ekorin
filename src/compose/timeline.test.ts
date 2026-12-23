import { test } from 'node:test';
import assert from 'node:assert/strict';
import { composeTimeline, usesAssets, validateTimeline, type Timeline } from './timeline.ts';
import type { Steps } from '../cli/steps.ts';

const steps: Steps = {
  format: 'ekorin.steps/1',
  steps: [
    { id: 'open', do: 'goto', value: '/' },
    { id: 'count', expect: 'text', target: 'testid=result-count', value: '24 items' },
    { id: 'search', do: 'fill', target: 'testid=search', value: 'lens' },
    { id: 'detail', do: 'click', target: 'testid=gear-g-007' },
    { id: 'reload', do: 'reload' },
  ],
};
const routes = { 'route-a': steps };

test('compose builds one product scene from the steps and the brief', () => {
  const { timeline, warnings } = composeTimeline('route-a', steps, { video: { format: '16:9', fps: 25 } });
  assert.deepEqual(timeline.video, { width: 1920, height: 1080, fps: 25, duration: 6.5 });
  assert.deepEqual(timeline.projection, { viewport: [960, 540], scale: 2 });
  assert.deepEqual(timeline.scenes, [{ id: 'sc-01', kind: 'product', start: 0, end: 6.5, route: 'route-a', fromStep: 'count' }]);
  assert.deepEqual(timeline.tracks.actions, [
    { id: 'act-01', t: 1.5, step: 'routes/route-a/steps.json#search' },
    { id: 'act-02', t: 3, step: 'routes/route-a/steps.json#detail' },
    { id: 'act-03', t: 4.5, step: 'routes/route-a/steps.json#reload' },
  ]);
  assert.deepEqual(timeline.tracks.cursor, [
    { id: 'cur-01', t: 0.9, target: '[data-testid="search"]' },
    { id: 'cur-02', t: 1.5, click: true, action: 'act-01' },
    { id: 'cur-03', t: 2.4, target: '[data-testid="gear-g-007"]' },
    { id: 'cur-04', t: 3, click: true, action: 'act-02' },
  ]);
  assert.equal(timeline.tracks.camera.length, 1);
  assert.deepEqual(timeline.tracks.captions, []);
  assert.deepEqual(warnings, []);
  assert.deepEqual(validateTimeline(timeline, routes), []);
});

test('free scenes have no route, hold no actions and no cursor targets', () => {
  const { timeline } = composeTimeline('route-a', steps, {});
  const tl = structuredClone(timeline) as Timeline;
  tl.video.duration = 8.5;
  tl.scenes.push({ id: 'outro', kind: 'free', start: 6.5, end: 8.5 });
  assert.deepEqual(validateTimeline(tl, routes), []);
  tl.scenes.push({ id: 'Bad_Id', kind: 'free', start: 8.5, end: 8.5 } as never);
  tl.tracks.cursor.push({ id: 'cur-09', t: 7, target: '#x' });
  tl.tracks.actions.push({ id: 'act-09', t: 7, step: 'routes/route-a/steps.json#reload' });
  const errors = validateTimeline(tl, routes);
  assert.ok(errors.includes('Bad_Id: a free scene id is its file name (lowercase letters, digits and dashes)'), errors.join('\n'));
  assert.ok(errors.includes('cur-09: the cursor points at the product, not inside the free scene outro'), errors.join('\n'));
  assert.ok(errors.includes('act-09: no scene of route-a at 7 s'), errors.join('\n'));
});

test('compose uses the brief resolution and duration, and warns when actions do not fit', () => {
  const { timeline, warnings } = composeTimeline('route-a', steps, { video: { format: '9:16', resolution: [720, 1280], duration_s: 4 } });
  assert.deepEqual(timeline.video, { width: 720, height: 1280, fps: 30, duration: 4 });
  assert.match(warnings.join(), /act-03 at 4.5 s is past the duration/);
  assert.match(validateTimeline(timeline, routes).join(), /act-03/);
});

test('compose defaults to 9:16 at 1080x1920 and needs a goto first', () => {
  assert.deepEqual(composeTimeline('route-a', steps, {}).timeline.video.width, 1080);
  assert.throws(() => composeTimeline('route-a', { ...steps, steps: steps.steps.slice(1) }, {}), /goto/);
});

const base = (): Timeline => composeTimeline('route-a', steps, {}).timeline;

test('validation catches structural errors', () => {
  const cases: [(t: Timeline) => void, RegExp][] = [
    [(t) => { t.schema = 'x'; }, /schema/],
    [(t) => { t.video.fps = 29; }, /video.fps/],
    [(t) => { t.projection.scale = 0; }, /projection.scale/],
    [(t) => { t.tracks.camera.push({ ...t.tracks.camera[0] }); }, /duplicate id cam-01/],
    [(t) => { t.tracks.camera[0].zoom = 0.5; }, /cam-01.*zoom/],
    [(t) => { t.tracks.camera[0].x = 1.5; }, /cam-01.*x/],
    [(t) => { t.tracks.camera[0].ease = 'bounce' as never; }, /cam-01.*ease/],
    [(t) => { t.scenes[0].route = 'nope'; }, /sc-01.*route nope/],
    [(t) => { t.scenes[0].fromStep = 'open'; }, /sc-01.*fromStep/],
    [(t) => { t.scenes[0].end = 99; }, /sc-01/],
    [(t) => { t.tracks.actions[0].step = 'routes/route-a/steps.json#count'; }, /act-01.*not a do step/],
    [(t) => { t.tracks.actions[0].step = 'routes/route-a/steps.json#missing'; }, /act-01.*missing/],
    [(t) => { t.tracks.actions[0].t = 3.5; }, /act-01.*order/],
    [(t) => { t.tracks.cursor[1].action = 'act-99'; }, /cur-02.*act-99/],
    [(t) => { t.tracks.captions.push({ id: 'cap-1', start: 2, end: 1, text: 'x' }); }, /cap-1/],
    [(t) => { t.tracks.captions.push({ id: 'cap-2', start: 0, end: 1, text: '' }); }, /cap-2.*text/],
  ];
  for (const [mutate, msg] of cases) {
    const t = base();
    mutate(t);
    assert.match(validateTimeline(t, routes).join('\n'), msg, String(msg));
  }
});

test('an action before its scene fromStep is rejected', () => {
  const t = base();
  t.scenes[0].fromStep = 'detail';
  assert.match(validateTimeline(t, routes).join(), /act-01.*before the scene starts/);
});

const errorsOf = (mutate: (t: any) => void) => { const t = base(); mutate(t); return validateTimeline(t, routes).join('\n'); };

test('a stage scene shows pieces on its own background', () => {
  const stage = { background: 'linear-gradient(#1b1d22, #0e0f12)', grain: 0.03,
    light: { color: 'rgba(92,128,255,.3)', size: 0.5, keyframes: [{ t: 0, x: 0.2, y: 0.5, opacity: 0 }, { t: 2, x: 0.8, y: 0.5, ease: 'smooth' }] } };
  assert.equal(errorsOf((t) => { t.scenes[0].stage = stage; }), '');
  assert.match(errorsOf((t) => { t.scenes[0].stage = {}; }), /sc-01: stage.background/);
  assert.match(errorsOf((t) => { t.scenes[0].stage = { background: 'url(https://x.test/a.png)' }; }), /sc-01: stage.background/);
  assert.match(errorsOf((t) => { t.scenes[0].stage = { ...stage, grain: 2 }; }), /sc-01: stage.grain/);
  assert.match(errorsOf((t) => { t.scenes[0].stage = { ...stage, light: { ...stage.light, keyframes: [{ t: 0, x: 0, y: 0, ease: 'bounce' }] } }; }), /sc-01: stage.light.*ease/);
  assert.match(errorsOf((t) => { t.scenes[0].stage = stage; t.projection.scale = 1; }), /sc-01: .*cover the frame/);
  assert.match(errorsOf((t) => { t.scenes[0].end = 3; t.tracks.actions = []; t.tracks.cursor = []; t.scenes.push({ id: 'outro', kind: 'free', start: 3, end: 4, stage }); }), /outro: a free scene has no stage/);
});

test('titles: position, size, entrance and exit are validated, and only titles have them', () => {
  const title = { id: 'ttl-1', start: 0, end: 3, text: 'Find it.', style: 'title', x: 0.5, y: 0.4, size: 0.12, align: 'center', enter: 0.8, exit: 0.6, motion: 'rise', weight: 600, color: '#f4f5f7' };
  const put = (o: object) => errorsOf((t) => { t.tracks.captions = [{ ...title, ...o }]; });
  assert.equal(put({}), '');
  assert.match(put({ x: undefined }), /ttl-1: x/);
  assert.match(put({ y: 1.2 }), /ttl-1: y/);
  assert.match(put({ size: 0 }), /ttl-1: size/);
  assert.match(put({ align: 'middle' }), /ttl-1: align/);
  assert.match(put({ motion: 'bounce' }), /ttl-1: motion/);
  assert.equal(put({ tracking: -0.02, drift: 0.02 }), '');
  assert.match(put({ tracking: 2 }), /ttl-1: tracking/);
  assert.match(put({ drift: 0.5 }), /ttl-1: drift/);
  assert.match(put({ enter: 2, exit: 2 }), /ttl-1: enter and exit/);
  assert.match(put({ color: 'red;x' }), /ttl-1: color/);
  assert.match(put({ style: 'top' }), /ttl-1: .*only for style title/);
});

test('fonts are workspace files with a license', () => {
  const font = { family: 'Inter', src: 'assets/inter-600.woff2', weight: 600, license: 'OFL-1.1' };
  const put = (o: object) => errorsOf((t) => { t.video.fonts = [{ ...font, ...o }]; });
  assert.equal(put({}), '');
  assert.equal(usesAssets(base()), false);
  assert.equal(usesAssets({ ...base(), video: { ...base().video, fonts: [font] } }), true);
  assert.match(put({ src: 'https://x.test/a.woff2' }), /video.fonts.*src/);
  assert.match(put({ src: 'assets/../x.woff2' }), /video.fonts.*src/);
  assert.match(put({ license: '' }), /video.fonts.*license/);
});

test('typing: only for fill, and done before the next action', () => {
  assert.equal(errorsOf((t) => { t.tracks.actions[0].type = 1.2; }), '');
  assert.match(errorsOf((t) => { t.tracks.actions[0].type = 1.6; }), /act-01: type/);
  assert.match(errorsOf((t) => { t.tracks.actions[0].type = 0; }), /act-01: type/);
  assert.match(errorsOf((t) => { t.tracks.actions[1].type = 0.5; }), /act-02: type.*fill/);
});

test('transitions: a previous scene that ends there, and a stage on both sides of two product scenes', () => {
  const stage = { background: '#111' };
  const two = (a: object, b: object) => errorsOf((t) => {
    t.tracks.actions = []; t.tracks.cursor = [];
    t.scenes = [{ ...t.scenes[0], end: 3, ...a }, { ...t.scenes[0], id: 'sc-02', start: 3, end: 6, transition: { type: 'dissolve', duration: 1 }, ...b }];
  });
  assert.equal(two({ stage }, { stage }), '');
  assert.match(two({}, { stage }), /sc-02: a transition between two product scenes needs a stage in both/);
  assert.match(two({ stage, end: 2.5 }, { stage }), /sc-02: a transition needs a scene that ends where this one starts/);
  assert.match(two({ stage }, { stage, transition: { type: 'dissolve', duration: 3 } }), /sc-02: transition.duration/);
  assert.match(two({ stage }, { stage, transition: { type: 'wipe', duration: 1 } }), /sc-02: transition.type/);
  assert.match(errorsOf((t) => { t.scenes[0].transition = { type: 'dissolve', duration: 1 }; }), /sc-01: a transition needs a scene/);
  assert.match(errorsOf((t) => {
    t.tracks.actions = []; t.tracks.cursor = [];
    t.scenes = [{ id: 'one', kind: 'free', start: 0, end: 3 }, { id: 'two', kind: 'free', start: 3, end: 6, transition: { type: 'dissolve', duration: 1 } }];
  }), /two: a transition between two free scenes is not supported/);
});

test('the proof of a caption is an action of the timeline', () => {
  const put = (proof: unknown) => errorsOf((t) => { t.tracks.captions = [{ id: 'cap', start: 1, end: 2, text: 'Saved', proof: proof as string }]; });
  assert.equal(put('act-01'), '');
  assert.match(put('act-99'), /cap: proof: action act-99 does not exist/);
});

test('a caption id and style are plain names: they go into the page', () => {
  const { timeline } = composeTimeline('route-a', steps, {});
  const errorsOf = (id: string, style?: string) => {
    const tl = structuredClone(timeline) as Timeline;
    tl.tracks.captions = [{ id, start: 0, end: 2, text: 'Hi', style }];
    return validateTimeline(tl, routes);
  };
  assert.deepEqual([...errorsOf('cap-1'), ...errorsOf('Cap_2', 'top wide')], []);
  assert.match(errorsOf('"><img src=x>')[0], /id: letters, digits, dashes and underscores/);
  assert.match(errorsOf('cap-1', 'top"><img src=x>')[0], /style: letters, digits/);
});
