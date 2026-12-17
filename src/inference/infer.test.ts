import { test } from 'node:test';
import assert from 'node:assert/strict';
import { scanSource, draftContract, refineWithTraffic } from './infer.ts';
import type { Seed } from '../simulator/simulator.ts';

const GEAR_API = `
async function request<T>(path: string, init?: RequestInit): Promise<T> { return (await fetch(path, init)).json(); }
export function getCategories() {
  return request('/api/categories');
}
export function searchGear(query) {
  const params = new URLSearchParams();
  if (query.q.trim()) params.set('q', query.q.trim());
  if (query.categories.length) params.set('category', query.categories.join(','));
  const qs = params.toString();
  return request(\`/api/gear\${qs ? \`?\${qs}\` : ''}\`);
}
export function getGear(id: string) {
  return request(\`/api/gear/\${encodeURIComponent(id)}\`);
}
export function saveSelection(name, lines) {
  return request('/api/selections', {
    method: 'POST',
    body: JSON.stringify({ name, lines }),
  });
}
export function compareGear(ids: string[]) {
  return request(\`/api/compare?ids=\${ids.map(encodeURIComponent).join(',')}\`);
}
`;

const SCHEDULE_API = `
const put = (body: unknown): RequestInit => ({ method: 'PUT', headers: {}, body: JSON.stringify(body) });
export const getStudent = (id: string) => request<Student>(\`/api/students/\${encodeURIComponent(id)}\`);
export const putStudent = (s: Student) => request<Student>(\`/api/students/\${encodeURIComponent(s.id)}\`, put(s));
export const suggest = (subjects: string[]) =>
  request('/api/suggestions', { method: 'POST', body: JSON.stringify({ subjects }) });
`;

const key = (c: { method: string; path: string }) => `${c.method} ${c.path}`;

test('scan finds literal and template paths, methods, query and body keys', () => {
  const calls = scanSource([{ file: 'src/api.ts', text: GEAR_API }]);
  assert.deepEqual(calls.map(key), ['GET /categories', 'GET /gear', 'GET /gear/:id', 'POST /selections', 'GET /compare']);
  const search = calls[1];
  assert.deepEqual(search.query, [{ name: 'q', list: false }, { name: 'category', list: true }]);
  assert.deepEqual(calls[3].bodyKeys, ['name', 'lines']);
  assert.deepEqual(calls[4].query, [{ name: 'ids', list: true }]);
  assert.equal(calls[0].site, 'src/api.ts:4');
});

test('scan resolves methods from helpers and marks opaque bodies', () => {
  const calls = scanSource([{ file: 'api.ts', text: SCHEDULE_API }]);
  assert.deepEqual(calls.map(key), ['GET /students/:id', 'PUT /students/:id', 'POST /suggestions']);
  assert.equal(calls[1].bodyKeys, null);
  assert.deepEqual(calls[2].bodyKeys, ['subjects']);
});

test('scan merges duplicate calls and ignores imports', () => {
  const calls = scanSource([
    { file: 'a.ts', text: `import { x } from '../api';\nfetch('/api/items');` },
    { file: 'b.ts', text: `fetch("/api/items?page=2")` },
  ]);
  assert.deepEqual(calls.map(key), ['GET /items']);
  assert.deepEqual(calls[0].query, [{ name: 'page', list: false }]);
});

const seed: Seed = {
  collections: {
    categories: [{ id: 'lenses', name: 'Lenses' }],
    gear: [{ id: 'g-1', name: 'Lens', category: 'lenses', pricePerDay: 38, available: true }],
    selections: [],
    subjects: [{ code: 'MAT-101', name: 'Calculus' }],
    students: [{ id: 'A01-1', name: 'Mara' }],
  },
};

