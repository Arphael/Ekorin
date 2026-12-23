import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { connect } from 'node:net';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startCompositionServer } from './server.ts';

const ws = mkdtempSync(join(tmpdir(), 'ekorin-server-'));
mkdirSync(join(ws, 'composition'), { recursive: true });
mkdirSync(join(ws, 'routes', 'route-a'), { recursive: true });
writeFileSync(join(ws, 'composition', 'timeline.json'), '{"schema":"ekorin.timeline/1"}');
writeFileSync(join(ws, 'routes', 'route-a', 'steps.json'), '{"steps":[]}');
writeFileSync(join(ws, 'routes', 'route-a', 'notes.txt'), 'private');

// Fake dev server: an HTML page, a JSON file, and a WebSocket-like upgrade that answers "pong".
const dev = createServer((req, res) => {
  if (req.url === '/') res.writeHead(200, { 'content-type': 'text/html' }).end('<!doctype html><html><head><title>App</title></head><body>app</body></html>');
  else if (req.url === '/data.json') res.writeHead(200, { 'content-type': 'application/json' }).end(`{"host":"${req.headers.host}"}`);
  else if (req.url === '/cookie') res.writeHead(200).end(req.headers.cookie ?? 'none');
  else res.writeHead(404).end();
});
dev.on('upgrade', (req, socket) => { socket.end(`HTTP/1.1 101 Switching Protocols\r\n\r\npong ${req.headers.cookie}`); });
await new Promise<void>((r) => dev.listen(0, '127.0.0.1', () => r()));
const devUrl = `http://127.0.0.1:${(dev.address() as { port: number }).port}`;
const server = await startCompositionServer({ workspace: ws, devUrl });
after(async () => { await server.close(); dev.close(); rmSync(ws, { recursive: true, force: true }); });

test('HTML from the dev server gets the clock and the fetch shim first in <head>', async () => {
  const html = await (await fetch(`${server.url}/`)).text();
  assert.match(html, /<head><script src="\/__ekorin\/runtime\/clock\.js"><\/script><script src="\/__ekorin\/runtime\/shim\.js"><\/script><title>/);
});

test('other requests pass through with the dev server host', async () => {
  const r = await fetch(`${server.url}/data.json`);
  assert.equal(r.status, 200);
  assert.deepEqual(await r.json(), { host: new URL(devUrl).host });
  assert.equal((await fetch(`${server.url}/missing`)).status, 404);
});

test('upgrades are piped to the dev server', async () => {
  const { port } = new URL(server.url);
  const data = await new Promise<string>((resolve) => {
    const s = connect(Number(port), '127.0.0.1', () => s.write(`GET /hmr HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nCookie: ekorin_studio=key; app=1\r\n\r\n`));
    let buf = '';
    s.on('data', (d) => { buf += d; });
    s.on('end', () => resolve(buf));
  });
  assert.match(data, /101 Switching Protocols[\s\S]*pong app=1$/);
});

test('the Studio session cookie never reaches the app', async () => {
  const sent = async (cookie: string) => (await fetch(`${server.url}/cookie`, { headers: { cookie } })).text();
  assert.equal(await sent('a=1; ekorin_studio=key; b=2'), 'a=1; b=2');
  assert.equal(await sent('ekorin_studio=key'), 'none');
  assert.equal(await sent('my_ekorin_studio=1'), 'my_ekorin_studio=1');
});

test("Ekorin's own files are sent with nosniff; the app's headers stay as they are", async () => {
  for (const p of ['runtime/clock.js', 'simulator.js', 'composition/timeline.json', 'routes/route-a/steps.json', 'missing'])
    assert.equal((await fetch(`${server.url}/__ekorin/${p}`)).headers.get('x-content-type-options'), 'nosniff', p);
  assert.equal((await fetch(`${server.url}/data.json`)).headers.get('x-content-type-options'), null);
});

