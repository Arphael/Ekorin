// The example APIs answer their own app only: other sites open in the browser can neither write nor stop them.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { cpSync, mkdtempSync, rmSync } from 'node:fs';
import { createServer, request } from 'node:http';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const EXAMPLES = resolve(import.meta.dirname, '..', '..', 'examples');
const CASES = [
  { name: 'gear-catalog-vue', read: '/api/categories', method: 'POST', write: '/api/selections' },
  { name: 'weekly-schedule-react', read: '/api/subjects', method: 'PUT', write: '/api/students/x' },
];

for (const c of CASES) test(`${c.name}: the API refuses other hosts and bodies that are not JSON, and survives bad requests`, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'ekorin-api-'));
  for (const d of ['server', 'seed', 'src']) cpSync(join(EXAMPLES, c.name, d), join(dir, d), { recursive: true, filter: (p) => !p.includes('.data') });
  const free = createServer().listen(0, '127.0.0.1');
  await once(free, 'listening');
  const { port } = free.address() as { port: number };
  await new Promise((r) => free.close(r));
  const child = spawn(process.execPath, [join(dir, 'server', 'index.mjs')], { env: { ...process.env, API_PORT: String(port) }, stdio: ['ignore', 'pipe', 'ignore'] });
  const status = (method: string, path: string, headers: Record<string, string> = {}, body = '') => new Promise<number>((ok) => {
    const q = request({ host: '127.0.0.1', port, method, path, headers }, (r) => { r.resume(); ok(r.statusCode!); });
    q.on('error', () => ok(0));
    q.end(body);
  });
  try {
    await once(child.stdout!, 'data');
    const json = { 'content-type': 'application/json' };
    assert.equal(await status('GET', c.read), 200);
    assert.equal(await status('GET', c.read, { host: 'localhost:5173' }), 200, 'through the dev server');
    assert.equal(await status('GET', c.read, { host: `evil.example:${port}` }), 403);
    assert.equal(await status(c.method, c.write, { 'content-type': 'text/plain' }, '{}'), 415);
    assert.equal(await status(c.method, c.write, json, '{'), 400);
    assert.equal(await status(c.method, c.write, json, JSON.stringify('x'.repeat(2 << 20))), 400, 'too large');
    assert.equal(await status('GET', '//'), 400);
    assert.equal(await status('GET', c.read), 200, 'still running');
  } finally {
    if (child.exitCode === null) { child.kill(); await once(child, 'exit'); }
    rmSync(dir, { recursive: true, force: true });
  }
});
