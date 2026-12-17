import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createSimulator, validateContract, type Contract, type Seed } from './simulator.ts';
import { contractHash, isApproved } from './hash.ts';

const seed: Seed = {
  collections: {
    gear: [
      { id: 'g-1', name: 'Corvex 35mm Lens', category: 'lenses', pricePerDay: 38, available: true },
      { id: 'g-2', name: 'Corvex 85mm Lens', category: 'lenses', pricePerDay: 70, available: true },
      { id: 'g-3', name: 'Halvar C4 Body', category: 'cameras', pricePerDay: 180, available: false },
    ],
    selections: [],
    schedules: [{ id: 's-1', studentId: 'A-1', choices: [] }],
  },
};

const contract: Contract = {
  format: 'ekorin.api-contract/1',
  source: 'manual',
  sourceCommit: null,
  approved: false,
  approvedHash: null,
  baseUrl: '/api',
  seed: 'seed.json',
  endpoints: [
    { id: 'compare', method: 'GET', path: '/compare',
      effect: { kind: 'list', collection: 'gear', filter: [{ param: 'ids', op: 'in', field: 'id', split: ',' }] },
      response: { status: 200, body: '{ items }' },
      cases: [{ id: 'too-few', when: { query: { ids: 'g-1' } }, response: { status: 400, example: { error: 'pick 2-3 items' } } }] },
    { id: 'search', method: 'GET', path: '/gear',
      effect: { kind: 'list', collection: 'gear', sort: { by: 'name' }, filter: [
        { param: 'q', op: 'contains', fields: ['name'] },
        { param: 'category', op: 'in', field: 'category', split: ',' },
        { param: 'maxPrice', op: 'lte', field: 'pricePerDay', type: 'number' },
        { param: 'available', op: 'eq', field: 'available', type: 'boolean' },
      ] } },
    { id: 'get-gear', method: 'GET', path: '/gear/:id', effect: { kind: 'get', collection: 'gear' } },
    { id: 'save', method: 'POST', path: '/selections',
      effect: { kind: 'create', collection: 'selections', idTemplate: 'sel-{n}', idStart: 101 },
      request: { example: { name: 'Kit', lines: [{ gearId: 'g-1', quantity: 1 }] } },
      response: { status: 201, body: '{ id }' } },
    { id: 'get-selection', method: 'GET', path: '/selections/:id', effect: { kind: 'get', collection: 'selections' } },
    { id: 'get-schedule', method: 'GET', path: '/schedules/:id', effect: { kind: 'get', collection: 'schedules' } },
    { id: 'put-schedule', method: 'PUT', path: '/schedules/:id', effect: { kind: 'upsert', collection: 'schedules' },
      request: { example: { studentId: 'A-1', choices: [{ subjectId: 'MAT', groupId: 'MAT-A' }] } },
      cases: [{ id: 'clash', when: { body: { choices: [{ groupId: 'PHY-B' }] } },
        response: { status: 409, example: { error: 'clash', conflicts: ['MAT-A / PHY-B'] } } }] },
    { id: 'patch-schedule', method: 'PATCH', path: '/schedules/:id', effect: { kind: 'patch', collection: 'schedules' },
      request: { example: { studentId: 'A-1' } } },
    { id: 'del-schedule', method: 'DELETE', path: '/schedules/:id', effect: { kind: 'delete', collection: 'schedules' } },
    { id: 'suggest', method: 'POST', path: '/suggestions', effect: { kind: 'fixed' },
      request: { example: { avoidEarly: true } },
      response: { status: 200, example: { suggestion: ['PHY-C'] } } },
  ],
};

const sim = () => createSimulator(contract, seed);
const get = (s: ReturnType<typeof sim>, url: string) => s.handle({ method: 'GET', url });

test('list applies every present filter and the sort', () => {
  const r = get(sim(), '/api/gear?category=lenses&available=true&maxPrice=60');
  assert.equal(r.status, 200);
  assert.deepEqual((r.body as { id: string }[]).map((g) => g.id), ['g-1']);
});

test('contains is case-insensitive and empty params are skipped', () => {
  const r = get(sim(), '/api/gear?q=LENS&maxPrice=');
  assert.deepEqual((r.body as { id: string }[]).map((g) => g.id), ['g-1', 'g-2']);
});

test('absolute URLs on any origin match by path', () => {
  assert.equal(get(sim(), 'http://localhost:5173/api/gear/g-3').status, 200);
});

test('undeclared query parameter fails as unmatched-query', () => {
  const r = get(sim(), '/api/gear?color=red');
  assert.equal(r.status, 500);
  assert.equal(r.failure?.kind, 'unmatched-query');
});

test('list can be wrapped and literal paths win over parameters', () => {
  const r = get(sim(), '/api/compare?ids=g-1,g-2');
  assert.deepEqual(r.body, { items: [seed.collections.gear[0], seed.collections.gear[1]] });
});

test('cases match before the effect', () => {
  const r = get(sim(), '/api/compare?ids=g-1');
  assert.equal(r.status, 400);
  assert.deepEqual(r.body, { error: 'pick 2-3 items' });
});

test('get returns 404 for a missing record', () => {
  assert.equal(get(sim(), '/api/gear/nope').status, 404);
});