test('runtime files and the simulator are served as JavaScript', async () => {
  for (const f of ['clock.js', 'shim.js', 'runtime.js']) {
    const r = await fetch(`${server.url}/__ekorin/runtime/${f}`);
    assert.equal(r.status, 200, f);
    assert.match(r.headers.get('content-type') ?? '', /javascript/);
  }
  const js = await (await fetch(`${server.url}/__ekorin/simulator.js`)).text();
  const mod = await import(`data:text/javascript;base64,${Buffer.from(js).toString('base64')}`);
  const sim = mod.createSimulator({ format: 'ekorin.api-contract/1', baseUrl: '/api', endpoints: [
    { id: 'l', method: 'GET', path: '/x', effect: { kind: 'list', collection: 'x' } }] }, { collections: { x: [{ id: 1 }] } });
  assert.deepEqual(sim.handle({ method: 'GET', url: '/api/x' }).body, [{ id: 1 }]);
});

test('composition and route JSON come from the workspace, nothing else', async () => {
  assert.deepEqual(await (await fetch(`${server.url}/__ekorin/composition/timeline.json`)).json(), { schema: 'ekorin.timeline/1' });
  assert.deepEqual(await (await fetch(`${server.url}/__ekorin/routes/route-a/steps.json`)).json(), { steps: [] });
  assert.equal((await fetch(`${server.url}/__ekorin/routes/route-a/notes.txt`)).status, 404);
  assert.equal((await fetch(`${server.url}/__ekorin/composition/..%2F..%2Fbrief.md`)).status, 404);
  assert.equal((await fetch(`${server.url}/__ekorin/runtime/..%2Fserver.ts`)).status, 404);
});

test('safe-area.json: the area the checks use, from brief.md and the timeline video', async () => {
  writeFileSync(join(ws, 'composition', 'timeline.json'), '{"schema":"ekorin.timeline/1","video":{"width":1080,"height":1920}}');
  writeFileSync(join(ws, 'brief.md'), '---\nschema: ekorin.brief/1\nproject: x\ncampaign:\n  platforms: [tiktok]\nvideo:\n  safe_zone: auto\n---\n');
  const a = await (await fetch(`${server.url}/__ekorin/safe-area.json`)).json();
  assert.deepEqual([a.left, a.top, a.right, a.bottom].map(Math.round), [120, 240, 960, 1260]);
  assert.equal(a.exclude.length, 1);
  assert.match(a.sources[0], /TikTok/);
  assert.equal(a.width, 1080);
  writeFileSync(join(ws, 'brief.md'), '---\nschema: ekorin.brief/1\nproject: x\nvideo:\n  safe_zone: none\n---\n');
  assert.equal((await (await fetch(`${server.url}/__ekorin/safe-area.json`)).json()).preset, 'none');
  writeFileSync(join(ws, 'composition', 'timeline.json'), '{"schema":"ekorin.timeline/1"}');
});

test('DNS rebinding: requests for another Host are refused, local names are served', async () => {
  const { request } = await import('node:http');
  const status = (host: string) => new Promise<number>((ok, ko) => {
    const u = new URL(server.url);
    request({ hostname: u.hostname, port: u.port, path: '/__ekorin/composition/timeline.json', headers: { host } }, (r) => { r.resume(); ok(r.statusCode!); }).on('error', ko).end();
  });
  const port = new URL(server.url).port;
  assert.equal(await status(`evil.example:${port}`), 403);
  assert.equal(await status('evil.example'), 403);
  assert.equal(await status(`127.0.0.1:${port}`), 200);
  assert.equal(await status(`localhost:${port}`), 200);
});

test('a request that cannot be read answers 400 and the server goes on', async () => {
  const { port } = new URL(server.url);
  // By socket: fetch would normalize these paths.
  const status = (path: string) => new Promise<string>((resolve) => {
    const s = connect(Number(port), '127.0.0.1', () => s.write(`GET ${path} HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\nConnection: close\r\n\r\n`));
    let buf = '';
    s.setTimeout(2000, () => s.destroy());
    s.on('data', (d) => { buf += d; });
    s.on('close', () => resolve(buf.split('\r\n')[0]));
  });
  assert.equal(await status('/%zz'), 'HTTP/1.1 400 Bad Request');
  assert.equal(await status('//'), 'HTTP/1.1 400 Bad Request');
  assert.equal((await fetch(`${server.url}/data.json`)).status, 200);
});