test('draft picks effects from the seed and flags what needs review', () => {
  const calls = [
    ...scanSource([{ file: 'api.ts', text: GEAR_API }]),
    ...scanSource([{ file: 'api2.ts', text: SCHEDULE_API }]),
    { method: 'GET', path: '/subjects', query: [], bodyKeys: null, site: 'x' },
  ];
  const { contract, review } = draftContract(calls, seed, { sourceCommit: 'abc' });
  const kinds = Object.fromEntries(contract.endpoints.map((e) => [key(e), e.effect.kind]));
  assert.deepEqual(kinds, {
    'GET /categories': 'list', 'GET /gear': 'list', 'GET /gear/:id': 'get', 'POST /selections': 'create',
    'GET /compare': 'fixed', 'GET /students/:id': 'get', 'PUT /students/:id': 'upsert', 'POST /suggestions': 'fixed',
    'GET /subjects': 'list',
  });
  assert.equal(contract.source, 'inferred');
  assert.equal(contract.approved, false);
  assert.equal(contract.sourceCommit, 'abc');
  const search = contract.endpoints.find((e) => key(e) === 'GET /gear')!;
  assert.deepEqual(search.effect.kind === 'list' && search.effect.filter, [
    { param: 'q', op: 'contains', fields: ['name'] },
    { param: 'category', op: 'in', field: 'category', split: ',' },
  ]);
  const subjects = contract.endpoints.find((e) => key(e) === 'GET /subjects')!;
  assert.equal('key' in subjects.effect && subjects.effect.key, 'code');
  const compare = contract.endpoints.find((e) => key(e) === 'GET /compare')!;
  assert.deepEqual(compare.request?.query, ['ids']);
  assert.ok(review.some((r) => /GET \/compare.*fixed/.test(r)));
  assert.ok(review.some((r) => /POST \/selections.*id format/.test(r)));
  assert.ok(review.some((r) => /PUT \/students\/:id.*body/.test(r)));
  assert.ok(review.some((r) => /PUT \/students\/:id.*server rules/.test(r)));
  assert.ok(!review.some((r) => /GET \/gear.*server rules/.test(r)));
});

test('filter rules: max/min prefixes, booleans, numbers, plural ids, unknown params', () => {
  const calls = [{ method: 'GET', path: '/gear', bodyKeys: null, site: 'x', query: [
    { name: 'maxPrice', list: false }, { name: 'available', list: false },
    { name: 'ids', list: true }, { name: 'color', list: false },
  ] }];
  const { contract, review } = draftContract(calls, seed);
  const e = contract.endpoints[0];
  assert.deepEqual(e.effect.kind === 'list' && e.effect.filter, [
    { param: 'maxPrice', op: 'lte', field: 'pricePerDay', type: 'number' },
    { param: 'available', op: 'eq', field: 'available', type: 'boolean' },
    { param: 'ids', op: 'in', field: 'id', split: ',' },
  ]);
  assert.deepEqual(e.request?.query, ['color']);
  assert.ok(review.some((r) => /color/.test(r)));
});

test('literal paths are ordered before parameter paths', () => {
  const calls = [
    { method: 'GET', path: '/gear/:id', query: [], bodyKeys: null, site: 'x' },
    { method: 'GET', path: '/gear/compare', query: [], bodyKeys: null, site: 'x' },
  ];
  assert.deepEqual(draftContract(calls, seed).contract.endpoints.map((e) => e.path), ['/gear/compare', '/gear/:id']);
});

test('traffic adds bodies and endpoints the scan missed', () => {
  const calls = scanSource([{ file: 'api2.ts', text: SCHEDULE_API }]);
  const draft = draftContract(calls, seed);
  const contract = draft.contract;
  assert.ok(draft.review.some((r) => /PUT \/students\/:id.*body shape/.test(r)));
  const { contract: refined, review } = refineWithTraffic(contract, [
    { method: 'PUT', url: 'http://localhost:5174/api/students/A01-9', body: { id: 'A01-9', name: 'Theo' } },
    { method: 'GET', url: '/api/students/A01-9' },
    { method: 'GET', url: '/api/rooms/r-12?floor=2' },
    { method: 'GET', url: '/src/main.ts' },
  ], draft.review);
  assert.ok(!review.some((r) => /PUT \/students\/:id.*body shape/.test(r)));
  assert.ok(review.some((r) => /PUT \/students\/:id.*server rules/.test(r)));
  const put = refined.endpoints.find((e) => key(e) === 'PUT /students/:id')!;
  assert.deepEqual(put.request?.example, { id: 'A01-9', name: 'Theo' });
  const rooms = refined.endpoints.find((e) => e.path === '/rooms/:id')!;
  assert.equal(rooms.effect.kind, 'fixed');
  assert.deepEqual(rooms.request?.query, ['floor']);
  assert.ok(review.some((r) => /GET \/rooms\/:id.*not found by the scan/.test(r)));
  assert.equal(contract.endpoints.find((e) => key(e) === 'PUT /students/:id')!.request?.example, undefined);
});
