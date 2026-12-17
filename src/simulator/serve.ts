// HTTP front for the simulator, so a dev server proxy (and Playwright's request fixture) reach it.
// CLI: node serve.ts <api-contract.json> <port> [failures.json] [requests.json]  (failures are rewritten after every request,
// because a dev-server runner may kill the process without a signal handler running)
import { createServer, type Server } from 'node:http';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { createSimulator } from './simulator.ts';

type Simulator = ReturnType<typeof createSimulator>;

export function serveSimulator(sim: Simulator, port: number, after?: () => void): Promise<Server> {
  const server = createServer(async (req, res) => {
    let raw = '';
    for await (const chunk of req) raw += chunk;
    let body: unknown;
    try { body = raw ? JSON.parse(raw) : undefined; } catch { body = raw; }
    const r = sim.handle({ method: req.method ?? 'GET', url: req.url ?? '/', body });
    after?.();
    if (r.passthrough) { res.writeHead(404).end(); return; }
    if (r.delayMs) await new Promise((ok) => setTimeout(ok, r.delayMs));
    if (r.body === undefined) { res.writeHead(r.status).end(); return; }
    res.writeHead(r.status, { 'content-type': 'application/json' }).end(JSON.stringify(r.body));
  });
  return new Promise((ok) => server.listen(port, '127.0.0.1', () => ok(server)));
}

if (process.argv[1] && import.meta.filename === process.argv[1]) {
  const [file, port, report, traffic] = process.argv.slice(2);
  const contract = JSON.parse(readFileSync(file, 'utf8'));
  const seed = JSON.parse(readFileSync(join(dirname(file), contract.seed), 'utf8'));
  const sim = createSimulator(contract, seed);
  const write = () => {
    if (report) writeFileSync(report, JSON.stringify(sim.failures, null, 2));
    if (traffic) writeFileSync(traffic, JSON.stringify(sim.requests, null, 2));
  };
  write();
  await serveSimulator(sim, Number(port), write);
  console.log(`ekorin simulator on http://127.0.0.1:${port} (${file})`);
}
