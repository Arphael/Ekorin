// ekorin compose <route> [--force]: the initial composition of a route (doc 02, decisions of 2026-12-16).
// ekorin preview [--port n] and ekorin render --preview [--fps n] [--workers n] [--name x] share the
// session: the app's dev server in target/ plus the Ekorin server in front of it.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { CliError, commit, findWorkspace, frontendDir, readSource, routeDir, type Io } from '../workspace.ts';
import { validateSteps, type Steps } from '../steps.ts';
import { composeTimeline, validateTimeline, type Timeline } from '../../compose/timeline.ts';
import { startCompositionServer } from '../../compose/server.ts';
import { parseBrief } from '../../brief/brief.ts';
import { isApproved } from '../../simulator/hash.ts';
import { startDevServer, stopDevServer } from '../devserver.ts';
import { ffmpegAvailable, renderComposition } from '../../render/render.ts';

const INDEX_HTML = `<!doctype html>
<html>
<head>
<meta charset="utf-8">
<title>Ekorin composition</title>
<link rel="stylesheet" href="/__ekorin/runtime/stage.css">
<link rel="stylesheet" href="styles.css">
</head>
<body>
<div id="stage">
  <div id="proj"><iframe id="projection" title="projection"></iframe></div>
  <svg id="cursor" xmlns="http://www.w3.org/2000/svg"></svg>
  <div id="captions"></div>
</div>
<script type="module" src="/__ekorin/runtime/runtime.js"></script>
</body>
</html>
`;

function stylesCss(colors: unknown): string {
  const [a, b] = Array.isArray(colors) ? colors : [];
  return `/* Brand caption styles (doc 02 §1). Edited by hand or by the agent; the runtime only reads the variables. */
:root {
  --caption-bg: ${typeof a === 'string' ? a : 'rgba(13, 17, 23, 0.86)'};
  --caption-text: ${typeof b === 'string' ? b : '#ffffff'};
}
`;
}

const readJson = <T>(file: string): T => JSON.parse(readFileSync(file, 'utf8'));

function loadSteps(ws: string, route: string): Steps {
  const file = join(routeDir(ws, route), 'steps.json');
  if (!existsSync(file)) throw new CliError(`missing ${file}`);
  const steps = readJson<Steps>(file);
  const errors = validateSteps(steps);
  if (errors.length) throw new CliError(`invalid steps.json of ${route}:\n- ${errors.join('\n- ')}`);
  return steps;
}

export function compose(args: string[], io: Io): number {
  const { values, positionals } = parseArgs({ args, allowPositionals: true, options: { force: { type: 'boolean', default: false } } });
  const route = positionals[0];
  const ws = findWorkspace(io.cwd);
  const steps = loadSteps(ws, route);
  const dir = join(ws, 'composition');
  const file = join(dir, 'timeline.json');
  if (existsSync(file) && !values.force) throw new CliError('composition/timeline.json already exists; --force replaces it (editorial changes are lost)');
  const brief = parseBrief(readFileSync(join(ws, 'brief.md'), 'utf8')).data as Record<string, unknown> | null;
  let built;
  try { built = composeTimeline(route, steps, (brief ?? {}) as never); } catch (e) { throw new CliError((e as Error).message); }
  mkdirSync(dir, { recursive: true });
  writeFileSync(file, JSON.stringify(built.timeline, null, 2) + '\n');
  if (!existsSync(join(dir, 'index.html'))) writeFileSync(join(dir, 'index.html'), INDEX_HTML);
  if (!existsSync(join(dir, 'styles.css'))) writeFileSync(join(dir, 'styles.css'), stylesCss((brief?.brand as { colors?: unknown } | undefined)?.colors));
  commit(ws, `compose ${route}`);
  const t = built.timeline;
  io.log(`Composed ${route}: ${t.video.width}x${t.video.height} at ${t.video.fps} fps, ${t.video.duration} s, ${t.tracks.actions.length} actions`);
  for (const w of built.warnings) io.log(`warning: ${w}`);
  return 0;
}

