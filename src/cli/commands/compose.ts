// ekorin compose <route> [--template <launch|spotlight|steps>] [--force]: the initial composition of a route (doc 02, decisions of 2026-12-16).
// ekorin preview [--port n] and ekorin render --preview [--fps n] [--workers n] [--name x] share the
// session: the app's dev server in target/ plus the Ekorin server in front of it.
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { CliError, commit, findWorkspace, appDir, git, readSource, routeDir, type Io } from '../workspace.ts';
import { validateSteps, type Steps } from '../steps.ts';
import { composeTimeline, productScenes, validateTimeline, type Timeline } from '../../compose/timeline.ts';
import { STORY_TEMPLATES, composeStory, validateStory, type PieceSize, type Story, type StoryOptions, type StoryTemplate } from '../../compose/story.ts';
import { shapeFile, type Layer } from '../../compose/layers.ts';
import { applyAgentOps, opsFile, sinceAgent } from '../../studio/agent.ts';
import { serialize } from '../../studio/core.ts';
import { resolve } from 'node:path';
import { safeArea, safeBox } from '../../checks/checks.ts';
import { SCENE_ID, TEMPLATES, sceneFile, sceneFromTemplate, validateScene, type Template } from '../../compose/scenes.ts';
import { startCompositionServer } from '../../compose/server.ts';
import { parseBrief, reopenDecision } from '../../brief/brief.ts';
import { missingAudio, reviewQuestions } from '../../brief/review.ts';
import { FORMATS, formatProblem, reframe } from '../../compose/reframe.ts';
import { isApproved } from '../../simulator/hash.ts';
import { ARGS } from '../../checks/run.ts';
import { startDevServer, stopDevServer } from '../devserver.ts';
import { renderComposition } from '../../render/render.ts';
import { FFPROBE, NO_FFMPEG, chromium, ffmpegAvailable } from '../../tools.ts';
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

