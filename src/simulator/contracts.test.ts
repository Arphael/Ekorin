// The reference contracts in examples/<app>/contracts (doc 04 §9) are valid, and a v1.0 contract
// rejects the request body its route sends in v1.1 (doc 04 §8.3).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { createSimulator, validateContract } from './simulator.ts';

const EXAMPLES = resolve(import.meta.dirname, '..', '..', 'examples');
const load = (app: string, route: string, version: string) => {
  const dir = join(EXAMPLES, app, 'contracts', route, version);
  const contract = JSON.parse(readFileSync(join(dir, 'api-contract.json'), 'utf8'));
  return createSimulator(contract, JSON.parse(readFileSync(join(dir, contract.seed), 'utf8')));
};

for (const app of ['gear-catalog-vue', 'weekly-schedule-react'])
  for (const route of ['route-a', 'route-b', 'route-c'])
    for (const version of ['v1.0', 'v1.1'])
      test(`${app} ${route}/${version} is valid`, () => {
        const c = JSON.parse(readFileSync(join(EXAMPLES, app, 'contracts', route, version, 'api-contract.json'), 'utf8'));
        assert.deepEqual(validateContract(c), []);
      });

test('gear route A: days in the POST body is a v1.1 change', () => {
  const body = { name: 'Kit', lines: [{ gearId: 'g-007', quantity: 2 }], days: 3 };
  const post = { method: 'POST', url: '/api/selections', body };
  assert.equal(load('gear-catalog-vue', 'route-a', 'v1.0').handle(post).failure?.kind, 'request-shape');
  assert.equal(load('gear-catalog-vue', 'route-a', 'v1.1').handle(post).status, 201);
});

test('schedule route B: avoidEarly is a v1.1 change', () => {
  const post = { method: 'POST', url: '/api/suggestions', body: { subjects: ['MAT-101'], avoidEarly: true } };
  assert.equal(load('weekly-schedule-react', 'route-b', 'v1.0').handle(post).failure?.kind, 'request-shape');
  const r = load('weekly-schedule-react', 'route-b', 'v1.1').handle(post);
  assert.deepEqual((r.body as { choices: { group: string }[] }).choices.map((c) => c.group), ['A', 'C', 'A']);
});
