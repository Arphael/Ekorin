// ekorin check: the automatic checks of doc 02 §7 on the composition's keyframes.
// ekorin cut [--workers n]: a versioned cut film/vNNN/ (handoff §9), only when the brief, the evidence
// and every check pass. A cut is never overwritten.
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { parseArgs } from 'node:util';
import { CliError, commit, findWorkspace, git, readSource, routeDir, type Io } from '../workspace.ts';
import { parseBrief, validateBrief } from '../../brief/brief.ts';
import { contractHash } from '../../simulator/hash.ts';
import { ffmpegAvailable, renderComposition } from '../../render/render.ts';
import { formatChecks, runChecks } from '../../checks/run.ts';
import { nextVersion } from '../../checks/checks.ts';
import { licensedAudio } from './brief.ts';
import { prepare, session } from './compose.ts';

const readJson = <T>(file: string): T => JSON.parse(readFileSync(file, 'utf8'));

function briefChecks(ws: string) {
  const data = (parseBrief(readFileSync(join(ws, 'brief.md'), 'utf8')).data ?? {}) as {
    campaign?: { platforms?: unknown }; video?: { safe_zone?: unknown };
  };
  return { platforms: data.campaign?.platforms, safe_zone: data.video?.safe_zone };
}

export async function check(args: string[], io: Io): Promise<number> {
  parseArgs({ args, options: {} });
  const ws = findWorkspace(io.cwd);
  return session(ws, undefined, async (url, timeline, routes) => {
    const r = await runChecks({ url, timeline, routes, brief: briefChecks(ws) });
    io.log(formatChecks(r));
    io.log(r.ok ? 'All checks pass.' : 'Some checks fail.');
    return r.ok ? 0 : 1;
  });
}

/** Everything a cut needs before the browser starts; each problem is listed. */
function cutBlockers(ws: string): string[] {
  const out: string[] = [];
  const b = validateBrief(parseBrief(readFileSync(join(ws, 'brief.md'), 'utf8')), { exists: (p) => existsSync(join(ws, p)), licensed: licensedAudio(ws) });
  out.push(...b.errors.map((e) => `brief: ${e}`), ...b.pending.map((p) => `brief pending: ${p}`));
  const { timeline, source } = prepare(ws);
  for (const route of new Set(timeline.scenes.map((s) => s.route))) {
    const dir = routeDir(ws, route);
    const file = join(dir, 'evidence', 'verify.json');
    if (!existsSync(file)) { out.push(`route ${route} has no evidence (ekorin verify ${route})`); continue; }
    const ev = readJson<{ ok: boolean; sourceCommit: string; contractHash: string }>(file);
    const contract = readJson<{ seed: string }>(join(dir, 'api-contract.json'));
    if (!ev.ok) out.push(`route ${route}: the last verification failed`);
    if (ev.sourceCommit !== source.commit) out.push(`route ${route}: evidence is from source ${ev.sourceCommit.slice(0, 7)}, current is ${source.commit.slice(0, 7)}`);
    if (ev.contractHash !== contractHash(contract as never, readJson(join(dir, contract.seed)))) out.push(`route ${route}: the contract changed after the verification`);
  }
  for (const c of timeline.tracks.captions.filter((c) => c.important)) {
    if (!c.evidence) out.push(`caption ${c.id} is important and has no evidence`);
    else if (!existsSync(join(ws, c.evidence))) out.push(`caption ${c.id}: evidence ${c.evidence} does not exist`);
  }
  return out;
}