export function compose(args: string[], io: Io): number | Promise<number> {
  const { values, positionals } = parseArgs({ args, allowPositionals: true, options: {
    force: { type: 'boolean', default: false }, 'since-agent': { type: 'boolean', default: false }, json: { type: 'boolean', default: false }, template: { type: 'string' },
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
  if (values.template !== undefined) return composeTemplate(ws, route, steps, values.template, brief ?? {}, io);
  let built;
  try { built = composeTimeline(route, steps, (brief ?? {}) as never); } catch (e) { throw new CliError((e as Error).message); }
  writeComposition(ws, built.timeline, brief);
  commit(ws, `compose ${route}`);
  const t = built.timeline;
  io.log(`Composed ${route}: ${t.video.width}x${t.video.height} at ${t.video.fps} fps, ${t.video.duration} s, ${t.tracks.actions.length} actions`);
  for (const w of built.warnings) io.log(`warning: ${w}`);
  return 0;
}

function writeComposition(ws: string, timeline: Timeline, brief: Record<string, unknown> | null) {
  const dir = join(ws, 'composition');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'timeline.json'), serialize(timeline));
  if (!existsSync(join(dir, 'index.html'))) writeFileSync(join(dir, 'index.html'), INDEX_HTML);
  if (!existsSync(join(dir, 'styles.css'))) writeFileSync(join(dir, 'styles.css'), stylesCss((brief?.brand as { colors?: unknown } | undefined)?.colors));
}

/** ekorin compose <route> --template <name>: composition/story.json becomes a film, its pieces measured in the app. */
async function composeTemplate(ws: string, route: string, steps: Steps, template: string, brief: Record<string, any>, io: Io): Promise<number> {
  if (!STORY_TEMPLATES.includes(template as StoryTemplate)) throw new CliError(`--template: one of ${STORY_TEMPLATES.join(', ')}`);
  const storyFile = join(ws, 'composition', 'story.json'), file = join(ws, 'composition', 'timeline.json');
  if (!existsSync(storyFile)) throw new CliError('missing composition/story.json');
  let story: Story;
  try { story = readJson<Story>(storyFile); } catch (e) { throw new CliError(`composition/story.json: ${(e as Error).message}`); }
  const errors = validateStory(story, steps, template as StoryTemplate);
  if (!errors.length && story.route !== route) errors.push(`route is ${story.route}, not ${route}`);
  if (errors.length) throw new CliError(`invalid composition/story.json:\n- ${errors.join('\n- ')}`);
  const size = (brief.video?.resolution ?? FORMATS[brief.video?.format]) as [number, number] | undefined;
  if (!size) throw new CliError('video.format is not set in brief.md');
  const [width, height] = size;
  const area = safeArea({ platforms: brief.campaign?.platforms, safe_zone: brief.video?.safe_zone }, width, height);
  const frame = { width, height, fps: brief.video?.fps ?? 30, area, box: safeBox(area, width, height) };
  const options = storyOptions(ws, template as StoryTemplate, brief);
  const before = existsSync(file) ? readFileSync(file) : null;
  let built;
  try {
    const draft = composeStory(story, steps, frame, options).timeline;
    writeComposition(ws, draft, brief);
    built = composeStory(story, steps, { ...frame, ...await measure(ws, draft, (seen) => composeStory(story, steps, { ...frame, ...seen }, options).narrower) }, options);
  } catch (e) {
    if (before) writeFileSync(file, before); else rmSync(file, { force: true });
    throw e;
  }
  writeComposition(ws, built.timeline, brief);
  if (story.template !== template) writeFileSync(storyFile, `${JSON.stringify({ ...story, template }, null, 2)}\n`);
  commit(ws, `compose ${route} with ${template}`);
  const t = built.timeline;
  io.log(`Composed ${route} with ${template}: ${width}x${height} at ${t.video.fps} fps, ${t.video.duration} s, ${story.moments.length} moments`);
  if (brief.style?.cursor === 'visible' && brief.decisions?.['style.cursor'] === 'confirmed') built.warnings.push('style.cursor: a film of pieces shows no cursor');
  if (brief.style?.camera === 'guided-zoom' && brief.decisions?.['style.camera'] === 'confirmed') built.warnings.push('style.camera: in a film of pieces they come closer, not the camera');
  for (const w of built.warnings) io.log(`warning: ${w}`);
  return 0;
}

/** The fields of the brief a template follows. */
function storyOptions(ws: string, template: StoryTemplate, brief: Record<string, any>): StoryOptions {
  const { style = {}, brand = {}, audio = {}, video = {} } = brief, inside = (field: string, file: string | null) => {
    if (file && !existsSync(join(ws, file))) throw new CliError(`${field}: ${file} not found in the workspace`);
    return file?.replace(/\\/g, '/') || undefined;
  };
  const logo = inside('brand.logo', brand?.logo), sound = (field: 'music' | 'voice') => {
    const file = inside(`audio.${field}`, audio?.[field]);
    if (!file) return undefined;
    if (!licensedAudio(ws).has(file)) throw new CliError(`audio.${field}: ${file} has no row in audio/LICENSES.md (origin and license)`);
    if (!ffmpegAvailable()) throw new CliError(NO_FFMPEG);
    const seconds = Number(execFileSync(FFPROBE, ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', join(ws, file)], { encoding: 'utf8' }));
    if (!(seconds > 0)) throw new CliError(`audio.${field}: ${file} has no sound to play`);
    return { file, seconds };
  }, music = sound('music'), voice = sound('voice');
  return { template, pace: style?.pace ?? undefined, duration: video?.duration_s ?? undefined, captions: style?.captions ?? undefined, colors: brand?.colors ?? undefined, logo, cta: brand?.cta ?? undefined, ...(music && { music }), ...(voice && { voice }) };
}

/** Runs in the page. What a piece of the app needs to stand alone: no empty end, a background, room around its content and round corners. */
function standAlone([source, narrow]: readonly [string, number | undefined]) {
  const el = (document.getElementById('projection') as HTMLIFrameElement).contentDocument!.querySelector(source) as HTMLElement, before = el.style.cssText;
  if (narrow) el.style.cssText += `;transition:none!important;width:${narrow}px!important;min-width:0!important;max-width:none!important;flex:none!important;box-sizing:border-box!important`;
  const r = el.getBoundingClientRect(), k = r.width / el.offsetWidth, doc = el.ownerDocument;
  const style = (e: Element) => doc.defaultView!.getComputedStyle(e);
  const clear = (e: Element) => /^(transparent|rgba\(.*, 0\))$/.test(style(e).backgroundColor) && style(e).backgroundImage === 'none';
  const range = doc.createRange(), walk = doc.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  range.selectNodeContents(el);
  // The range gives the texts, but not every box around them.
  const ends = [...range.getClientRects(), ...[...el.querySelectorAll('*')].map((e) => e.getBoundingClientRect())].filter((x) => x.width / k > 2 && x.height / k > 2);
  let text = Infinity;
  while (walk.nextNode()) {
    const e = walk.currentNode.parentElement!;
    if (walk.currentNode.textContent!.trim() && e.offsetWidth > 2 && e.offsetHeight > 2) text = Math.min(text, parseFloat(style(e).fontSize));
  }
  const side = ends.length ? Math.max(0, (Math.min(...ends.map((x) => x.left)) - r.left) / k) : 0, rest = ends.length ? Math.floor((r.bottom - Math.max(...ends.map((x) => x.bottom))) / k - side) : 0;
  // A drawer as tall as the window ends in nothing: under its content it keeps the room it has beside it.
  const bottom = rest * k > r.height * 0.1 ? rest : 0, room = clear(el) && side < 16 ? 24 : 0;
  let behind: Element | null = el;
  while (behind && clear(behind)) behind = behind.parentElement;
  // Without a background of its own, a piece ends where its content does.
  const right = room && ends.length ? Math.max(0, Math.floor((r.right - Math.max(...ends.map((x) => x.right))) / k)) : 0;
  const crop = room ? { top: -room, right: right - room, bottom: bottom - room, left: -room } : bottom ? { bottom } : undefined;
  const own: Pick<Layer, 'crop' | 'background' | 'radius'> = {
    ...(crop && { crop }), ...(clear(el) && { background: behind ? style(behind).backgroundColor : '#ffffff' }), ...(parseFloat(style(el).borderTopLeftRadius) === 0 && { radius: 14 }),
  };
  const spill = narrow && ends.length ? Math.max(0, Math.ceil((Math.max(...ends.map((x) => x.right)) - r.right) / k + side)) : 0;
  // A small piece whose words break: how wide it is when they do not.
  let whole = 0;
  if (!narrow && el.offsetWidth < 160) {
    const now = el.offsetWidth;
    el.style.cssText += ';transition:none!important;width:max-content!important;max-width:none!important';
    if (el.offsetWidth > now + 1) whole = Math.min(200, el.offsetWidth + 1);
  }
  el.style.cssText = before;
  // Its largest picture, if it takes at least a quarter of the piece: from the center of the piece once cut.
  const area = (x: DOMRect) => x.width * x.height, c = { top: 0, right: 0, bottom: 0, left: 0, ...crop };
  const large = [...el.querySelectorAll('img,picture,canvas,video')].map((e) => e.getBoundingClientRect()).sort((a, b) => area(b) - area(a))[0];
  const picture = large && area(large) >= area(r) / 4 ? { x: (large.left + large.right - r.left - r.right) / 2 / k - (c.left - c.right) / 2, y: (large.top + large.bottom - r.top - r.bottom) / 2 / k - (c.top - c.bottom) / 2 } : null;
  return { own, spill, picture, whole, text: Number.isFinite(text) ? text : 0 };
}

/** The width of each title, and each piece at scale 1, looked at in the app once it has settled; again, narrower, those whose texts would be too small. */
type Seen = { sizes: Record<string, PieceSize>; titles: Record<string, number> };
async function measure(ws: string, draft: Timeline, narrower: (seen: Seen) => Record<string, number>): Promise<Seen> {
  return session(ws, undefined, async (url) => {
    const browser = await chromium.launch({ args: ARGS });
    try {
      const page = await browser.newPage({ viewport: { width: draft.video.width, height: draft.video.height }, deviceScaleFactor: 1 });
      await page.goto(url);
      await page.waitForFunction(() => (window as any).__ekc, null, { timeout: 60_000 });
      await page.evaluate(() => (window as any).__ekc.init);
      const sizes: Seen['sizes'] = {}, titles: Seen['titles'] = {};
      const look = async (l: Layer) => {
        const at = (l.morph?.end ?? l.keyframes[1].t) - 0.05;
        // The app acts on it in sight: it needs room for both states. A later piece of a group comes after the action, if it was not there before.
        const act = draft.tracks.actions.find((a) => a.t > at && a.t < (l.hold ?? Infinity)), first = draft.tracks.layers!.find((x) => x.id === l.id.replace(/^(moment-\d+)-\d+$/, '$1'))!;
        const past = first.id !== l.id && draft.tracks.actions.find((a) => a.t > (first.morph?.end ?? first.keyframes[1].t) - 0.05 && a.t < at), there = !!past && await isThere(l, past.t - 0.05);
        const spill = await lookAt(l, there ? past.t - 0.05 : at);
        if (!act && !there) return spill;
        const was = sizes[l.id], more = await lookAt(l, act ? act.t + (act.type ?? 0) + 0.3 : at), is = sizes[l.id];
        const k = draft.projection.scale, end = (s: PieceSize) => s.crop?.bottom ?? 0, bottom = Math.min(end(was), end(is)), tall = Math.max(was.h + end(was) * k, is.h + end(is) * k) - bottom * k;
        const { crop: _crop, ...rest } = is, crop = { ...is.crop, bottom }, whole = Math.max(was.whole ?? 0, is.whole ?? 0);
        sizes[l.id] = { ...rest, ...((is.crop || bottom) && { crop }), ...(whole && { whole }), ...(there && { there }), w: Math.max(was.w, is.w), h: tall, text: Math.min(was.text || Infinity, is.text || Infinity) };
        if (sizes[l.id].text === Infinity) sizes[l.id].text = 0;
        return Math.max(spill, more);
      };
      const isThere = (l: Layer, at: number) => page.evaluate(async ([source, t]) => {
        await (window as any).__ekc.seek(t);
        const el = (document.getElementById('projection') as HTMLIFrameElement).contentDocument!.querySelector(source) as HTMLElement | null;
        return !!el?.offsetWidth && !!el.offsetHeight;
      }, [l.source!, at] as const);
      const lookAt = async (l: Layer, at: number) => {
        const box = await page.evaluate(async ([id, t]) => { const k = (window as any).__ekc; await k.seek(t); return k.layerBox(id); }, [l.id, at] as const);
        if (!box?.w || !box.h) throw new CliError(`${l.id}: ${l.source} is not in the app at that moment: after its step or, with plays, just before it`);
        const { own, text, spill, picture, whole } = await page.evaluate(standAlone, [l.source!, l.width] as const), c = own.crop ?? {}, k = draft.projection.scale;
        sizes[l.id] = { w: box.w - ((c.left ?? 0) + (c.right ?? 0)) * k, h: box.h - ((c.top ?? 0) + (c.bottom ?? 0)) * k, text: text * k, ...(whole && { whole }), ...(picture && { picture: { x: picture.x * k, y: picture.y * k } }), ...own, ...(l.width && { width: l.width }) };
        return spill;
      };
      for (const l of draft.tracks.layers!) await look(l);
      // Each title at its own time: with plays it comes after its piece.
      for (const c of draft.tracks.captions.filter((x) => x.id.startsWith('moment-')))
        titles[c.id] = await page.evaluate(async ([id, t]) => { const k = (window as any).__ekc; await k.seek(t); return k.captionBox(id)?.w ?? 0; }, [c.id, (c.start + c.end) / 2] as const);
      const widths = narrower({ sizes, titles });
      let again = draft.tracks.layers!.filter((l) => widths[l.id]).map((l) => ({ ...l, width: widths[l.id] }));
      // Again when something in the piece does not get that narrow.
      for (let n = 0; n < 4 && again.length; n++) {
        const layers = draft.tracks.layers!.map((l) => again.find((x) => x.id === l.id) ?? l);
        await page.evaluate((t) => (window as any).__ekc.update(t), { ...draft, tracks: { ...draft.tracks, layers } });
        const wider: Layer[] = [];
        for (const l of again) { const spill = await look(l); if (spill) wider.push({ ...l, width: l.width! + spill }); }
        draft = { ...draft, tracks: { ...draft.tracks, layers } };
        again = wider;
      }
      return { sizes, titles };
    } finally { await browser.close(); }
  });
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
  for (const c of timeline.tracks.captions) if (c.image && !existsSync(join(ws, c.image))) errors.push(`${c.id}: ${c.image} does not exist`);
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

/** After a render: the sound that is missing, and what to ask the user, as brief.md says. */
export function review(ws: string, t: Timeline, io: Io): void {
  const { data } = parseBrief(readFileSync(join(ws, 'brief.md'), 'utf8')), brief = data as Parameters<typeof reviewQuestions>[0];
  for (const w of missingAudio(brief, t)) io.log(`warning: ${w}`);
  const ask = reviewQuestions(brief, t);
  if (ask.length) io.log(`Review with the user (review.interview in brief.md; answers go there, under "## Review"):\n- ${ask.join('\n- ')}`);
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
    review(ws, t, io);
    return r.errors.length || r.failures.length ? 1 : 0;
  });
}
