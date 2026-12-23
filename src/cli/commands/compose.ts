// ekorin compose <route> [--force]: the initial composition of a route (doc 02, decisions of 2026-12-16).
// ekorin preview [--port n] and ekorin render --preview [--fps n] [--workers n] [--name x] share the
// session: the app's dev server in target/ plus the Ekorin server in front of it.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { CliError, commit, findWorkspace, appDir, git, readSource, routeDir, type Io } from '../workspace.ts';
import { validateSteps, type Steps } from '../steps.ts';
import { composeTimeline, productScenes, validateTimeline, type Timeline } from '../../compose/timeline.ts';
import { shapeFile } from '../../compose/layers.ts';
import { applyAgentOps, opsFile, sinceAgent } from '../../studio/agent.ts';
import { serialize } from '../../studio/core.ts';
import { resolve } from 'node:path';
import { safeArea, safeBox } from '../../checks/checks.ts';
import { SCENE_ID, TEMPLATES, sceneFile, sceneFromTemplate, validateScene, type Template } from '../../compose/scenes.ts';
import { startCompositionServer } from '../../compose/server.ts';
import { parseBrief, reopenDecision } from '../../brief/brief.ts';
import { FORMATS, formatProblem, reframe } from '../../compose/reframe.ts';
import { isApproved } from '../../simulator/hash.ts';
import { startDevServer, stopDevServer } from '../devserver.ts';
import { renderComposition } from '../../render/render.ts';
import { NO_FFMPEG, ffmpegAvailable } from '../../tools.ts';
import { mixAudio, validateAudio } from '../../render/audio.ts';
import { licensedAudio } from './brief.ts';

