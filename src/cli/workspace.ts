// Workspace helpers (handoff §8): a folder with brief.md and its own local git repository.
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';

export interface Io {
  cwd: string; log(s: string): void; error(s: string): void;
  /** Long-running commands (preview) stop when this settles; default: Ctrl+C or SIGTERM. */
  until?: Promise<void>;
}
export class CliError extends Error {}

// Commits never depend on the user's git config (handoff §8.1.b). Two authors: the agent (CLI) and
// studio (Ekorin Studio, doc 03 §3); the history tells their edits apart.
export type Author = 'agent' | 'studio';
const envOf = (a: Author) => ({
  ...process.env,
  GIT_AUTHOR_NAME: a, GIT_AUTHOR_EMAIL: `${a}@ekorin.local`,
  GIT_COMMITTER_NAME: a, GIT_COMMITTER_EMAIL: `${a}@ekorin.local`,
});

export function git(dir: string, args: string[], opts: { binary?: boolean; author?: Author } = {}) {
  const r = spawnSync('git', ['-C', dir, ...args], { env: envOf(opts.author ?? 'agent'), maxBuffer: 1 << 30, encoding: opts.binary ? 'buffer' : 'utf8' });
  if (r.status !== 0) throw new CliError(`git ${args.join(' ')} failed: ${String(r.stderr).trim()}`);
  return r.stdout as unknown as string;
}

export function findWorkspace(start: string): string {
  for (let dir = resolve(start); ; dir = dirname(dir)) {
    if (existsSync(join(dir, 'brief.md')) && existsSync(join(dir, '.git'))) return dir;
    if (dirname(dir) === dir) throw new CliError('not inside an Ekorin workspace (run ekorin init first)');
  }
}

/** Stages everything (or only `paths`) and commits; does nothing when there is no staged change. */
export function commit(ws: string, message: string, opts: { author?: Author; paths?: string[] } = {}) {
  git(ws, ['add', '-A', '--', ...(opts.paths ?? ['.'])]);
  if (git(ws, ['diff', '--cached', '--name-only']).trim()) git(ws, ['commit', '-q', '-m', message], { author: opts.author });
}

export interface SourceInfo {
  repo: string; ref: string; commit: string; package: string; paths: string[];
  dev: { command: string; url: string } | null;
}

export function readSource(ws: string): SourceInfo {
  const file = join(ws, 'target', '.ekorin-source.json');
  if (!existsSync(file)) throw new CliError('no extraction yet (run ekorin source <repo> <ref> first)');
  return JSON.parse(readFileSync(file, 'utf8'));
}

export const frontendDir = (ws: string, s: SourceInfo) => join(ws, 'target', s.package);

export const ROUTE_NAME = /^[a-z0-9][a-z0-9-]*$/;
export function routeDir(ws: string, route: string | undefined): string {
  if (!route || !ROUTE_NAME.test(route)) throw new CliError('give a route name (lowercase letters, digits and dashes)');
  return join(ws, 'routes', route);
}
