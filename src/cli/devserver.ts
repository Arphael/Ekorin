// The app's dev server inside target/: started for verify, preview and render, stopped by our own pid.
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { ENV_HINT, projectEnv } from './env.ts';
import { CliError } from './workspace.ts';

/** What follows `server` in a vite config: its own port, not that of the preview or of a proxy. */
function vitePort(config: string): number | 'unread' | null {
  const text = config.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`])\/\/.*$/gm, '$1');
  const start = text.match(/\bserver\s*:\s*\{/);
  if (!start) return null;
  let depth = 1, own = '';
  for (const c of text.slice(start.index! + start[0].length)) {
    if (c === '}') depth--;
    if (!depth) break;
    if (depth === 1) own += c;
    if (c === '{') depth++;
  }
  const port = own.match(/\bport\s*:\s*(\d+)?/);
  return port ? (port[1] ? Number(port[1]) : 'unread') : null;
}

// Frameworks built on vite come before it: they have their own port.
const DEFAULT_PORTS: [string, number][] = [['next', 3000], ['nuxt', 3000], ['astro', 4321], ['@angular/cli', 4200], ['react-scripts', 3000], ['@vue/cli-service', 8080], ['vite', 5173]];
interface Package { scripts?: Record<string, string>; dependencies?: Record<string, string>; devDependencies?: Record<string, string> }

/** Where the dev server will answer, from the project's files (nothing is run). from: the clue, null when there is none. */
export function devUrlOf(command: string, pkg: Package, viteConfig: string): { url: string; from: string | null } {
  const at = (port: number | string, from: string | null) => ({ url: `http://localhost:${port}`, from });
  const script = command.match(/^(?:npm|pnpm|yarn)\s+(?:run\s+)?([\w:-]+)/)?.[1];
  const text = `${command} ${(script && pkg.scripts?.[script]) ?? ''}`;
  const flag = text.match(/(?:^|\s)(?:--port|-p)[=\s]+(\d+)/) ?? text.match(/(?:^|\s)PORT=(\d+)/);
  if (flag) return at(flag[1], 'the dev command');
  const port = vitePort(viteConfig);
  if (typeof port === 'number') return at(port, 'server.port of the vite config');
  const deps = { ...pkg.dependencies, ...pkg.devDependencies };
  const known = port === 'unread' ? undefined : DEFAULT_PORTS.find(([name]) => deps[name]);
  return known ? at(known[1], `default of ${known[0]}`) : at(5173, null);
}

const up = async (url: string) => { try { return (await fetch(url)).status < 500; } catch { return false; } };

export async function startDevServer(cwd: string, command: string, url: string): Promise<ChildProcess> {
  if (await up(url)) throw new CliError(`${url} is already in use: stop that server first (Ekorin never reuses one)`);
  const child = spawn(command, { cwd, env: projectEnv(), shell: true, stdio: 'ignore', detached: process.platform !== 'win32' });
  const end = Date.now() + 60_000;
  while (!(await up(url))) {
    if (child.exitCode !== null) throw new CliError(`dev server exited with ${child.exitCode}: ${command}\n${ENV_HINT}`);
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
