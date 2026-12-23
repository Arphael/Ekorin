// The programs Ekorin runs, in its own folder and with fixed versions (independent-project): FFmpeg and
// Chromium live in .tools/ and `ekorin setup` puts them there. Nothing is taken from the user's PATH or
// Playwright's shared cache. Import chromium from here: Playwright reads its folder when it loads.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createWriteStream, existsSync, mkdirSync, mkdtempSync, readdirSync, renameSync, rmSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';

const ROOT = resolve(import.meta.dirname, '..');
const TOOLS = process.env.EKORIN_TOOLS ?? join(ROOT, '.tools'); // the variable is for the tests
process.env.PLAYWRIGHT_BROWSERS_PATH = join(TOOLS, 'browsers');
export const { chromium } = await import('playwright');

const VERSION = '9.0.2';
const BUILD = {
  url: `https://github.com/GyanD/codexffmpeg/releases/download/${VERSION}/ffmpeg-${VERSION}-full_build.zip`,
  sha256: '759d0a9831c436a0eb331ad36f236c06cb04aaa0005da46571f0e9d3d9206f6b',
  dir: join(TOOLS, `ffmpeg-${VERSION}`),
};
// Only Windows is supported (docs/prototype-results.md); elsewhere the system's FFmpeg is used.
const windows = process.platform === 'win32';
export const FFMPEG = windows ? join(BUILD.dir, 'ffmpeg.exe') : 'ffmpeg';
export const FFPROBE = windows ? join(BUILD.dir, 'ffprobe.exe') : 'ffprobe';
export const NO_FFMPEG = 'FFmpeg is missing: run ekorin setup';

const runs = (program: string, arg: string) => spawnSync(program, [arg], { stdio: 'ignore' }).status === 0;
export const ffmpegAvailable = () => runs(FFMPEG, '-version');

/** Downloads a build, checks its SHA-256 and only then unpacks the programs and the license into `dir`. */
export async function installFfmpeg({ url, sha256, dir } = BUILD): Promise<void> {
  mkdirSync(dirname(dir), { recursive: true });
  const tmp = mkdtempSync(join(dirname(dir), 'tmp-'));
  try {
    const res = await fetch(url);
    if (!res.ok || !res.body) throw new Error(`${url} answered ${res.status}`);
    const zip = join(tmp, 'build.zip'), hash = createHash('sha256');
    await pipeline(Readable.fromWeb(res.body as never), new Transform({ transform(c, _e, done) { hash.update(c); done(null, c); } }), createWriteStream(zip));
    const got = hash.digest('hex');
    if (got !== sha256) throw new Error(`the FFmpeg download was discarded: its SHA-256 is ${got}, not ${sha256}`);
    // Windows' own tar reads zip files; the one of Git for Windows, often first on the PATH, does not.
    const tar = spawnSync(join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'tar.exe'), ['-xf', zip, '-C', tmp], { encoding: 'utf8' });
    if (tar.status !== 0) throw new Error(`cannot unpack FFmpeg: ${tar.stderr ?? tar.error?.message}`);
    const build = join(tmp, readdirSync(tmp).find((f) => f !== 'build.zip')!), ready = join(tmp, 'ready');
    mkdirSync(ready);
    for (const f of ['bin/ffmpeg.exe', 'bin/ffprobe.exe', 'LICENSE']) renameSync(join(build, f), join(ready, f.replace('bin/', '')));
    rmSync(dir, { recursive: true, force: true });
    renameSync(ready, dir);
  } finally { rmSync(tmp, { recursive: true, force: true }); }
}

/** The Chromium of the installed Playwright version, which checks what it already has. */
export function installChromium(): void {
  const r = spawnSync(process.execPath, [join(ROOT, 'node_modules', 'playwright', 'cli.js'), 'install', '--only-shell', 'chromium'], { stdio: 'inherit' });
  if (r.status !== 0) throw new Error('Chromium could not be installed');
}

export interface Tool { name: string; ok: boolean; fix: string }
/** What Ekorin needs; each program is started, not only looked for. */
export async function tools(): Promise<Tool[]> {
  let browser = false;
  if (existsSync(process.env.PLAYWRIGHT_BROWSERS_PATH!)) try { await (await chromium.launch()).close(); browser = true; } catch { /* missing or broken */ }
  return [
    { name: 'Git', ok: runs('git', '--version'), fix: 'install it from https://git-scm.com' },
    { name: `FFmpeg ${VERSION}`, ok: ffmpegAvailable() && (!windows || runs(FFPROBE, '-version')), fix: 'run ekorin setup' },
    { name: 'Chromium', ok: browser, fix: 'run ekorin setup' },
  ];
}
