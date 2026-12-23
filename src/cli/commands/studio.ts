// ekorin studio [--port n]: Ekorin Studio (doc 03) on 127.0.0.1:47817, or the next free port when that
// one is busy (--port pins it). Same session as preview: the app's dev server behind Ekorin's server,
// plus Studio's UI and API on the same origin. Ctrl+C stops everything.
import { join, resolve } from 'node:path';
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { CliError, commit, findWorkspace, appDir, readSource, type Io } from '../workspace.ts';
import { compositionErrors, loadSteps, prepare, routeSteps, writeScene } from './compose.ts';
import { briefChecks, evidenceProblems, freeTexts } from './cut.ts';
import { convertLayer } from './layer.ts';
import { licensedAudio } from './brief.ts';
import { startDevServer, stopDevServer } from '../devserver.ts';
import { startCompositionServer, type CompositionServer } from '../../compose/server.ts';
import { studioRoutes, type StudioTools } from '../../studio/server.ts';
import { composeTimeline, type Timeline } from '../../compose/timeline.ts';
import { TEMPLATES, type Template } from '../../compose/scenes.ts';
import { layerBlocker, shapeFile, type ShapeFile } from '../../compose/layers.ts';
import { parseBrief } from '../../brief/brief.ts';
import { runChecks } from '../../checks/run.ts';
import { captureMoments } from '../../studio/moments.ts';

export const STUDIO_DIST = resolve(import.meta.dirname, '..', '..', '..', 'studio', 'dist');
const DEFAULT_PORT = 47817, TRIES = 20;

export async function studio(args: string[], io: Io): Promise<number> {
  const { values } = parseArgs({ args, options: { port: { type: 'string' } } });
  const ws = findWorkspace(io.cwd);
  if (!existsSync(resolve(STUDIO_DIST, 'index.html'))) throw new CliError(`the Studio UI is not built (${STUDIO_DIST}); run npm run build:studio`);
  const { source } = prepare(ws);
  const dev = await startDevServer(appDir(ws, source), source.dev!.command, source.dev!.url);
  let server: CompositionServer | undefined;
  const routes = studioRoutes({ workspace: ws, uiDir: STUDIO_DIST, validate: (tl) => compositionErrors(ws, tl, routeSteps(ws, tl)), tools: tools(ws, () => `${server!.url}/__ekorin/composition/index.html`) });
  try {
    const first = values.port ? Number(values.port) : DEFAULT_PORT;
    for (let port = first; !server; port++) {
      try { server = await startCompositionServer({ workspace: ws, devUrl: source.dev!.url, port, extra: routes.routes }); }
      catch (e) { if ((e as { code?: string }).code !== 'EADDRINUSE' || values.port || port - first >= TRIES) throw e; }
    }
    io.log(`Studio: ${server.url}/studio/?t=${routes.token}\nOpen that link (it carries this session's key). Ctrl+C stops Studio and the dev server.`);
    await (io.until ?? new Promise<void>((r) => { process.once('SIGINT', () => r()); process.once('SIGTERM', () => r()); }));
    return 0;
  } finally {
    routes.close();
    await server?.close();
    stopDevServer(dev);
  }
}

const AUDIO = /\.(mp3|wav|m4a|aac|ogg|flac)$/i;

/** Studio's tools over this workspace; `url` is the composition served by this session. */
function tools(ws: string, url: () => string): StudioTools {
  const readTl = () => JSON.parse(readFileSync(join(ws, 'composition', 'timeline.json'), 'utf8')) as Timeline;
  const shapes = (id: string) => {
    const l = (readTl().tracks.layers ?? []).find((x) => x.id === id);
    if (!l || l.mode !== 'shape') throw new CliError(`${id} is not a shape layer of the saved timeline`);
    return { l, path: join(ws, shapeFile(id)) };
  };
  return {
    library() {
      const licensed = licensedAudio(ws);
      const dir = join(ws, 'audio');
      const audio = existsSync(dir) ? readdirSync(dir).filter((f) => AUDIO.test(f)).sort().map((f) => ({ src: `../audio/${f}`, licensed: licensed.has(`audio/${f}`) })) : [];
      const rdir = join(ws, 'routes');
      const head = readSource(ws).commit;
      const routes = existsSync(rdir) ? readdirSync(rdir).filter((r) => existsSync(join(rdir, r, 'steps.json'))).sort().map((route) => ({ route, problems: evidenceProblems(ws, route, head) })) : [];
      return { audio, routes, templates: [...TEMPLATES] };
    },
    fragment(route) {
      // Only routes whose evidence backs a cut now (doc 03 §1 g: reuse verified scenes).
      const problems = evidenceProblems(ws, route, readSource(ws).commit);
      if (problems.length) throw new CliError(problems.join('; '));
      const brief = (parseBrief(readFileSync(join(ws, 'brief.md'), 'utf8')).data ?? {}) as { video?: Record<string, unknown> };
      const { duration_s: _, ...video } = brief.video ?? {};
      return composeTimeline(route, loadSteps(ws, route), { video }).timeline;
    },
    scene: (template, id) => writeScene(ws, template as Template, id),
    check: (tl) => runChecks({ url: url(), timeline: tl, routes: routeSteps(ws, tl), brief: briefChecks(ws), sceneTexts: freeTexts(ws, tl) }),
    moments: (tl) => captureMoments({ url: url(), timeline: tl, styleDir: join(ws, 'style') }),
    convert: (id) => convertLayer(ws, id, url()),
    shapes(id, next) {
      const { l, path } = shapes(id);
      const file = JSON.parse(readFileSync(path, 'utf8')) as ShapeFile;
      if (next) {
        file.shapes = next;
        writeFileSync(path, JSON.stringify(file, null, 2) + '\n');
        commit(ws, `studio: edit shapes of ${id}`, { author: 'studio', paths: ['composition'] });
      }
      return { file, blocker: layerBlocker(l, file, (p) => existsSync(join(ws, p))) };
    },
  };
}