/** Checks shared by preview and render: valid timeline, approved contracts, a dev server command. */
export function prepare(ws: string) {
  const file = join(ws, 'composition', 'timeline.json');
  if (!existsSync(file)) throw new CliError('no composition yet (run ekorin compose <route>)');
  const timeline = readJson<Timeline>(file);
  const routes: Record<string, Steps> = {};
  for (const s of timeline.scenes ?? []) {
    if (routes[s.route]) continue;
    routes[s.route] = loadSteps(ws, s.route);
    const dir = routeDir(ws, s.route);
    const contractFile = join(dir, 'api-contract.json');
    if (!existsSync(contractFile)) throw new CliError(`route ${s.route} has no api-contract.json`);
    const contract = readJson<{ seed: string; approved: boolean }>(contractFile);
    if (!isApproved(contract as never, readJson(join(dir, contract.seed)))) throw new CliError(`the contract of ${s.route} is not approved (ekorin contract show ${s.route})`);
  }
  const errors = validateTimeline(timeline, routes);
  if (errors.length) throw new CliError(`invalid composition/timeline.json:\n- ${errors.join('\n- ')}`);
  const source = readSource(ws);
  if (!source.dev) throw new CliError('no dev server command: run ekorin source again with --dev-command and --dev-url');
  return { timeline, source, routes };
}

export async function session<T>(ws: string, port: number | undefined, fn: (url: string, t: Timeline, routes: Record<string, Steps>) => Promise<T>): Promise<T> {
  const { timeline, source, routes } = prepare(ws);
  const dev = await startDevServer(frontendDir(ws, source), source.dev!.command, source.dev!.url);
  let server;
  try {
    server = await startCompositionServer({ workspace: ws, devUrl: source.dev!.url, port });
    return await fn(`${server.url}/__ekorin/composition/index.html`, timeline, routes);
  } finally {
    await server?.close();
    stopDevServer(dev);
  }
}

export async function preview(args: string[], io: Io): Promise<number> {
  const { values } = parseArgs({ args, options: { port: { type: 'string', default: '4170' } } });
  const ws = findWorkspace(io.cwd);
  return session(ws, Number(values.port), async (url) => {
    io.log(`Preview: ${url}?preview\nCtrl+C stops the preview and the dev server.`);
    await (io.until ?? new Promise<void>((resolve) => { process.once('SIGINT', () => resolve()); process.once('SIGTERM', () => resolve()); }));
    return 0;
  });
}

export async function render(args: string[], io: Io): Promise<number> {
  const { values } = parseArgs({ args, options: {
    preview: { type: 'boolean', default: false }, fps: { type: 'string' }, workers: { type: 'string', default: '2' }, name: { type: 'string', default: 'preview' },
  } });
  if (!values.preview) throw new CliError('versioned cuts are made by ekorin cut; render needs --preview');
  if (!/^[\w-]+$/.test(values.name!)) throw new CliError('--name: letters, digits, dashes and underscores');
  const ws = findWorkspace(io.cwd);
  if (!ffmpegAvailable()) throw new CliError('ffmpeg was not found on PATH');
  const outDir = join(ws, 'film', 'previews');
  mkdirSync(outDir, { recursive: true });
  const mp4 = join(outDir, `${values.name}.mp4`);
  return session(ws, undefined, async (url, t) => {
    const fps = values.fps ? Number(values.fps) : t.video.fps;
    if (!(fps > 0 && fps <= t.video.fps)) throw new CliError(`--fps must be between 1 and ${t.video.fps}`);
    const r = await renderComposition({ url, width: t.video.width, height: t.video.height, fps, duration: t.video.duration, out: mp4, workers: Number(values.workers) });
    writeFileSync(join(outDir, `${values.name}.frames.sha256`), r.hashes.join('\n') + '\n');
    for (const e of r.errors) io.log(`page error: ${e}`);
    for (const f of r.failures as { kind: string; detail: string }[]) io.log(`simulator ${f.kind}: ${f.detail}`);
    io.log(`Preview: ${mp4} (${r.frames} frames at ${fps} fps, ${r.msPerFrame} ms/frame)`);
    return r.errors.length || r.failures.length ? 1 : 0;
  });
}
