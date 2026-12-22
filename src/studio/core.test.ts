import { test } from 'node:test';
import assert from 'node:assert/strict';
import { apply, applyAll, describe, diffTimeline, History, merge, serialize, type Op } from './core.ts';
import { composeTimeline, validateTimeline, type Timeline } from '../compose/timeline.ts';
import type { Steps } from '../cli/steps.ts';

const steps: Steps = { format: 'ekorin.steps/1', steps: [
  { id: 'open', do: 'goto', value: '/' },
  { id: 'search', do: 'fill', target: 'testid=search', value: 'lens' },
  { id: 'detail', do: 'click', target: 'testid=gear-g-007' },
] };
const routes = { 'route-a': steps };
function base(): Timeline {
  const { timeline } = composeTimeline('route-a', steps, {});
  timeline.tracks.captions.push({ id: 'cap-1', start: 0.5, end: 2, text: 'Find any lens' }, { id: 'cap-2', start: 2.5, end: 4, text: 'Details' });
  timeline.tracks.camera.push({ id: 'cam-02', t: 3.2, x: 0.4, y: 0.3, zoom: 1.5, ease: 'inOutCubic' });
  return timeline;
}

test('every operation has an inverse that restores the timeline exactly', () => {
  const tl = base();
  const ops: Op[] = [
    { op: 'update', id: 'cap-1', set: { text: 'Any lens, fast', important: true } },
    { op: 'update', id: 'cap-2', set: {}, unset: ['text'] },
    { op: 'update', id: '@video', set: { fps: 25 } },
    { op: 'add', collection: 'captions', element: { id: 'cap-3', start: 4, end: 4.5, text: 'New' }, index: 0 },
    { op: 'remove', id: 'cam-02' },
  ];
  for (const op of ops) {
    const r = apply(tl, op);
    assert.notEqual(serialize(r.timeline), serialize(tl), op.op);
    assert.equal(serialize(apply(r.timeline, r.inverse).timeline), serialize(tl), `${op.op} ${JSON.stringify(op)}`);
  }
  const all = applyAll(tl, ops);
  assert.equal(serialize(applyAll(all.timeline, all.inverse).timeline), serialize(tl));
  assert.equal(all.timeline.tracks.captions[0].id, 'cap-3');
  assert.equal(tl.tracks.captions[0].text, 'Find any lens', 'the input is never mutated');
  assert.throws(() => apply(tl, { op: 'add', collection: 'captions', element: { id: 'cap-1' } }), /already exists/);
  assert.throws(() => apply(tl, { op: 'update', id: 'cap-1', set: { id: 'x' } }), /id cannot change/);
  assert.throws(() => apply(tl, { op: 'remove', id: 'nope' }), /no element nope/);
});

test('history: undo/redo, one step per edit, invalid edits are not applied', () => {
  const h = new History(base(), (tl) => validateTimeline(tl, routes));
  assert.deepEqual(h.edit([{ op: 'update', id: 'cap-1', set: { text: 'A' } }, { op: 'update', id: 'cap-2', set: { text: 'B' } }]), []);
  assert.deepEqual(h.edit([{ op: 'update', id: 'cap-1', set: { end: 0.1 } }]), ['cap-1: start/end must be ordered and inside the video']);
  assert.equal(h.timeline.tracks.captions[0].end, 2);
  h.undo();
  assert.deepEqual(h.timeline.tracks.captions.map((c) => c.text), ['Find any lens', 'Details']);
  assert.equal(h.canRedo, true);
  h.redo();
  assert.deepEqual(h.timeline.tracks.captions.map((c) => c.text), ['A', 'B']);
  h.undo();
  h.edit([{ op: 'remove', id: 'cap-2' }]);
  assert.equal(h.canRedo, false, 'a new edit drops the redo stack');
});

