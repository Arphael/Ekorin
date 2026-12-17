// The app's dev server inside target/: started for verify, preview and render, stopped by our own pid.
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { CliError } from './workspace.ts';

const up = async (url: string) => { try { return (await fetch(url)).status < 500; } catch { return false; } };

export async function startDevServer(cwd: string, command: string, url: string): Promise<ChildProcess> {
  if (await up(url)) throw new CliError(`${url} is already in use: stop that server first (Ekorin never reuses one)`);
  const child = spawn(command, { cwd, shell: true, stdio: 'ignore', detached: process.platform !== 'win32' });
  const end = Date.now() + 60_000;
  while (!(await up(url))) {
    if (child.exitCode !== null) throw new CliError(`dev server exited with ${child.exitCode}: ${command}`);
    if (Date.now() > end) { stopDevServer(child); throw new CliError(`dev server did not answer at ${url} within 60 s`); }
    await new Promise((r) => setTimeout(r, 250));
  }
  return child;
}

export function stopDevServer(child: ChildProcess) {
  if (child.exitCode !== null || !child.pid) return;
  // The shell spawns the real server as a child: stop the whole tree, by our own pid only.
  if (process.platform === 'win32') spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
  else try { process.kill(-child.pid, 'SIGTERM'); } catch { /* already gone */ }
}
