// ekorin kit: the campaign pieces of the last cut, in film/vNNN/kit/ (doc 02 §20): a cover, a still per
// moment, subtitles, a loop without sound and the publication texts, which the agent writes in copy.md.
import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, cpSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { CliError, commit, findWorkspace, lastCut, type Io } from '../workspace.ts';
import { parseBrief } from '../../brief/brief.ts';
import type { Timeline } from '../../compose/timeline.ts';
import { blankCopy, copyProblems, coverAt, cues, loopPart, stills, toSrt, toVtt } from '../../kit/kit.ts';
import { FFMPEG, NO_FFMPEG, ffmpegAvailable } from '../../tools.ts';

function ffmpeg(args: string[]) {
  const r = spawnSync(FFMPEG, ['-y', '-hide_banner', '-loglevel', 'error', ...args], { encoding: 'utf8' });
  if (r.status !== 0) throw new CliError(`ffmpeg failed: ${r.stderr?.trim() || r.error?.message}`);
}

/** The steps that passed, by route, in the evidence the cut keeps. */
function verified(source: string): Record<string, string[]> {
  const routes = join(source, 'routes');
  if (!existsSync(routes)) return {};
  return Object.fromEntries(readdirSync(routes).filter((r) => existsSync(join(routes, r, 'evidence', 'verify.json'))).map((r) => {
    const ev = JSON.parse(readFileSync(join(routes, r, 'evidence', 'verify.json'), 'utf8')) as { steps?: { id: string; ok: boolean }[] };
    return [r, (ev.steps ?? []).filter((s) => s.ok).map((s) => s.id)];
  }));
}

export function kit(args: string[], io: Io): number {
  parseArgs({ args, options: {} });
  const ws = findWorkspace(io.cwd), version = lastCut(ws);
  if (!version) throw new CliError('no cut to take the pieces from yet (run ekorin cut)');
  if (!ffmpegAvailable()) throw new CliError(NO_FFMPEG);
  const cut = join(ws, 'film', version), film = join(cut, 'film.mp4'), source = join(cut, 'source');
  if (!existsSync(film)) throw new CliError(`film/${version}/film.mp4 is not here: only the machine that made the cut, or its zip, has it`);
  const tl = JSON.parse(readFileSync(join(source, 'composition', 'timeline.json'), 'utf8')) as Timeline, { fps, duration } = tl.video;
  const brief = parseBrief(readFileSync(join(source, 'brief.md'), 'utf8')).data as { campaign?: { platforms?: string[] | null }; audio?: { voice?: string | null } } | null;
  const platforms = brief?.campaign?.platforms ?? [];

  const copy = join(ws, 'copy.md'), written = existsSync(copy);
  if (written) {
    const problems = copyProblems(readFileSync(copy, 'utf8'), { platforms, seconds: duration, evidence: verified(source) });
    if (problems.length) throw new CliError(`no kit, copy.md needs changes:\n- ${problems.join('\n- ')}`);
  }

  const tmp = mkdtempSync(join(tmpdir(), 'ekorin-kit-'));
  try {
    const still = (t: number, name: string) => ffmpeg(['-ss', String(Math.max(0, t - 0.25 / fps)), '-i', film, '-frames:v', '1', join(tmp, `${name}.png`)]);
    still(coverAt(tl), 'cover');
    for (const s of stills(tl)) still(s.t, s.name);
    const texts = cues(tl);
    if (texts.length) { writeFileSync(join(tmp, 'captions.srt'), toSrt(texts)); writeFileSync(join(tmp, 'captions.vtt'), toVtt(texts)); }
    const loop = loopPart(tl);
    if (loop) {
      // It starts `fade` seconds in, and its end melts into what comes before that: the last frame meets the first.
      const { start, seconds, fade } = loop, part = (a: number, b: number) => `trim=start=${a}:end=${b},setpts=PTS-STARTPTS,fps=${fps},settb=AVTB`;
      ffmpeg(['-i', film, '-filter_complex', `[0:v]split[a][b];[a]${part(start + fade, start + seconds + fade)}[long];[b]${part(start, start + fade)}[head];[long][head]xfade=transition=fade:duration=${fade}:offset=${seconds - fade},format=yuv420p[v]`,
        '-map', '[v]', '-an', '-c:v', 'libx264', '-crf', '20', '-preset', 'medium', '-movflags', '+faststart', join(tmp, 'loop.mp4')]);
    }
    if (written) copyFileSync(copy, join(tmp, 'copy.md'));
    const dir = join(cut, 'kit');
    rmSync(dir, { recursive: true, force: true });
    mkdirSync(dir);
    cpSync(tmp, dir, { recursive: true });
    if (!written) writeFileSync(copy, blankCopy(platforms));
    commit(ws, `kit ${version}`);
    io.log(`Kit of ${version}: film/${version}/kit/ (${readdirSync(dir).sort().join(', ')})`);
    if (!loop) io.log(`warning: the film lasts ${duration} s, too short for a loop of 6`);
    if (!texts.length) io.log('warning: the film has no texts, so there are no subtitles');
    if (brief?.audio?.voice) io.log('warning: audio.voice: the subtitles have the titles of the film, not what the voice says: add it by hand before publishing them');
    if (!written) io.log(`copy.md is there to be written${platforms.length ? `, for ${platforms.join(', ')}` : ' (campaign.platforms is empty in the brief)'}: then run ekorin kit again`);
  } finally { rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); }
  return 0;
}
