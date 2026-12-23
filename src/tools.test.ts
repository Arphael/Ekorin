// FFmpeg and Chromium are Ekorin's own (.tools/), pinned and checked; doctor names what is missing.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { installFfmpeg } from './tools.ts';

const ROOT = join(import.meta.dirname, '..');
const work = mkdtempSync(join(tmpdir(), 'ekorin-tools-'));
const windows = process.platform === 'win32';

// A zip laid out like the real build.
mkdirSync(join(work, 'src', 'ffmpeg-x', 'bin'), { recursive: true });
for (const f of ['bin/ffmpeg.exe', 'bin/ffprobe.exe', 'bin/ffplay.exe', 'LICENSE']) writeFileSync(join(work, 'src', 'ffmpeg-x', f), f);
if (windows) spawnSync(join(process.env.SystemRoot!, 'System32', 'tar.exe'), ['-a', '-cf', join(work, 'build.zip'), '-C', join(work, 'src'), 'ffmpeg-x']);
const zip = windows ? readFileSync(join(work, 'build.zip')) : Buffer.alloc(0);
const server = createServer((req, res) => { if (req.url === '/build.zip') res.end(zip); else res.writeHead(404).end(); });
await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
after(() => { server.closeAllConnections(); server.close(); rmSync(work, { recursive: true, force: true }); });

const cli = (args: string[], env: Record<string, string>) =>
  spawnSync(process.execPath, [join(ROOT, 'bin', 'ekorin.mjs'), ...args], { encoding: 'utf8', env: { SystemRoot: process.env.SystemRoot, TEMP: tmpdir(), ...env } as NodeJS.ProcessEnv });

test('the FFmpeg download is checked before it is unpacked', { skip: !windows }, async () => {
  const sha256 = createHash('sha256').update(zip).digest('hex');
  const dir = join(work, 'tools', 'ffmpeg');
  await assert.rejects(installFfmpeg({ url: `${base}/build.zip`, sha256: '0'.repeat(64), dir }), /SHA-256/);
  assert.deepEqual(readdirSync(join(work, 'tools')), [], 'a rejected download leaves nothing');
  await assert.rejects(installFfmpeg({ url: `${base}/none.zip`, sha256, dir }), /404/);
  await installFfmpeg({ url: `${base}/build.zip`, sha256, dir });
  assert.deepEqual(readdirSync(dir).sort(), ['LICENSE', 'ffmpeg.exe', 'ffprobe.exe']);
  assert.deepEqual(readdirSync(join(work, 'tools')), ['ffmpeg']);
});

test('doctor names each missing tool, and does not take FFmpeg from the PATH', { skip: !windows }, () => {
  const r = cli(['doctor'], { EKORIN_TOOLS: join(work, 'empty'), PATH: join(ROOT, '.tools', 'ffmpeg-9.0.2') });
  assert.equal(r.status, 1);
  for (const name of ['Git', 'FFmpeg', 'Chromium']) assert.match(r.stdout, new RegExp(`missing +${name}`));
  assert.match(r.stdout, /ekorin setup/);
  assert.equal(existsSync(join(work, 'empty')), false, 'doctor installs nothing');
});

test('doctor passes with the tools that ekorin setup installs', () => {
  const r = cli(['doctor'], { PATH: process.env.PATH! });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.doesNotMatch(r.stdout, /missing/);
});
