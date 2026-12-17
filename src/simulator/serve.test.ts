import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createSimulator, type Contract } from './simulator.ts';
import { serveSimulator } from './serve.ts';

const contract: Contract = {
  format: 'ekorin.api-contract/1', source: 'manual', sourceCommit: null, approved: false, approvedHash: null,
  baseUrl: '/api', seed: 'seed.json',
  endpoints: [
    { id: 'list', method: 'GET', path: '/items', effect: { kind: 'list', collection: 'items' } },
    { id: 'add', method: 'POST', path: '/items', effect: { kind: 'create', collection: 'items', idTemplate: 'i-{n}' },
      request: { example: { name: 'x' } } },
  ],
};

test('serves the simulator over HTTP and reports failures', async () => {
  const sim = createSimulator(contract, { collections: { items: [] } });
  const server = await serveSimulator(sim, 0);
  const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  try {
    const post = await fetch(`${base}/api/items`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"name":"a"}' });
    assert.equal(post.status, 201);
    assert.deepEqual(await (await fetch(`${base}/api/items`)).json(), [{ id: 'i-1', name: 'a' }]);
    assert.equal((await fetch(`${base}/api/other`)).status, 500);
    assert.equal((await fetch(`${base}/api/items`, { method: 'POST', body: 'not json' })).status, 500);
    assert.equal((await fetch(`${base}/elsewhere`)).status, 404);
    assert.deepEqual(sim.failures.map((f) => f.kind), ['unmatched-request', 'request-shape']);
  } finally {
    server.close();
  }
});
