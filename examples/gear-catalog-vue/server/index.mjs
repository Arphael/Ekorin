// Local API for gear-catalog-vue (doc 01 §1.4). Node 24, no dependencies.
import { createServer } from 'node:http';
import { createSelection, filterGear, loadState, saveState } from './store.mjs';

const PORT = Number(process.env.API_PORT || 8787);
const state = loadState();

function send(res, status, body) {
  res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body));
}

const MAX_BODY = 1 << 20;

// Other sites open in the browser can reach this port: only local names, and writes only as JSON (which a page
// of another site cannot send without permission).
function refusal(req) {
  if (!/^(localhost|127\.0\.0\.1)(:\d+)?$/i.test(req.headers.host ?? '')) return [403, 'local requests only'];
  if (!['GET', 'HEAD'].includes(req.method) && !/^application\/json\b/i.test(req.headers['content-type'] ?? '')) return [415, 'send application/json'];
  return null;
}

async function readJson(req) {
  let raw = '';
  for await (const chunk of req) if (raw.length <= MAX_BODY) raw += chunk;
  if (raw.length > MAX_BODY) return undefined;
  try { return JSON.parse(raw || 'null'); } catch { return undefined; }
}

async function handle(req, res) {
  const url = new URL(req.url, 'http://localhost');
  const parts = url.pathname.split('/').filter(Boolean); // ['api', resource, id?]
  if (parts[0] !== 'api') return send(res, 404, { error: 'not found' });
  const [, resource, id] = parts;

  if (req.method === 'GET' && resource === 'categories' && !id) return send(res, 200, state.categories);
  if (req.method === 'GET' && resource === 'gear' && !id) {
    return send(res, 200, filterGear(state.gear, Object.fromEntries(url.searchParams)));
  }
  if (req.method === 'GET' && resource === 'gear') {
    const item = state.gear.find((g) => g.id === id);
    return item ? send(res, 200, item) : send(res, 404, { error: 'gear not found' });
  }
  if (req.method === 'GET' && resource === 'selections' && id) {
    const sel = state.selections.find((s) => s.id === id);
    return sel ? send(res, 200, sel) : send(res, 404, { error: 'selection not found' });
  }
  if (req.method === 'POST' && resource === 'selections' && !id) {
    const body = await readJson(req);
    if (body === undefined) return send(res, 400, { error: 'invalid JSON' });
    const result = createSelection(state, body);
    if (result.error) return send(res, 400, result);
    saveState(state);
    return send(res, 201, result);
  }
  send(res, 404, { error: 'not found' });
}

const server = createServer((req, res) => {
  const no = refusal(req);
  if (no) return send(res, no[0], { error: no[1] });
  handle(req, res).catch(() => { if (!res.headersSent) send(res, 400, { error: 'bad request' }); });
});

server.listen(PORT, '127.0.0.1', () => console.log(`gear-catalog API on http://127.0.0.1:${PORT}`));
