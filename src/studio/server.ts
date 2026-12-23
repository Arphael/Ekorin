// Ekorin Studio's routes on the composition server (doc 03 §2), so the UI, the composition and the app
// share one origin on 127.0.0.1:
//   /studio/?t=<token>        moves the session token into an HttpOnly SameSite=Strict cookie, then /studio/
//   /studio/, /studio/*       the UI (studio/dist), only with the cookie; index.html carries the token for headers
//   GET  /studio/api/state    the timeline on disk and its validation errors
//   POST /studio/api/validate { timeline } -> { errors }
//   POST /studio/api/save     { base, timeline } -> writes and commits as studio; if the file changed since
//                             `base`, merges by id; conflicts answer 409 and nothing is written
//   GET  /studio/api/events   server-sent events: changed-on-disk (the agent or a hand edit)
//   GET  /studio/api/library  audio files, routes (with whether their evidence is current), scene templates
//   GET  /studio/api/audio?src=../audio/x.mp3   an audio file of the workspace, for the waveform and preview
//   GET  /studio/api/shapes?id=<layer>          a layer's shape file and what blocks the cut, if anything
//   POST /studio/api/fragment { route }         the initial composition of a verified route, to insert
//   POST /studio/api/scene    { template, id }  writes composition/scenes/<id>.html (saved with the timeline)
//   POST /studio/api/check    { timeline }      the doc 02 §7 checks on the editor's timeline
//   POST /studio/api/moments  { timeline }      a picture of each title's moment, with its approved style frame
//   POST /studio/api/convert  { id }            ekorin layer convert on the saved timeline (commits)
//   POST /studio/api/shapes   { id, shapes }    edits a shape file; commits as studio
// Every API call needs the cookie; writes also need the X-Ekorin-Token header and no foreign Origin.
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { existsSync, readFileSync, watch, writeFileSync, type FSWatcher } from 'node:fs';
import { readFile } from 'node:fs/promises';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { extname, join, resolve, sep } from 'node:path';
import { audioFile } from '../render/audio.ts';
import type { Shape, ShapeFile } from '../compose/layers.ts';
import type { Timeline } from '../compose/timeline.ts';
import { STUDIO_COOKIE as COOKIE, type ExtraRoutes } from '../compose/server.ts';
import { describe, merge, serialize } from './core.ts';
import { commit, git } from '../cli/workspace.ts';
import { TIMELINE } from './agent.ts';

const MAX_BODY = 8 << 20;
const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.json': 'application/json; charset=utf-8', '.png': 'image/png',
  '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.m4a': 'audio/mp4', '.aac': 'audio/aac', '.ogg': 'audio/ogg', '.flac': 'audio/flac',
};

/** What Studio asks of the CLI beyond the timeline (src/cli/commands/studio.ts gives them). */
export interface StudioTools {
  library(): { audio: { src: string; licensed: boolean }[]; routes: { route: string; problems: string[] }[]; templates: string[] };
  fragment(route: string): Timeline;
  scene(template: string, id: string): void;
  check(tl: Timeline): Promise<unknown>;
  moments(tl: Timeline): Promise<unknown[]>;
  convert(id: string): Promise<string>;
  shapes(id: string, shapes?: Shape[]): { file: ShapeFile; blocker: string | null };
}

export interface StudioRoutes { token: string; routes: ExtraRoutes; close(): void }

const same = (a: string, b: string) => {
  const x = Buffer.from(a), y = Buffer.from(b); // compared as bytes: timingSafeEqual throws when their lengths differ
  return x.length === y.length && timingSafeEqual(x, y);
};
const cookieOf = (req: IncomingMessage) => (req.headers.cookie ?? '').split(/;\s*/).find((c) => c.startsWith(`${COOKIE}=`))?.slice(COOKIE.length + 1) ?? '';
const json = (res: ServerResponse, status: number, body: unknown) => {
  res.writeHead(status, { 'content-type': MIME['.json'], 'cache-control': 'no-store' }).end(JSON.stringify(body));
};

