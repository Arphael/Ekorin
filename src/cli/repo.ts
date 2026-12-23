// The app's repository as `ekorin source` reads it: a folder or a .bundle (a whole repository in one file).
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join, relative, resolve, sep } from 'node:path';
import { git, projectOf } from './workspace.ts';

const succeeds = (f: () => unknown) => { try { f(); return true; } catch { return false; } };
export const hasCommit = (dir: string, commit: string) => succeeds(() => git(dir, ['cat-file', '-e', `${commit}^{commit}`]));

/** Runs `use` with a folder git can read; a bundle is cloned to a temporary one. The repository is only read. */
export function withRepo<T>(path: string, use: (dir: string) => T): T {
  if (!path.endsWith('.bundle')) return use(path);
  const tmp = mkdtempSync(join(tmpdir(), 'ekorin-repo-'));
  try {
    git(tmp, ['clone', '-q', '--mirror', path, 'app']);
    return use(join(tmp, 'app'));
  } finally { rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); }
}

/** A remote without credentials; a local one, or none, gives only the name of the folder. */
export function repoLabel(remote: string, folder: string): string {
  if (/^[\w.-]+@[\w.-]+:[^\\]/.test(remote)) return remote; // git@host:path
  if (/^(https?|ssh|git):\/\//.test(remote) && URL.canParse(remote)) {
    const u = new URL(remote);
    u.username = u.password = u.search = u.hash = '';
    return u.href;
  }
  return basename(folder);
}

/** How the film's files name the repository: never by a path of this machine. */
export function nameRepo(ws: string, path: string, dir: string): string {
  const project = projectOf(ws);
  if (project && resolve(path).startsWith(project + sep)) return relative(ws, path).split(sep).join('/');
  let remote = '';
  try { remote = git(dir, ['remote', 'get-url', 'origin']).trim(); } catch { /* it has none */ }
  return repoLabel(path.endsWith('.bundle') ? '' : remote, path);
}
