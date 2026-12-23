import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { audioFile, mixAudio, mixFilter, validateAudio, type AudioClip } from './audio.ts';
import { FFMPEG, FFPROBE } from '../tools.ts';

const clip = (over: Partial<AudioClip> = {}): AudioClip =>
  ({ id: 'aud-1', src: '../audio/track.wav', start: 1, in: 0, out: 2, gain: -6, fadeIn: 0.5, fadeOut: 0.5, ...over });

test('audio src: relative to composition/, inside audio/ only', () => {
  assert.equal(audioFile('../audio/track.wav'), 'audio/track.wav');
  assert.equal(audioFile('../audio/sub/x.mp3'), 'audio/sub/x.mp3');
  assert.equal(audioFile('../brief.md'), null);
  assert.equal(audioFile('../audio/../brief.md'), null);
  assert.equal(audioFile('C:/music/x.mp3'), null);
  assert.equal(audioFile('/etc/x.mp3'), null);
});

test('validateAudio: timing, gain, fades, ids, files and licenses', () => {
  const ctx = { duration: 10, exists: () => true, licensed: new Set(['audio/track.wav']) };
  assert.deepEqual(validateAudio([clip()], ctx), []);
  const errs = (c: Partial<AudioClip>, x = ctx) => validateAudio([clip(c)], x).join('\n');
  assert.match(errs({ start: 10 }), /start must be inside the video/);
  assert.match(errs({ in: 3, out: 2 }), /in < out/);
  assert.match(errs({ gain: 20 }), /gain/);
  assert.match(errs({ fadeIn: 1.5, fadeOut: 1 }), /fades are longer than the clip/);
  assert.match(errs({ src: '../brief.md' }), /inside audio\//);
  assert.match(errs({}, { ...ctx, exists: () => false }), /not found/);
  assert.match(errs({}, { ...ctx, licensed: new Set() }), /LICENSES\.md/);
  assert.match(validateAudio([clip(), clip()], ctx).join('\n'), /duplicate id aud-1/);
});

test('mixFilter: trim, gain, fades, delay, mix, cut to the video length', () => {
  const f = mixFilter([clip(), clip({ id: 'aud-2', start: 9, in: 5, out: 8, gain: 0, fadeIn: 0, fadeOut: 0 })], 10);
  assert.equal(f,
    '[1:a]atrim=start=0:end=2,asetpts=PTS-STARTPTS,volume=-6dB,afade=t=in:st=0:d=0.5,afade=t=out:st=1.5:d=0.5,adelay=1000:all=1[a0];' +
    '[2:a]atrim=start=5:end=6,asetpts=PTS-STARTPTS,volume=0dB,adelay=9000:all=1[a1];' +
    '[a0][a1]amix=inputs=2:normalize=0:duration=longest,apad,atrim=end=10[aout]');
});

// Real FFmpeg: a 2 s tone starting at 1 s over a 3 s silent video.
const work = mkdtempSync(join(tmpdir(), 'ekorin-audio-'));
after(() => rmSync(work, { recursive: true, force: true }));
const ff = (...a: string[]) => spawnSync(FFMPEG, ['-y', '-hide_banner', '-loglevel', 'error', ...a], { encoding: 'utf8' });

test('mixAudio adds the track without re-encoding the video', async () => {
  mkdirSync(join(work, 'audio'));
  mkdirSync(join(work, 'composition'));
  assert.equal(ff('-f', 'lavfi', '-i', 'sine=frequency=440:duration=4', join(work, 'audio', 'track.wav')).status, 0);
  const video = join(work, 'film.mp4');
  assert.equal(ff('-f', 'lavfi', '-i', 'color=c=black:s=64x64:r=10:d=3', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', video).status, 0);
  const before = spawnSync(FFPROBE, ['-v', 'error', '-show_entries', 'stream=codec_type,nb_frames', '-of', 'csv=p=0', video], { encoding: 'utf8' }).stdout.trim();

  await mixAudio({ video, workspace: work, duration: 3, clips: [clip({ fadeIn: 0, fadeOut: 0, gain: 0 })] });
  const probe = (entries: string) => spawnSync(FFPROBE, ['-v', 'error', '-show_entries', `stream=${entries}`, '-of', 'csv=p=0', video], { encoding: 'utf8' }).stdout.trim().split(/\r?\n/);
  assert.equal(probe('codec_type,nb_frames')[0], before, 'video stream copied as is');
  const [type, dur] = probe('codec_type,duration')[1].split(',');
  assert.equal(type, 'audio');
  assert.ok(Math.abs(Number(dur) - 3) < 0.1, `audio lasts the video: ${dur}`);
  // Silence before 1 s, tone after.
  const db = (ss: string) => { const r = spawnSync(FFMPEG, ['-hide_banner', '-ss', ss, '-t', '0.8', '-i', video, '-af', 'volumedetect', '-f', 'null', '-'], { encoding: 'utf8' }); const m = r.stderr.match(/mean_volume: (-?[\d.]+|-inf) dB/); return m ? (m[1] === '-inf' ? -Infinity : Number(m[1])) : NaN; };
  assert.ok(db('0.1') < -60, `silent before the clip: ${db('0.1')}`);
  assert.ok(db('1.5') > -30, `tone during the clip: ${db('1.5')}`);
});
