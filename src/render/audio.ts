// Audio track of the timeline (doc 02 §2, §6): validated against the workspace and mixed into the
// rendered film in a second FFmpeg pass that copies the video stream.
import { spawn } from 'node:child_process';
import { renameSync, rmSync } from 'node:fs';
import { join, posix } from 'node:path';
import { FFMPEG } from '../tools.ts';

export interface AudioClip {
  id: string;
  src: string;      // relative to composition/, e.g. ../audio/track.mp3
  start: number;    // film time where the clip begins
  in: number;       // source time where the clip starts
  out: number;      // source time where it ends
  gain?: number;    // dB
  fadeIn?: number;
  fadeOut?: number;
}

/** Workspace path (audio/...) of a clip's src, or null when it points outside audio/. */
export function audioFile(src: string): string | null {
  if (typeof src !== 'string' || /^[a-zA-Z]:|^[\\/]/.test(src)) return null;
  const p = posix.normalize(posix.join('composition', src.replace(/\\/g, '/')));
  return p.startsWith('audio/') ? p : null;
}

const num = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

export function validateAudio(clips: AudioClip[], ctx: { duration: number; exists(path: string): boolean; licensed: Set<string> }): string[] {
  const errors: string[] = [];
  const ids = new Set<string>();
  for (const c of clips) {
    const err = (m: string) => errors.push(`${c.id}: ${m}`);
    if (ids.has(c.id)) errors.push(`audio: duplicate id ${c.id}`);
    ids.add(c.id);
    if (!num(c.start) || c.start < 0 || c.start >= ctx.duration) err('start must be inside the video');
    if (!num(c.in) || !num(c.out) || c.in < 0 || c.in >= c.out) err('needs 0 <= in < out (seconds of the source)');
    if (c.gain !== undefined && (!num(c.gain) || c.gain < -60 || c.gain > 12)) err('gain must be between -60 and 12 dB');
    const fi = c.fadeIn ?? 0, fo = c.fadeOut ?? 0;
    if (!num(fi) || !num(fo) || fi < 0 || fo < 0) err('fades must be >= 0');
    else if (num(c.in) && num(c.out) && fi + fo > c.out - c.in) err('fades are longer than the clip');
    const file = audioFile(c.src);
    if (!file) { err(`src ${c.src} must point inside audio/ (relative to composition/)`); continue; }
    if (!ctx.exists(file)) err(`${file} not found in the workspace`);
    else if (!ctx.licensed.has(file)) err(`${file} has no row in audio/LICENSES.md (origin and license)`);
  }
  return errors;
}

const s = (n: number) => String(Math.round(n * 1000) / 1000);

/** filter_complex for inputs 1..n (input 0 is the video); the mix is padded and cut to the film. */
export function mixFilter(clips: AudioClip[], duration: number): string {
  const parts = clips.map((c, i) => {
    const len = Math.min(c.out - c.in, duration - c.start);
    const chain = [`atrim=start=${s(c.in)}:end=${s(c.in + len)}`, 'asetpts=PTS-STARTPTS', `volume=${s(c.gain ?? 0)}dB`];
    if (c.fadeIn) chain.push(`afade=t=in:st=0:d=${s(c.fadeIn)}`);
    if (c.fadeOut) chain.push(`afade=t=out:st=${s(len - c.fadeOut)}:d=${s(c.fadeOut)}`);
    chain.push(`adelay=${Math.round(c.start * 1000)}:all=1`);
    return `[${i + 1}:a]${chain.join(',')}[a${i}]`;
  });
  const labels = clips.map((_, i) => `[a${i}]`).join('');
  return `${parts.join(';')};${labels}amix=inputs=${clips.length}:normalize=0:duration=longest,apad,atrim=end=${s(duration)}[aout]`;
}

/** Replaces `video` with the same video stream plus the mixed AAC track. */
export async function mixAudio(o: { video: string; workspace: string; duration: number; clips: AudioClip[] }): Promise<void> {
  if (!o.clips.length) return;
  const tmp = `${o.video}.audio.mp4`;
  const inputs = o.clips.flatMap((c) => ['-i', join(o.workspace, audioFile(c.src)!)]);
  const args = ['-y', '-hide_banner', '-loglevel', 'error', '-i', o.video, ...inputs,
    '-filter_complex', mixFilter(o.clips, o.duration), '-map', '0:v', '-map', '[aout]',
    '-c:v', 'copy', '-c:a', 'aac', '-b:a', '192k', '-t', s(o.duration), '-movflags', '+faststart', tmp];
  const ff = spawn(FFMPEG, args);
  let stderr = '';
  ff.stderr.on('data', (d) => { stderr += d; });
  const code = await new Promise<number | null>((r) => ff.on('close', r));
  if (code !== 0) { rmSync(tmp, { force: true }); throw new Error(`ffmpeg audio mix failed: ${stderr.trim()}`); }
  renameSync(tmp, o.video);
}
