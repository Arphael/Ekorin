// Workspace helpers (handoff §8): a folder with brief.md and its own local git repository. In a film inside a
// project that repository is .history/, because Ekorin's Git could not track the files next to a .git.
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';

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

const HISTORY = '.history', OWN = ['--git-dir', HISTORY, '--work-tree', '.'];

export function git(dir: string, args: string[], opts: { binary?: boolean; author?: Author } = {}) {
  const r = spawnSync('git', ['-C', dir, ...(existsSync(join(dir, HISTORY, 'HEAD')) ? OWN : []), ...args], { env: envOf(opts.author ?? 'agent'), maxBuffer: 1 << 30, encoding: opts.binary ? 'buffer' : 'utf8' });
  if (r.status !== 0) throw new CliError(`git ${args.join(' ')} failed: ${String(r.stderr).trim()}`);
  return r.stdout as unknown as string;
}

/** The folder of the project a film belongs to (<project>/films/<film>), or null. */
export const projectOf = (ws: string) => (basename(dirname(ws)) === 'films' ? dirname(dirname(ws)) : null);

/** Starts the film's local history with what it has now. */
export function startHistory(dir: string, message: string) {
  const own = projectOf(dir);
  git(dir, [...(own ? OWN : []), 'init', '-q', '-b', 'main']);
  git(dir, ['config', 'core.autocrlf', 'false']);
  if (own) {
    git(dir, ['config', 'core.worktree', '..']); // git wrote an absolute path, and the film may move
    writeFileSync(join(dir, HISTORY, 'info', 'exclude'), 'film/**/*.mp4\n');
  }
  commit(dir, message);
}

export function findWorkspace(start: string): string {
  for (let dir = resolve(start); ; dir = dirname(dir)) {
    if (existsSync(join(dir, 'brief.md'))) {
      if (existsSync(join(dir, '.git')) || existsSync(join(dir, HISTORY, 'HEAD'))) return dir;
      if (projectOf(dir)) { startHistory(dir, "start from Ekorin's copy"); return dir; } // a clone of Ekorin
    }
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

export const SOURCE_FILE = 'source.json';
const readInfo = (file: string): SourceInfo | null => (existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : null);
/** The app the film asks for (versioned with it), and the one that is in target/ (which is not). */
export const trackedSource = (ws: string) => readInfo(join(ws, SOURCE_FILE));
export const extracted = (ws: string) => readInfo(join(ws, 'target', '.ekorin-source.json'));

export function readSource(ws: string): SourceInfo {
  const wanted = trackedSource(ws), here = extracted(ws);
  if (!wanted && !here) throw new CliError('no extraction yet (run ekorin source <repo> <ref> first)');
  if (wanted && (here?.commit !== wanted.commit || here.package !== wanted.package))
    throw new CliError(`target/ ${here ? `has the app at ${here.commit.slice(0, 7)}, not at` : 'does not have the app at'} ${wanted.commit.slice(0, 7)}: run ekorin source --restore`);
  return wanted ?? here!; // films from before source.json only have the second
}

export const frontendDir = (ws: string, s: SourceInfo) => join(ws, 'target', s.package);

/** The app's folder, to start it. Without its own packages Node would take those of a folder above, Ekorin's included. */
export function appDir(ws: string, s: SourceInfo): string {
  const dir = frontendDir(ws, s), file = join(dir, 'package.json');
  const pkg = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {};
  const needs = Object.keys({ ...pkg.dependencies, ...pkg.devDependencies }).length > 0;
  if (needs && ![dir, join(ws, 'target')].some((d) => existsSync(join(d, 'node_modules')) || existsSync(join(d, '.pnp.cjs'))))
    throw new CliError('the app is not installed: run ekorin install');
  return dir;
}

export const ROUTE_NAME = /^[a-z0-9][a-z0-9-]*$/;
export function routeDir(ws: string, route: string | undefined): string {
  if (!route || !ROUTE_NAME.test(route)) throw new CliError('give a route name (lowercase letters, digits and dashes)');
  return join(ws, 'routes', route);
}