async function body(req: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const c of req) { size += c.length; if (size > MAX_BODY) throw new Error('body too large'); chunks.push(c); }
  return JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
}

/**
 * `validate` returns the errors of a timeline in this workspace (the CLI's own checks).
 * `uiDir` is the built UI (studio/dist).
 */
export function studioRoutes(opts: { workspace: string; uiDir: string; validate: (tl: Timeline) => string[]; tools?: StudioTools }): StudioRoutes {
  const token = randomBytes(32).toString('hex');
  const file = join(opts.workspace, TIMELINE);
  const clients = new Set<ServerResponse>();
  let known = existsSync(file) ? readFileSync(file, 'utf8') : '';

  // Disk changes that are not Studio's own saves reach the UI as events.
  let timer: NodeJS.Timeout | undefined;
  const watcher: FSWatcher = watch(join(opts.workspace, 'composition'), () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      const text = existsSync(file) ? readFileSync(file, 'utf8') : '';
      if (text === known) return;
      let timeline: Timeline;
      try { timeline = JSON.parse(text); } catch { return; } // half-written or broken: wait for the next change
      known = text;
      const committed = git(opts.workspace, ['status', '--porcelain', '--', TIMELINE]).trim() === '';
      const [author, summary] = committed ? git(opts.workspace, ['log', '-1', '--format=%an%x00%s', '--', TIMELINE]).trim().split('\0') : ['disk', 'uncommitted edit'];
      const event = `event: changed-on-disk\ndata: ${JSON.stringify({ author, summary, timeline })}\n\n`;
      for (const c of clients) c.write(event);
    }, 120);
  });

  const authed = (req: IncomingMessage) => same(cookieOf(req), token);
  const writable = (req: IncomingMessage, origin: string) => {
    const header = String(req.headers['x-ekorin-token'] ?? '');
    const o = req.headers.origin;
    return authed(req) && same(header, token) && (!o || o === origin);
  };

  async function sendUi(res: ServerResponse, rel: string) {
    const root = resolve(opts.uiDir);
    const f = resolve(root, rel || 'index.html');
    if (!f.startsWith(root + sep)) { res.writeHead(404).end(); return; }
    try {
      let content: Buffer | string = await readFile(f);
      if (extname(f) === '.html') content = content.toString('utf8').replace('<head>', `<head><meta name="ekorin-token" content="${token}">`);
      res.writeHead(200, { 'content-type': MIME[extname(f)] ?? 'application/octet-stream', 'cache-control': 'no-store' }).end(content);
    } catch { res.writeHead(404).end(); }
  }

  const routes: ExtraRoutes = async (req, res, url, origin) => {
    const path = url.pathname;
    if (path !== '/studio' && !path.startsWith('/studio/')) return false;
    res.setHeader('x-content-type-options', 'nosniff');
    res.setHeader('content-security-policy', "frame-ancestors 'self'");
    const t = url.searchParams.get('t');
    if ((path === '/studio' || path === '/studio/') && t !== null) {
      if (!same(t, token)) { res.writeHead(403).end('invalid token'); return true; }
      res.writeHead(302, { 'set-cookie': `${COOKIE}=${token}; HttpOnly; SameSite=Strict; Path=/`, location: '/studio/' }).end();
      return true;
    }
    if (!authed(req)) { res.writeHead(403, { 'content-type': 'text/plain' }).end('Open Studio with the link printed by ekorin studio.'); return true; }

    if (!path.startsWith('/studio/api/')) { await sendUi(res, decodeURIComponent(path.slice('/studio/'.length))); return true; }
    const api = path.slice('/studio/api/'.length);
    if (req.method === 'GET' && api === 'state') {
      const timeline = JSON.parse(readFileSync(file, 'utf8')) as Timeline;
      json(res, 200, { timeline, errors: opts.validate(timeline), workspace: opts.workspace.split(/[\\/]/).at(-1) });
      return true;
    }
    if (req.method === 'GET' && api === 'events') {
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store', connection: 'keep-alive' });
      res.write(': connected\n\n');
      clients.add(res);
      req.on('close', () => clients.delete(res));
      return true;
    }
    const tools = opts.tools;
    if (req.method === 'GET' && api === 'audio') {
      const rel = audioFile(url.searchParams.get('src') ?? '');
      const f = rel && resolve(opts.workspace, rel);
      if (!f || !f.startsWith(resolve(opts.workspace, 'audio') + sep) || !MIME[extname(f)]?.startsWith('audio/') || !existsSync(f)) { res.writeHead(404).end(); return true; }
      res.writeHead(200, { 'content-type': MIME[extname(f)], 'cache-control': 'no-store' }).end(await readFile(f));
      return true;
    }
    if (req.method === 'GET' && tools && (api === 'library' || api === 'shapes')) {
      try { json(res, 200, api === 'library' ? tools.library() : tools.shapes(url.searchParams.get('id') ?? '')); }
      catch (e) { json(res, 400, { error: (e as Error).message }); }
      return true;
    }
    if (req.method !== 'POST') { res.writeHead(405).end(); return true; }
    if (!writable(req, origin)) { res.writeHead(403).end('missing token header or foreign origin'); return true; }
    let input: { base?: Timeline; timeline?: Timeline; route?: string; template?: string; id?: string; shapes?: Shape[] };
    try { input = await body(req) as typeof input; } catch (e) { json(res, 400, { error: (e as Error).message }); return true; }
    if (tools && ['fragment', 'scene', 'check', 'moments', 'convert', 'shapes'].includes(api)) {
      try {
        if (api === 'fragment') json(res, 200, { fragment: tools.fragment(String(input.route)) });
        else if (api === 'scene') { tools.scene(String(input.template), String(input.id)); json(res, 200, {}); }
        else if (api === 'check' || api === 'moments') {
          // Validated first: free scene ids name files that the checks read.
          if (!input.timeline) throw new Error('timeline is required');
          const errors = opts.validate(input.timeline);
          if (errors.length) { json(res, 422, { errors }); return true; }
          json(res, 200, api === 'check' ? await tools.check(input.timeline) : { moments: await tools.moments(input.timeline) });
        }
        else if (api === 'convert') json(res, 200, { message: await tools.convert(String(input.id)) });
        else { if (!Array.isArray(input.shapes)) throw new Error('shapes is required'); json(res, 200, tools.shapes(String(input.id), input.shapes)); }
      } catch (e) { json(res, 400, { error: (e as Error).message }); }
      return true;
    }
    if (!input.timeline) { json(res, 400, { error: 'timeline is required' }); return true; }

    if (api === 'validate') { json(res, 200, { errors: opts.validate(input.timeline) }); return true; }
    if (api === 'save') {
      if (!input.base) { json(res, 400, { error: 'base is required' }); return true; }
      const disk = JSON.parse(readFileSync(file, 'utf8')) as Timeline;
      let next = input.timeline;
      let applied: unknown[] = [];
      if (serialize(disk) !== serialize(input.base)) {
        const m = merge(input.base, input.timeline, disk);
        if (m.conflicts.length) { json(res, 409, { conflicts: m.conflicts, disk }); return true; }
        next = m.timeline;
        applied = m.applied;
      }
      const errors = opts.validate(next);
      if (errors.length) { json(res, 422, { errors }); return true; }
      const message = describe('studio', disk, next);
      known = serialize(next);
      writeFileSync(file, known);
      commit(opts.workspace, message, { author: 'studio', paths: ['composition'] });
      json(res, 200, { timeline: next, message, applied });
      return true;
    }
    res.writeHead(404).end();
    return true;
  };

  return { token, routes, close: () => { watcher.close(); clearTimeout(timer); for (const c of clients) c.end(); } };
}
