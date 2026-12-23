// Ekorin's local server for preview and render (doc 02 §3, decision of 2026-12-16):
//   /__ekorin/runtime/*      composition runtime, clock and fetch shim (this folder's runtime/)
//   /__ekorin/simulator.js   src/simulator/simulator.ts with types stripped
//   /__ekorin/composition/*  the workspace's composition/ files
//   /__ekorin/assets/*       the workspace's assets/ (images of free scenes)
//   /__ekorin/routes/<r>/*.json  the workspace's route contracts, seeds and steps
//   /__ekorin/safe-area.json the safe area the checks use (brief.md + timeline video), for the preview overlay
//   anything else            proxied to the app's dev server (same origin as the composition); HTML
//                            responses get clock.js and shim.js before any of the app's scripts.
import { createServer, request, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { connect } from 'node:net';
import { readFile } from 'node:fs/promises';
import { stripTypeScriptTypes } from 'node:module';
import { extname, join, resolve, sep } from 'node:path';
import { parseBrief } from '../brief/brief.ts';
import { safeArea } from '../checks/checks.ts';

const RUNTIME = join(import.meta.dirname, 'runtime');
const SIMULATOR = resolve(import.meta.dirname, '..', 'simulator', 'simulator.ts');
const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2',
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif',
};
const INJECT = '<script src="/__ekorin/runtime/clock.js"></script><script src="/__ekorin/runtime/shim.js"></script>';

// Free scenes come with the workspace: they run nothing and load only from here, whatever validateScene missed.
const SCENE_CSP = "sandbox allow-same-origin; default-src 'none'; img-src 'self' data:; media-src 'self' data:; font-src 'self' data:; style-src 'self' 'unsafe-inline'";

export const STUDIO_COOKIE = 'ekorin_studio';
/** A Cookie header without the Studio session, which is not the app's business; undefined when nothing is left. */
const appCookies = (cookie = '') => cookie.split(/;\s*/).filter((c) => c && !c.startsWith(`${STUDIO_COOKIE}=`)).join('; ') || undefined;

export interface CompositionServer { url: string; port: number; close(): Promise<void> }
/** Extra routes served before the composition's (Ekorin Studio); true when the request was handled. */
export type ExtraRoutes = (req: IncomingMessage, res: import('node:http').ServerResponse, url: URL, origin: string) => Promise<boolean>;

/** A file inside `root`, or null when the path escapes it. */
function inside(root: string, rel: string): string | null {
  const file = resolve(root, rel);
  return file.startsWith(resolve(root) + sep) ? file : null;
}

async function sendFile(res: import('node:http').ServerResponse, file: string | null, headers: Record<string, string> = {}) {
  if (!file) { res.writeHead(404).end(); return; }
  try {
    const body = await readFile(file);
    res.writeHead(200, { 'content-type': MIME[extname(file)] ?? 'application/octet-stream', 'cache-control': 'no-store', ...headers }).end(body);
  } catch { res.writeHead(404).end(); }
}

/** Node's type stripping, without its one-time "experimental" warning on the user's terminal. */
function stripTypes(code: string): string {
  const emit = process.emitWarning;
  process.emitWarning = (() => {}) as typeof process.emitWarning;
  try { return stripTypeScriptTypes(code); } finally { process.emitWarning = emit; }
}

function injectHtml(html: string): string {
  const m = html.match(/<head[^>]*>/i);
  return m ? html.replace(m[0], m[0] + INJECT) : INJECT + html;
}