test('create generates deterministic ids and a reload returns what was written', () => {
  const s = sim();
  const body = { name: 'Street', lines: [{ gearId: 'g-1', quantity: 2 }] };
  const a = s.handle({ method: 'POST', url: '/api/selections', body });
  const b = s.handle({ method: 'POST', url: '/api/selections', body });
  assert.equal(a.status, 201);
  assert.deepEqual(a.body, { id: 'sel-101' });
  assert.deepEqual(b.body, { id: 'sel-102' });
  assert.deepEqual(get(s, '/api/selections/sel-101').body, { id: 'sel-101', ...body });
});

test('seed is not mutated across simulators', () => {
  const s = sim();
  s.handle({ method: 'POST', url: '/api/selections', body: { name: 'x', lines: [] } });
  assert.equal(seed.collections.selections.length, 0);
  assert.equal(get(sim(), '/api/selections/sel-101').status, 404);
});

test('body shape mismatch fails as request-shape (extra key)', () => {
  const r = sim().handle({ method: 'POST', url: '/api/selections', body: { name: 'x', lines: [], days: 3 } });
  assert.equal(r.failure?.kind, 'request-shape');
});

test('body shape mismatch fails as request-shape (wrong type in array element)', () => {
  const r = sim().handle({ method: 'POST', url: '/api/selections', body: { name: 'x', lines: [{ gearId: 'g-1', quantity: '2' }] } });
  assert.equal(r.failure?.kind, 'request-shape');
});

test('upsert stores under the path key; array subset case returns 409 without writing', () => {
  const s = sim();
  const clash = s.handle({ method: 'PUT', url: '/api/schedules/s-1',
    body: { studentId: 'A-1', choices: [{ subjectId: 'MAT', groupId: 'MAT-A' }, { subjectId: 'PHY', groupId: 'PHY-B' }] } });
  assert.equal(clash.status, 409);
  assert.deepEqual(get(s, '/api/schedules/s-1').body, { id: 's-1', studentId: 'A-1', choices: [] });
  const ok = s.handle({ method: 'PUT', url: '/api/schedules/s-2', body: { studentId: 'A-2', choices: [] } });
  assert.equal(ok.status, 200);
  assert.deepEqual(get(s, '/api/schedules/s-2').body, { id: 's-2', studentId: 'A-2', choices: [] });
});

test('patch merges, delete removes with 204', () => {
  const s = sim();
  assert.deepEqual(s.handle({ method: 'PATCH', url: '/api/schedules/s-1', body: { studentId: 'B-9' } }).body,
    { id: 's-1', studentId: 'B-9', choices: [] });
  assert.equal(s.handle({ method: 'PATCH', url: '/api/schedules/zz', body: { studentId: 'B' } }).status, 404);
  assert.equal(s.handle({ method: 'DELETE', url: '/api/schedules/s-1' }).status, 204);
  assert.equal(get(s, '/api/schedules/s-1').status, 404);
});

test('request.query declares accepted parameters without filters', () => {
  const c = { ...contract, endpoints: [{ id: 'f', method: 'GET', path: '/x', effect: { kind: 'fixed' as const },
    request: { query: ['ids'] }, response: { example: { ok: true } } }] };
  assert.deepEqual(createSimulator(c, seed).handle({ method: 'GET', url: '/api/x?ids=1' }).body, { ok: true });
  assert.equal(createSimulator(c, seed).handle({ method: 'GET', url: '/api/x?other=1' }).failure?.kind, 'unmatched-query');
});

test('fixed returns the example and changes nothing', () => {
  const r = sim().handle({ method: 'POST', url: '/api/suggestions', body: { avoidEarly: false } });
  assert.deepEqual(r.body, { suggestion: ['PHY-C'] });
});

test('unmatched request under baseUrl fails and is recorded; outside baseUrl passes through', () => {
  const s = sim();
  const r = s.handle({ method: 'GET', url: '/api/kits' });
  assert.equal(r.failure?.kind, 'unmatched-request');
  assert.deepEqual(s.failures.map((f) => f.kind), ['unmatched-request']);
  assert.equal(s.handle({ method: 'GET', url: '/src/main.ts' }).passthrough, true);
  assert.equal(s.handle({ method: 'GET', url: '/apiary' }).passthrough, true);
  assert.deepEqual(s.requests, [{ method: 'GET', url: '/api/kits' }]);
});

test('validateContract rejects unknown format and ambiguous endpoints', () => {
  assert.deepEqual(validateContract(contract), []);
  assert.match(validateContract({ ...contract, format: 'x' }).join(), /format/);
  const dup = { ...contract, endpoints: [...contract.endpoints, { id: 'dup', method: 'GET', path: '/gear/:slug', effect: { kind: 'fixed' as const } }] };
  assert.match(validateContract(dup).join(), /ambiguous/);
  const sameId = { ...contract, endpoints: [...contract.endpoints, { ...contract.endpoints[0] }] };
  assert.match(validateContract(sameId).join(), /duplicate id/);
});

test('approval holds only while the hash matches', () => {
  const h = contractHash(contract, seed);
  assert.equal(h, contractHash({ ...contract, approved: true, approvedHash: 'other' }, seed));
  const approved = { ...contract, approved: true, approvedHash: h };
  assert.equal(isApproved(approved, seed), true);
  assert.equal(isApproved({ ...approved, baseUrl: '/v2' }, seed), false);
  assert.equal(isApproved(approved, { collections: {} }), false);
  assert.equal(isApproved({ ...contract, approvedHash: h }, seed), false);
});

test('createSimulator refuses an invalid contract', () => {
  assert.throws(() => createSimulator({ ...contract, format: 'x' }, seed), /format/);
});