test('serialize: sorted keys, one element per line in tracks, byte-stable round trip', () => {
  const text = serialize(base());
  assert.equal(serialize(JSON.parse(text)), text);
  assert.match(text, /^\{\n {2}"projection": \{/);
  assert.match(text, /\n {4}"captions": \[\n {6}\{"end":2,"id":"cap-1","start":0.5,"text":"Find any lens"\},\n/);
  assert.match(text, /"scenes": \[\n {4}\{"end":/);
  assert.match(text, /"audio": \[\]/);
});

test('diffTimeline gives the ops by id, and applying them reaches the other timeline', () => {
  const a = base();
  const b = applyAll(a, [
    { op: 'update', id: 'cap-1', set: { text: 'Fast' } },
    { op: 'update', id: 'cam-02', set: { t: 3.6 } },
    { op: 'remove', id: 'cap-2' },
    { op: 'add', collection: 'captions', element: { id: 'cap-3', start: 1, end: 2, text: 'Hi' } },
    { op: 'update', id: '@video', set: { duration: 6 } },
  ]).timeline;
  const ops = diffTimeline(a, b);
  assert.deepEqual(ops.map((o) => [o.op, o.op === 'add' ? o.element.id : o.id]),
    [['update', '@video'], ['update', 'cam-02'], ['remove', 'cap-2'], ['update', 'cap-1'], ['add', 'cap-3']]);
  assert.equal(serialize(applyAll(a, ops).timeline), serialize(b));
  assert.deepEqual(diffTimeline(a, JSON.parse(serialize(a))), []);
  const reordered = structuredClone(a); reordered.tracks.captions.reverse();
  assert.deepEqual(diffTimeline(a, reordered), [], 'order alone is not a change');
  assert.equal(describe('studio', a, b), 'studio: edit @video duration 5→6; move cam-02 3.2s→3.6s; remove cap-2; edit cap-1 text "Find any lens"→"Fast"; add cap-3');
});

test('merge: the other side applies by id; both changing one id differently is a conflict that keeps mine', () => {
  const b = base();
  const mine = applyAll(b, [{ op: 'update', id: 'cap-1', set: { text: 'Mine' } }, { op: 'update', id: 'cam-02', set: { zoom: 2 } }]).timeline;
  const theirs = applyAll(b, [
    { op: 'update', id: 'cap-2', set: { text: 'Agent' } },                 // only theirs: applied
    { op: 'update', id: 'cam-02', set: { zoom: 2 } },                      // same result on both: no conflict
    { op: 'update', id: 'cap-1', set: { text: 'Agent cap-1' } },           // both, different: conflict
    { op: 'add', collection: 'captions', element: { id: 'cap-9', start: 1, end: 2, text: 'New' } },
  ]).timeline;
  const r = merge(b, mine, theirs);
  assert.deepEqual(r.timeline.tracks.captions.map((c) => [c.id, c.text]), [['cap-1', 'Mine'], ['cap-2', 'Agent'], ['cap-9', 'New']]);
  assert.deepEqual(r.conflicts.map((c) => c.id), ['cap-1']);
  assert.equal((r.conflicts[0].theirs as { text: string }).text, 'Agent cap-1');
  assert.equal((r.conflicts[0].base as { text: string }).text, 'Find any lens');

  const removed = applyAll(b, [{ op: 'remove', id: 'cap-2' }]).timeline;
  const edited = applyAll(b, [{ op: 'update', id: 'cap-2', set: { text: 'x' } }]).timeline;
  assert.deepEqual(merge(b, removed, edited).conflicts.map((c) => [c.id, c.mine]), [['cap-2', 'removed']]);
  assert.deepEqual(merge(b, edited, removed).conflicts.map((c) => [c.id, c.theirs]), [['cap-2', 'removed']]);
});

test('describe names a changed list or object without writing it out', () => {
  const layer = (x: number) => ({ scenes: [], video: {}, projection: {}, tracks: { layers: [{ id: 'lay-01', keyframes: [{ t: 0, x }] }] } }) as never;
  assert.equal(describe('studio', layer(1), layer(2)), 'studio: edit lay-01 keyframes');
});