export async function startCompositionServer(opts: { workspace: string; devUrl: string; port?: number; extra?: ExtraRoutes }): Promise<CompositionServer> {
  const dev = new URL(opts.devUrl);
  let simulatorJs: string | null = null;

  // DNS rebinding guard: a page from another site that resolves its name to 127.0.0.1 sends its own
  // Host, so only the local names on our port are served.
  let localHosts = new Set<string>();
  const local = (req: IncomingMessage) => localHosts.has((req.headers.host ?? '').toLowerCase());

  const handle = async (req: IncomingMessage, res: ServerResponse) => {
    if (!local(req)) { res.writeHead(403).end(); return; }
    const url = new URL(req.url ?? '/', 'http://x');
    const path = decodeURIComponent(url.pathname);
    if (opts.extra && await opts.extra(req, res, url, `http://${req.headers.host}`)) return;
    if (path.startsWith('/__ekorin/')) res.setHeader('x-content-type-options', 'nosniff');
    if (path === '/__ekorin/simulator.js') {
      simulatorJs ??= stripTypes(await readFile(SIMULATOR, 'utf8'));
      res.writeHead(200, { 'content-type': MIME['.js'], 'cache-control': 'no-store' }).end(simulatorJs);
      return;
    }
    if (path === '/__ekorin/safe-area.json') {
      try {
        const { width, height } = JSON.parse(await readFile(join(opts.workspace, 'composition', 'timeline.json'), 'utf8')).video;
        const b = (parseBrief(await readFile(join(opts.workspace, 'brief.md'), 'utf8')).data ?? {}) as { campaign?: { platforms?: unknown }; video?: { safe_zone?: unknown } };
        const area = safeArea({ platforms: b.campaign?.platforms, safe_zone: b.video?.safe_zone }, width, height);
        res.writeHead(200, { 'content-type': MIME['.json'], 'cache-control': 'no-store' }).end(JSON.stringify({ ...area, width, height }));
      } catch { res.writeHead(404).end(); }
      return;
    }
    if (path.startsWith('/__ekorin/runtime/')) return sendFile(res, inside(RUNTIME, path.slice('/__ekorin/runtime/'.length)));
    if (path.startsWith('/__ekorin/composition/'))
      return sendFile(res, inside(join(opts.workspace, 'composition'), path.slice('/__ekorin/composition/'.length)),
        path.startsWith('/__ekorin/composition/scenes/') ? { 'content-security-policy': SCENE_CSP } : {});
    if (path.startsWith('/__ekorin/assets/')) return sendFile(res, inside(join(opts.workspace, 'assets'), path.slice('/__ekorin/assets/'.length)));
    const route = path.match(/^\/__ekorin\/routes\/([a-z0-9][a-z0-9-]*)\/([\w.-]+\.json)$/);
    if (route) return sendFile(res, inside(join(opts.workspace, 'routes', route[1]), route[2]));
    if (path.startsWith('/__ekorin/')) { res.writeHead(404).end(); return; }

    // Proxy to the dev server; ask for identity encoding so HTML can be rewritten.
    const { cookie, ...rest } = req.headers, kept = appCookies(cookie);
    const upstream = request({
      host: dev.hostname, port: dev.port, method: req.method, path: req.url,
      headers: { ...rest, ...(kept && { cookie: kept }), host: dev.host, 'accept-encoding': 'identity' },
    }, (up: IncomingMessage) => {
      const isHtml = /text\/html/.test(up.headers['content-type'] ?? '');
      if (!isHtml) { res.writeHead(up.statusCode ?? 502, up.headers); up.pipe(res); return; }
      const chunks: Buffer[] = [];
      up.on('data', (c) => chunks.push(c));
      up.on('end', () => {
        const body = injectHtml(Buffer.concat(chunks).toString('utf8'));
        const headers = { ...up.headers, 'cache-control': 'no-store' };
        delete headers['content-length']; delete headers['content-encoding']; delete headers.etag;
        res.writeHead(up.statusCode ?? 200, headers).end(body);
      });
    });
    upstream.on('error', () => { if (!res.headersSent) res.writeHead(502).end('dev server unreachable'); });
    req.pipe(upstream);
  };
  // Any page open in the browser can send a request here: one that fails must not end the process.
  const server: Server = createServer((req, res) => {
    handle(req, res).catch(() => { if (!res.headersSent) res.writeHead(400); res.end(); });
  });

  // WebSocket upgrades (the dev server's HMR client) are piped, with the same Host and Cookie changes.
  server.on('upgrade', (req, socket, head) => {
    if (!local(req)) { socket.destroy(); return; }
    const up = connect(Number(dev.port), dev.hostname, () => {
      const lines = [`${req.method} ${req.url} HTTP/${req.httpVersion}`];
      for (let i = 0; i < req.rawHeaders.length; i += 2) {
        const name = req.rawHeaders[i].toLowerCase();
        const value = name === 'host' ? dev.host : name === 'cookie' ? appCookies(req.rawHeaders[i + 1]) : req.rawHeaders[i + 1];
        if (value !== undefined) lines.push(`${req.rawHeaders[i]}: ${value}`);
      }
      up.write(lines.join('\r\n') + '\r\n\r\n');
      if (head.length) up.write(head);
      up.pipe(socket); socket.pipe(up);
    });
    up.on('error', () => socket.destroy());
    socket.on('error', () => up.destroy());
  });

  await new Promise<void>((r, reject) => { server.once('error', reject); server.listen(opts.port ?? 0, '127.0.0.1', () => r()); });
  const { port } = server.address() as { port: number };
  localHosts = new Set([`127.0.0.1:${port}`, `localhost:${port}`]);
  return {
    url: `http://127.0.0.1:${port}`, port,
    close: () => new Promise((r) => { server.closeAllConnections(); server.close(() => r()); }),
  };
}