export async function cut(args: string[], io: Io): Promise<number> {
  const { values } = parseArgs({ args, options: { workers: { type: 'string', default: '2' } } });
  const ws = findWorkspace(io.cwd);
  if (!ffmpegAvailable()) throw new CliError('ffmpeg was not found on PATH');
  const blockers = cutBlockers(ws);
  if (blockers.length) throw new CliError(`no cut:\n- ${blockers.join('\n- ')}`);

  commit(ws, 'before cut');
  const workspaceCommit = git(ws, ['rev-parse', 'HEAD']).trim();
  const filmDir = join(ws, 'film');
  mkdirSync(filmDir, { recursive: true });
  const version = nextVersion(readdirSync(filmDir));
  const dir = join(filmDir, version);
  const source = readSource(ws);

  const staging = mkdtempSync(join(tmpdir(), 'ekorin-keyframes-'));
  try {
  return await session(ws, undefined, async (url, t, routes) => {
    const brief = briefChecks(ws);
    const checks = await runChecks({ url, timeline: t, routes, brief, imagesDir: staging });
    if (!checks.ok) {
      io.log(formatChecks(checks));
      cpSync(staging, join(ws, 'film', 'last-failed-checks'), { recursive: true });
      throw new CliError('no cut: some checks fail (keyframes in film/last-failed-checks/)');
    }
    mkdirSync(dir);
    cpSync(staging, join(dir, 'keyframes'), { recursive: true });
    const r = await renderComposition({ url, width: t.video.width, height: t.video.height, fps: t.video.fps, duration: t.video.duration, out: join(dir, 'film.mp4'), workers: Number(values.workers) });
    if (r.errors.length || r.failures.length) throw new CliError(`render failed in ${version}: ${[...r.errors, ...(r.failures as { detail: string }[]).map((f) => f.detail)].join('; ')}`);
    writeFileSync(join(dir, 'frames.sha256'), r.hashes.join('\n') + '\n');

    const src = join(dir, 'source');
    mkdirSync(src);
    cpSync(join(ws, 'brief.md'), join(src, 'brief.md'));
    cpSync(join(ws, 'composition'), join(src, 'composition'), { recursive: true });
    const evidence = [];
    for (const route of Object.keys(routes)) {
      const rd = routeDir(ws, route);
      const contract = readJson<{ seed: string }>(join(rd, 'api-contract.json'));
      for (const f of ['steps.json', 'api-contract.json', contract.seed, 'evidence/verify.json']) cpSync(join(rd, f), join(src, 'routes', route, f), { recursive: true });
      const ev = readJson<Record<string, unknown>>(join(rd, 'evidence', 'verify.json'));
      evidence.push({ route, file: `source/routes/${route}/evidence/verify.json`, ok: ev.ok, simulated: true, sourceCommit: ev.sourceCommit, contractHash: ev.contractHash });
    }
    const report = {
      format: 'ekorin.report/1', version, createdAt: new Date().toISOString(),
      source: { repo: source.repo, ref: source.ref, commit: source.commit }, workspaceCommit,
      video: t.video, render: { frames: r.frames, msPerFrame: r.msPerFrame, film: 'film.mp4', hashes: 'frames.sha256' },
      evidence, checks: { safeArea: checks.safeArea, safeAreaSources: checks.safeAreaSources, keyframes: checks.keyframes }, visualReview: [],
    };
    writeFileSync(join(dir, 'report.json'), JSON.stringify(report, null, 2) + '\n');
    writeFileSync(join(dir, 'storyboard.md'), storyboard(version, t, checks.keyframes));

    const versionsFile = join(filmDir, 'versions.json');
    const versions = existsSync(versionsFile) ? readJson<{ cuts: unknown[]; latestVerified: string | null }>(versionsFile) : { cuts: [], latestVerified: null };
    versions.cuts.push({ version, createdAt: report.createdAt, workspaceCommit, sourceCommit: source.commit, film: `film/${version}/film.mp4` });
    versions.latestVerified = version;
    writeFileSync(versionsFile, JSON.stringify(versions, null, 2) + '\n');
    commit(ws, `cut ${version}`);
    io.log(`Cut ${version}: film/${version}/film.mp4 (${r.frames} frames, ${checks.keyframes.length} keyframes checked)`);
    return 0;
  });
  } finally {
    rmSync(staging, { recursive: true, force: true });
  }
}

function storyboard(version: string, t: { scenes: { id: string; route: string; start: number; end: number }[]; tracks: { captions: { start: number; end: number; text: string }[] } }, kfs: { t: number; reason: string; image?: string }[]): string {
  const lines = [`# Storyboard ${version}`, ''];
  for (const s of t.scenes) {
    lines.push(`## Scene ${s.id} (${s.route}, ${s.start}-${s.end} s)`, '');
    for (const c of t.tracks.captions.filter((c) => c.start >= s.start && c.start < s.end)) lines.push(`- ${c.start}-${c.end} s caption: ${c.text}`);
    lines.push('');
    for (const k of kfs.filter((k) => k.t >= s.start && k.t < s.end)) lines.push(`![${k.t.toFixed(2)} s ${k.reason}](keyframes/${k.image})`);
    lines.push('');
  }
  return lines.join('\n');
}
