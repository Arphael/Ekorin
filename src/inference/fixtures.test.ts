// Doc 04 §10.3: the contract inferred from each exported tag's source matches the reference
// contract by method, path and effect kind, and list endpoints get the same filters.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { scanSource, draftContract } from './infer.ts';
import { validateContract, type Endpoint } from '../simulator/simulator.ts';

const ROOT = resolve(import.meta.dirname, '..', '..');
const work = mkdtempSync(join(tmpdir(), 'ekorin-infer-'));
after(() => rmSync(work, { recursive: true, force: true }));

const git = (dir: string, ...args: string[]) => execFileSync('git', ['-C', dir, ...args], { encoding: 'utf8', maxBuffer: 1 << 26 });
const shape = (e: Endpoint) => ({
  endpoint: `${e.method} ${e.path}`,
  kind: e.effect.kind,
  filter: e.effect.kind === 'list' ? (e.effect.filter ?? []) : [],
});

for (const app of ['gear-catalog-vue', 'weekly-schedule-react']) {
  const dir = join(work, app);
  execFileSync('node', [join(ROOT, 'scripts', 'export-example.mjs'), app, dir]);
  for (const route of ['route-a', 'route-b', 'route-c'])
    for (const version of ['v1.0', 'v1.1'])
      test(`${app} ${route}/${version}: inferred contract matches the reference`, () => {
        const tag = `${route}/${version}`;
        const files = git(dir, 'ls-tree', '-r', '--name-only', tag, 'src').split('\n')
          .filter((f) => /\.(ts|tsx|js|jsx|vue)$/.test(f) && !/\.test\./.test(f))
          .map((file) => ({ file, text: git(dir, 'show', `${tag}:${file}`) }));
        const ref = join(ROOT, 'examples', app, 'contracts', route, version);
        const expected = JSON.parse(readFileSync(join(ref, 'api-contract.json'), 'utf8'));
        const seed = JSON.parse(readFileSync(join(ref, 'seed.json'), 'utf8'));
        const { contract } = draftContract(scanSource(files), seed);
        assert.deepEqual(validateContract(contract), []);
        const sort = (xs: ReturnType<typeof shape>[]) => xs.sort((a, b) => a.endpoint.localeCompare(b.endpoint));
        assert.deepEqual(sort(contract.endpoints.map(shape)), sort(expected.endpoints.map(shape)));
      });
}
