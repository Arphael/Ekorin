import { test } from 'node:test';
import assert from 'node:assert/strict';
import { composeTimeline, validateTimeline, type Timeline } from './timeline.ts';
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
