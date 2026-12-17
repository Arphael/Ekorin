// Run: node --test scripts/export-example.test.mjs
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

const SCRIPT = join(import.meta.dirname, 'export-example.mjs');
const git = (dir, ...args) => spawnSync('git', ['-C', dir, ...args], { encoding: 'utf8' }).stdout.trim();
const run = (...args) => spawnSync(process.execPath, [SCRIPT, ...args], { encoding: 'utf8' });

function withDir(fn) {
  const dir = mkdtempSync(join(tmpdir(), 'ekorin-export-'));
  try { fn(join(dir, 'out')); } finally { rmSync(dir, { recursive: true, force: true }); }
}

for (const name of ['gear-catalog-vue', 'weekly-schedule-react']) {
  test(`${name}: all routes -> 3 branches, 6 tags, main = route-a/v1.0`, () => withDir((out) => {
    const r = run(name, out);
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(git(out, 'branch', '--format=%(refname:short)').split('\n').sort(), ['main', 'route-a', 'route-b', 'route-c']);
    assert.deepEqual(git(out, 'tag').split('\n').sort(),
      ['route-a/v1.0', 'route-a/v1.1', 'route-b/v1.0', 'route-b/v1.1', 'route-c/v1.0', 'route-c/v1.1']);
    assert.equal(git(out, 'rev-parse', 'main'), git(out, 'rev-parse', 'route-a/v1.0^{commit}'));
    for (const r of ['a', 'b', 'c']) assert.equal(git(out, 'rev-parse', `route-${r}`), git(out, 'rev-parse', `route-${r}/v1.1^{commit}`));
    assert.equal(git(out, 'rev-parse', '--abbrev-ref', 'HEAD'), 'main');
    assert.deepEqual([...new Set(git(out, 'log', '--all', '--format=%an <%ae>').split('\n'))], ['ekorin-examples <examples@ekorin.invalid>']);
    assert.equal(existsSync(join(out, 'history')), false);
    assert.equal(existsSync(join(out, 'node_modules')), false);
    assert.equal(git(out, 'status', '--porcelain'), '');
  }));
}

test('the export is reproducible: same commit ids on every run', () => withDir((out) => {
  assert.equal(run('gear-catalog-vue', out).status, 0);
  const first = git(out, 'rev-parse', 'route-c');
  rmSync(out, { recursive: true, force: true });
  assert.equal(run('gear-catalog-vue', out).status, 0);
  assert.equal(git(out, 'rev-parse', 'route-c'), first);
}));

test('--route b exports only route B', () => withDir((out) => {
  assert.equal(run('weekly-schedule-react', out, '--route', 'b').status, 0);
  assert.deepEqual(git(out, 'tag').split('\n').sort(), ['route-b/v1.0', 'route-b/v1.1']);
  assert.match(readFileSync(join(out, 'README.md'), 'utf8'), /^# weekly-schedule-react/);
}));

test('rejects an unknown app, a bad route and a non-empty target', () => withDir((out) => {
  assert.notEqual(run('nope', out).status, 0);
  assert.notEqual(run('gear-catalog-vue', out, '--route', 'd').status, 0);
  assert.equal(run('gear-catalog-vue', out).status, 0);
  const again = run('gear-catalog-vue', out);
  assert.notEqual(again.status, 0);
  assert.match(again.stderr, /not empty/);
}));
