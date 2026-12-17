// Local API for weekly-schedule-react (doc 01 §2.5). Node 24, no dependencies.
import { createServer } from 'node:http';
import { loadState, putSchedule, putStudent, saveState } from './store.mjs';

const PORT = Number(process.env.API_PORT || 8788);
const state = loadState();

function send(res, status, body) {
  res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body));
}

async function readJson(req) {
  let raw = '';
  for await (const chunk of req) raw += chunk;
  try { return JSON.parse(raw || 'null'); } catch { return undefined; }
}

const server = createServer(async (req, res) => {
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
});

server.listen(PORT, '127.0.0.1', () => console.log(`weekly-schedule API on http://127.0.0.1:${PORT}`));