export const INDEX_HTML = `<!doctype html>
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

export function loadSteps(ws: string, route: string): Steps {
  const file = join(routeDir(ws, route), 'steps.json');
  if (!existsSync(file)) throw new CliError(`missing ${file}`);
  const steps = readJson<Steps>(file);
  const errors = validateSteps(steps);
  if (errors.length) throw new CliError(`invalid steps.json of ${route}:\n- ${errors.join('\n- ')}`);
  return steps;
}

export function compose(args: string[], io: Io): number {
  const { values, positionals } = parseArgs({ args, allowPositionals: true, options: {
    force: { type: 'boolean', default: false }, 'since-agent': { type: 'boolean', default: false }, json: { type: 'boolean', default: false },
  } });
  const route = positionals[0];
  const ws = findWorkspace(io.cwd);
  if (route === 'diff') {
    if (!values['since-agent']) throw new CliError('usage: ekorin compose diff --since-agent [--json]');
    const d = sinceAgent(ws);
    if (values.json) { io.log(JSON.stringify(d, null, 2)); return 0; }
    io.log(d.ops.length ? d.summary : 'No changes since the agent\'s last commit.');
    for (const c of d.commits) io.log(`  commit: ${c}`);
    if (d.uncommitted) io.log('  warning: composition/timeline.json has uncommitted changes (ask Studio to save first)');
    return 0;
  }
  if (route === 'apply') {
    const file = positionals[1];
    if (!file) throw new CliError('usage: ekorin compose apply <ops.json>');
    let ops;
    try { ops = opsFile(ws, resolve(io.cwd, file)); } catch (e) { throw new CliError((e as Error).message); }
    const r = applyAgentOps(ws, ops, (tl) => compositionErrors(ws, tl, routeSteps(ws, tl)));
    if (r.ok) { io.log(r.message); return 0; }
    if ('errors' in r) throw new CliError(`not applied:\n- ${r.errors.join('\n- ')}`);
    io.error('conflict: these elements changed since the agent\'s last commit; nothing was written. Ask the user which value to keep:');
    for (const c of r.conflicts) io.error(`- ${c.id} (${c.op})\n    now:      ${JSON.stringify(c.current)}\n    proposed: ${JSON.stringify(c.proposed)}`);
    return 3;
  }
  if (route === 'reframe') return reframeFilm(ws, io);
  const steps = loadSteps(ws, route);
  const dir = join(ws, 'composition');
  const file = join(dir, 'timeline.json');
  if (existsSync(file) && !values.force) throw new CliError('composition/timeline.json already exists; --force replaces it (editorial changes are lost)');
  const brief = parseBrief(readFileSync(join(ws, 'brief.md'), 'utf8')).data as Record<string, unknown> | null;
  let built;
  try { built = composeTimeline(route, steps, (brief ?? {}) as never); } catch (e) { throw new CliError((e as Error).message); }
  mkdirSync(dir, { recursive: true });
  writeFileSync(file, serialize(built.timeline));
  if (!existsSync(join(dir, 'index.html'))) writeFileSync(join(dir, 'index.html'), INDEX_HTML);
  if (!existsSync(join(dir, 'styles.css'))) writeFileSync(join(dir, 'styles.css'), stylesCss((brief?.brand as { colors?: unknown } | undefined)?.colors));
  commit(ws, `compose ${route}`);
  const t = built.timeline;
  io.log(`Composed ${route}: ${t.video.width}x${t.video.height} at ${t.video.fps} fps, ${t.video.duration} s, ${t.tracks.actions.length} actions`);
  for (const w of built.warnings) io.log(`warning: ${w}`);
  return 0;
}

const videoOf = (ws: string) => ((parseBrief(readFileSync(join(ws, 'brief.md'), 'utf8')).data as { video?: { format?: unknown; resolution?: unknown } } | null)?.video ?? {});

/** ekorin compose reframe: the timeline in the brief's new format. The framing has to be decided again. */
function reframeFilm(ws: string, io: Io): number {
  const file = join(ws, 'composition', 'timeline.json'), briefFile = join(ws, 'brief.md');
  if (!existsSync(file)) throw new CliError('no composition yet (run ekorin compose <route>)');
  const timeline = readJson<Timeline>(file), { format, resolution } = videoOf(ws), { width, height } = timeline.video;
  if (!FORMATS[format as string]) throw new CliError('video.format is not set in brief.md');
  if (!formatProblem(timeline, format)) { io.log(`The composition is already framed for ${format}.`); return 0; }
  if (git(ws, ['status', '--porcelain', '--', 'composition/timeline.json']).trim()) throw new CliError('composition/timeline.json has changes that are not committed: save them in Studio or commit them first');
  const size = (resolution ?? FORMATS[format as string]) as [number, number];
  if (formatProblem({ ...timeline, video: { ...timeline.video, width: size[0], height: size[1] } }, format)) throw new CliError(`video.resolution ${size.join('x')} does not match video.format ${format}: correct brief.md`);
  const r = reframe(timeline, size);
  writeFileSync(file, serialize(r.timeline));
  writeFileSync(briefFile, reopenDecision(readFileSync(briefFile, 'utf8'), 'style.camera'));
  commit(ws, `compose reframe ${width}x${height} -> ${size.join('x')}`);
  io.log(`Reframed from ${width}x${height} to ${size.join('x')}. Times, texts and actions are unchanged. To frame again:`);
  for (const l of r.review) io.log(`- ${l}`);
  io.log('style.camera is pending in brief.md: ekorin cut waits until it is confirmed or delegated.');
  return 0;
}

/** ekorin scene new <intro|text|outro> <id>: a free scene file from a template, filled from the brief. */
export function scene(args: string[], io: Io): number {
  const { positionals } = parseArgs({ args, allowPositionals: true, options: {} });
  const [sub, name, id] = positionals;
  if (sub !== 'new' || !TEMPLATES.includes(name as Template) || !id) throw new CliError(`usage: ekorin scene new <${TEMPLATES.join('|')}> <id>`);
  const ws = findWorkspace(io.cwd);
  writeScene(ws, name as Template, id);
  commit(ws, `scene ${id} from ${name}`);
  io.log(`Created ${sceneFile(id)}. Place it in composition/timeline.json scenes: { "id": "${id}", "kind": "free", "start": <s>, "end": <s> }`);
  if (name === 'text') io.log('Its body is marked data-claim: fill data-evidence with a workspace file (e.g. routes/<route>/evidence/verify.json) or remove data-claim if it claims nothing.');
  return 0;
}

/** Writes composition/scenes/<id>.html from a template filled from the brief (not committed). */
export function writeScene(ws: string, name: Template, id: string) {
  if (!TEMPLATES.includes(name)) throw new CliError(`template: one of ${TEMPLATES.join(', ')}`);
  if (!SCENE_ID.test(id)) throw new CliError('id: lowercase letters, digits and dashes');
  const file = join(ws, sceneFile(id));
  if (existsSync(file)) throw new CliError(`${sceneFile(id)} already exists`);
  const b = (parseBrief(readFileSync(join(ws, 'brief.md'), 'utf8')).data ?? {}) as { project?: string; brand?: { colors?: unknown; logo?: unknown; cta?: unknown }; campaign?: { platforms?: unknown }; video?: { safe_zone?: unknown } };
  const timeline = join(ws, 'composition', 'timeline.json');
  const frame = existsSync(timeline) ? readJson<Timeline>(timeline).video : undefined;
  const box = frame && safeBox(safeArea({ platforms: b.campaign?.platforms, safe_zone: b.video?.safe_zone }, frame.width, frame.height), frame.width, frame.height);
  const str = (v: unknown) => (typeof v === 'string' && v ? v : undefined);
  mkdirSync(join(ws, 'composition', 'scenes'), { recursive: true });
  writeFileSync(file, sceneFromTemplate(name, {
    inset: box && { top: box.top / frame.height, right: 1 - box.right / frame.width, bottom: 1 - box.bottom / frame.height, left: box.left / frame.width },
    title: str(b.project), cta: str(b.brand?.cta), logo: str(b.brand?.logo),
    colors: Array.isArray(b.brand?.colors) ? b.brand!.colors.filter((c): c is string => typeof c === 'string') : undefined,
  }));
}

/** Checks shared by preview and render: valid timeline, approved contracts, a dev server command. */
export function prepare(ws: string) {
  const file = join(ws, 'composition', 'timeline.json');
  if (!existsSync(file)) throw new CliError('no composition yet (run ekorin compose <route>)');
  const timeline = readJson<Timeline>(file);
  const problem = formatProblem(timeline, videoOf(ws).format);
  if (problem) throw new CliError(problem);
  const routes: Record<string, Steps> = {};
  for (const s of productScenes(timeline)) {
    if (routes[s.route]) continue;
    routes[s.route] = loadSteps(ws, s.route);
    const dir = routeDir(ws, s.route);
    const contractFile = join(dir, 'api-contract.json');
    if (!existsSync(contractFile)) throw new CliError(`route ${s.route} has no api-contract.json`);
    const contract = readJson<{ seed: string; approved: boolean }>(contractFile);
    if (!isApproved(contract as never, readJson(join(dir, contract.seed)))) throw new CliError(`the contract of ${s.route} is not approved (ekorin contract show ${s.route})`);
  }
  const errors = compositionErrors(ws, timeline, routes);
  if (errors.length) throw new CliError(`invalid composition/timeline.json:\n- ${errors.join('\n- ')}`);
  const source = readSource(ws);
  if (!source.dev) throw new CliError('no dev server command: run ekorin source again with --dev-command and --dev-url');
  return { timeline, source, routes };
}

/** Steps of every route a product scene uses (each validated). */
export function routeSteps(ws: string, timeline: Timeline): Record<string, Steps> {
  const routes: Record<string, Steps> = {};
  for (const s of productScenes(timeline)) routes[s.route] ??= loadSteps(ws, s.route);
  return routes;
}

/** Everything wrong with a timeline in this workspace: structure, audio files, shape files, free scenes. */
export function compositionErrors(ws: string, timeline: Timeline, routes: Record<string, Steps>): string[] {
  const errors = [...validateTimeline(timeline, routes), ...validateAudio(timeline.tracks.audio ?? [], {
    duration: timeline.video.duration, exists: (p) => existsSync(join(ws, p)), licensed: licensedAudio(ws),
  })];
  for (const f of timeline.video.fonts ?? []) if (!existsSync(join(ws, f.src))) errors.push(`video.fonts: ${f.src} does not exist`);
  for (const l of timeline.tracks.layers ?? []) if (l.mode === 'shape' && !existsSync(join(ws, shapeFile(l.id)))) errors.push(`${l.id}: missing ${shapeFile(l.id)} (ekorin layer convert ${l.id})`);
  for (const s of timeline.scenes.filter((s) => s.kind === 'free')) {
    const f = join(ws, sceneFile(s.id));
    if (!existsSync(f)) errors.push(`${s.id}: missing ${sceneFile(s.id)} (ekorin scene new <template> ${s.id})`);
    else errors.push(...validateScene(s.id, readFileSync(f, 'utf8'), (p) => existsSync(join(ws, p))));
  }
  return errors;
}

export async function session<T>(ws: string, port: number | undefined, fn: (url: string, t: Timeline, routes: Record<string, Steps>) => Promise<T>): Promise<T> {
  const { timeline, source, routes } = prepare(ws);
  const dev = await startDevServer(appDir(ws, source), source.dev!.command, source.dev!.url);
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
  if (!ffmpegAvailable()) throw new CliError(NO_FFMPEG);
  const outDir = join(ws, 'film', 'previews');
  mkdirSync(outDir, { recursive: true });
  const mp4 = join(outDir, `${values.name}.mp4`);
  return session(ws, undefined, async (url, t) => {
    const fps = values.fps ? Number(values.fps) : t.video.fps;
    if (!(fps > 0 && fps <= t.video.fps)) throw new CliError(`--fps must be between 1 and ${t.video.fps}`);
    const r = await renderComposition({ url, width: t.video.width, height: t.video.height, fps, duration: t.video.duration, out: mp4, workers: Number(values.workers) });
    writeFileSync(join(outDir, `${values.name}.frames.sha256`), r.hashes.join('\n') + '\n');
    await mixAudio({ video: mp4, workspace: ws, duration: t.video.duration, clips: t.tracks.audio ?? [] });
    for (const e of r.errors) io.log(`page error: ${e}`);
    for (const f of r.failures as { kind: string; detail: string }[]) io.log(`simulator ${f.kind}: ${f.detail}`);
    io.log(`Preview: ${mp4} (${r.frames} frames at ${fps} fps, ${r.msPerFrame} ms/frame)`);
    return r.errors.length || r.failures.length ? 1 : 0;
  });
}
