// Local API for weekly-schedule-react (doc 01 §2.5). Node 24, no dependencies.
import { createServer } from 'node:http';
import { loadState, putSchedule, putStudent, saveState } from './store.mjs';

const PORT = Number(process.env.API_PORT || 8788);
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
  const [api, resource, id] = url.pathname.split('/').filter(Boolean);
  if (api !== 'api') return send(res, 404, { error: 'not found' });

  if (req.method === 'GET' && resource === 'subjects' && !id) return send(res, 200, state.subjects);
  if (req.method === 'GET' && (resource === 'students' || resource === 'schedules') && id) {
    const item = state[resource][id];
    return item ? send(res, 200, item) : send(res, 404, { error: `${resource.slice(0, -1)} not found` });
  }
  if (req.method === 'PUT' && (resource === 'students' || resource === 'schedules') && id) {
    const body = await readJson(req);
    if (body === undefined) return send(res, 400, { error: 'invalid JSON' });
    const r = resource === 'students' ? putStudent(state, id, body) : putSchedule(state, id, body);
    if (r.status === 200) saveState(state);
    return send(res, r.status, r.body);
  }
  send(res, 404, { error: 'not found' });
}

const server = createServer((req, res) => {
  const no = refusal(req);
  if (no) return send(res, no[0], { error: no[1] });
  handle(req, res).catch(() => { if (!res.headersSent) send(res, 400, { error: 'bad request' }); });
});

server.listen(PORT, '127.0.0.1', () => console.log(`weekly-schedule API on http://127.0.0.1:${PORT}`));
