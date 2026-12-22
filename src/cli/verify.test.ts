// ekorin verify end to end: gear route A extracted into a workspace, its dev server started from target/,
// API answered by the approved contract, steps.json run in Chromium, evidence written and committed.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { run } from './main.ts';
import { validateSteps } from './steps.ts';

const ROOT = resolve(import.meta.dirname, '..', '..');
const APP = join(ROOT, 'examples', 'gear-catalog-vue');
const work = mkdtempSync(join(tmpdir(), 'ekorin-verify-'));
const ws = join(work, 'ws');
const junction = join(ws, 'target', 'node_modules');
after(() => {
  if (process.platform === 'win32') spawnSync('cmd', ['/c', 'rmdir', junction]);
  else rmSync(junction, { force: true });
  rmSync(work, { recursive: true, force: true });
});

async function cli(...argv: string[]) {
  const out: string[] = [], err: string[] = [];
  const code = await run(argv, { cwd: ws, log: (s) => out.push(s), error: (s) => err.push(s) });
  return { code, out: out.join('\n'), err: err.join('\n') };
}
const git = (...args: string[]) => execFileSync('git', ['-C', ws, ...args], { encoding: 'utf8' }).trim();

const STEPS = {
  format: 'ekorin.steps/1',
  steps: [
    { id: 'open', do: 'goto', value: '/' },
    { id: 'all-items', expect: 'text', target: 'testid=result-count', value: '24 items' },
    { id: 'search-lens', do: 'fill', target: 'testid=search', value: 'lens' },
    { id: 'six-lenses', expect: 'text', target: 'testid=result-count', value: '6 items' },
    { id: 'look-count', do: 'scroll', target: 'testid=result-count' },
    { id: 'open-detail', do: 'click', target: 'testid=gear-g-007' },
    { id: 'detail', expect: 'contains', target: 'testid=detail-name', value: 'Otterlens' },
    { id: 'add', do: 'click', target: 'testid=add-to-selection' },
    { id: 'name', do: 'fill', target: 'testid=selection-name', value: 'Street kit' },
    { id: 'save', do: 'click', target: 'testid=save-selection' },
    { id: 'saved-url', expect: 'url', value: '/selections/sel-101$' },
    { id: 'reload', do: 'reload' },
    { id: 'still-saved', expect: 'text', target: 'testid=saved-name', value: 'Street kit' },
    { id: 'one-line', expect: 'count', target: '[data-testid^=saved-line-]', value: '1' },
  ],
};

test('validateSteps rejects unknown actions and missing targets', () => {
  assert.deepEqual(validateSteps(STEPS), []);
  assert.match(validateSteps({ format: 'x', steps: [] }).join(), /format/);
  assert.match(validateSteps({ format: 'ekorin.steps/1', steps: [{ id: 'a', do: 'hover', target: 'x' }] }).join(), /unknown action/);
  assert.match(validateSteps({ format: 'ekorin.steps/1', steps: [{ id: 'a', do: 'click' }] }).join(), /needs a target/);
  assert.match(validateSteps({ format: 'ekorin.steps/1', steps: [{ id: 'a', do: 'scroll' }] }).join(), /needs a target/);
  assert.match(validateSteps({ format: 'ekorin.steps/1', steps: [{ id: 'a', do: 'goto', value: '/' }, { id: 'a', do: 'reload' }] }).join(), /duplicate/);
});

test('verify passes route A on the simulated API and records evidence', async () => {
  execFileSync('node', [join(ROOT, 'scripts', 'export-example.mjs'), 'gear-catalog-vue', join(work, 'repo'), '--route', 'a']);
  assert.equal((await run(['init', 'verify-test', '--dir', ws], { cwd: work, log() {}, error() {} })), 0);
  assert.equal((await cli('source', join(work, 'repo'), 'route-a/v1.0', '--dev-command', 'npx vite')).code, 0);
  // Stands in for `ekorin install`: reuse the example's installed dependencies.
  if (process.platform === 'win32') spawnSync('cmd', ['/c', 'mklink', '/J', junction, join(APP, 'node_modules')]);
  else execFileSync('ln', ['-s', join(APP, 'node_modules'), junction]);

  const route = join(ws, 'routes', 'route-a');
  mkdirSync(route, { recursive: true });
  for (const f of ['api-contract.json', 'seed.json']) cpSync(join(APP, 'contracts', 'route-a', 'v1.0', f), join(route, f));
  writeFileSync(join(route, 'steps.json'), JSON.stringify(STEPS, null, 2));
  assert.equal((await cli('contract', 'approve', 'route-a')).code, 0);

  const ok = await cli('verify', 'route-a');
  assert.equal(ok.code, 0, ok.out + ok.err);
  const evidence = JSON.parse(readFileSync(join(route, 'evidence', 'verify.json'), 'utf8'));
  assert.equal(evidence.ok, true);
  assert.equal(evidence.simulated, true);
  assert.equal(evidence.steps.length, STEPS.steps.length);
  assert.deepEqual(evidence.simulatorFailures, []);
  for (const s of evidence.steps) assert.ok(existsSync(join(route, 'evidence', s.screenshot)), s.screenshot);
  assert.equal(git('log', '-1', '--format=%s'), 'verify route-a: pass');

  // A wrong expectation fails the step, skips the rest and fails the command.
  STEPS.steps[3].value = '7 items';
  writeFileSync(join(route, 'steps.json'), JSON.stringify(STEPS, null, 2));
  const bad = await cli('verify', 'route-a');
  assert.equal(bad.code, 1);
  const failed = JSON.parse(readFileSync(join(route, 'evidence', 'verify.json'), 'utf8'));
  assert.equal(failed.ok, false);
  assert.equal(failed.steps[3].ok, false);
  assert.match(failed.steps[3].error, /7 items/);
  assert.equal(failed.steps[4].status, 'skipped');
  assert.equal(git('log', '-1', '--format=%s'), 'verify route-a: fail');

  // The dev server is gone after each run.
  await assert.rejects(fetch('http://localhost:5173'));
});
