import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EASE, sample } from './runtime/motion.js';
import { keysOf, pose, same, settled } from './runtime/layers.js';

const speed = (kf: object[], t: number, h = 1e-4) => (sample(kf, ['x'], t + h).x - sample(kf, ['x'], t - h).x) / (2 * h);

test('cinematic starts and ends at rest, never goes back and is slow to settle', () => {
  assert.equal(EASE.cinematic(0), 0);
  assert.equal(EASE.cinematic(1), 1);
  let prev = 0;
  for (let p = 0.01; p <= 1; p += 0.01) { const v = EASE.cinematic(p); assert.ok(v >= prev && v <= 1, `${p}: ${v}`); prev = v; }
  assert.ok(EASE.cinematic(0.001) < 0.001);
  assert.ok(EASE.cinematic(0.5) > 0.7, 'most of the way by the middle');
});

test('smooth keeps the speed through a middle keyframe; the other eases stop at it', () => {
  const kf = (ease: string) => [{ t: 0, x: 0 }, { t: 1, x: 100, ease }, { t: 3, x: 500, ease }];
  const before = speed(kf('smooth'), 1 - 1e-3), after = speed(kf('smooth'), 1 + 1e-3);
  assert.ok(before > 50 && Math.abs(before - after) < 1, `${before} vs ${after}`);
  assert.ok(speed(kf('inOutCubic'), 1 - 1e-3) < 1);
  assert.ok(Math.abs(speed(kf('smooth'), 1e-3)) < 2 && Math.abs(speed(kf('smooth'), 3 - 1e-3)) < 2, 'at rest at both ends');
});

test('smooth never overshoots a turn or a hold', () => {
  const kf = [{ t: 0, x: 0 }, { t: 1, x: 100, ease: 'smooth' }, { t: 2, x: 100, ease: 'smooth' }, { t: 2.2, x: 20, ease: 'smooth' }, { t: 4, x: 60, ease: 'smooth' }];
  for (let t = 0; t <= 4; t += 0.01) { const { x } = sample(kf, ['x'], t); assert.ok(x >= 0 && x <= 100, `${t}: ${x}`); }
  assert.equal(sample(kf, ['x'], 1.5).x, 100);
  assert.equal(sample(kf, ['x'], 1).x, 100);
});

test('pose carries blur and reveal only when a layer uses them, and delay shifts every keyframe', () => {
  const layer = { delay: 0.5, keyframes: [{ t: 1, blur: 20, reveal: 0 }, { t: 2, blur: 0, reveal: 1, ease: 'linear' }] };
  const keys = keysOf(layer);
  assert.deepEqual(keys.map((k: { t: number }) => k.t), [1.5, 2.5]);
  assert.deepEqual(pose(keys, 2), { x: 0, y: 0, scale: 1, opacity: 1, blur: 10, reveal: 0.5 });
  assert.equal(settled(keys, 2), false);
  assert.equal(same({ t: 1, blur: 4 }, { t: 2 }), false);
  assert.equal(same({ t: 1, blur: 0, reveal: 1 }, { t: 2 }), true);
  assert.equal(keysOf({ keyframes: layer.keyframes }), layer.keyframes);
});
