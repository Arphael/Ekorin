// ekorin pack: the film in a zip with its version, to deliver it or to go on editing it on another machine.
// It opens in Ekorin's projects/ folder: what can be edited, the last cut with its MP4, and the app's bundle.
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, relative, resolve, sep } from 'node:path';
import { parseArgs } from 'node:util';
import { CliError, findWorkspace, git, lastCut, projectOf, trackedSource, type Io } from '../workspace.ts';

/** What stays out: the local history, the installed app, captures, previews and earlier cuts. */
const OUT = [/^\.(git|history)$/, /^target$/, /^projection\/(node_modules|dist)$/, /^film\/(previews|last-failed-checks)$/, /^film\/[^/]+\/keyframes$/, /^routes\/[^/]+\/evidence\/[^/]+\.png$/];

function filesOf(ws: string, version: string, dir = ''): string[] {
  return readdirSync(join(ws, dir), { withFileTypes: true }).flatMap((e) => {
    const path = dir + e.name;
    if (OUT.some((r) => r.test(path)) || (/^film\/v\d+$/.test(path) && path !== `film/${version}`)) return [];
    return e.isDirectory() ? filesOf(ws, version, `${path}/`) : e.isFile() ? [path] : [];
  });
}

export function pack(args: string[], io: Io): number {
  parseArgs({ args, options: {} });
  const ws = findWorkspace(io.cwd), project = projectOf(ws);
  const version = lastCut(ws);
  if (!version) throw new CliError('no cut to pack yet (run ekorin cut)');

  const place = project ?? ws, root = dirname(place);
  const files = filesOf(ws, version).map((f) => join(ws, f));
  const repo = project && trackedSource(ws)?.repo;
  const bundle = repo?.startsWith('../') ? resolve(ws, repo.endsWith('.bundle') ? repo : `${repo}.bundle`) : null;
  if (bundle && existsSync(bundle)) files.push(bundle);

  const out = join(project ?? root, `${project ? `${basename(project)}-` : ''}${basename(ws)}-${version}.zip`);
  // Git writes the zip, from a repository that lasts only for this: nothing else has to be installed.
  const tmp = mkdtempSync(join(tmpdir(), 'ekorin-pack-'));
  try {
    const at = ['-c', 'core.autocrlf=false', '--git-dir', join(tmp, 'git'), '--work-tree', root];
    const list = join(tmp, 'files');
    writeFileSync(list, files.map((f) => relative(root, f).split(sep).join('/')).join('\0'));
    git(root, [...at, 'init', '-q']);
    git(root, [...at, '--literal-pathspecs', 'add', '-f', `--pathspec-from-file=${list}`, '--pathspec-file-nul']);
    git(root, [...at, 'archive', '--format=zip', '-o', out, git(root, [...at, 'write-tree']).trim()]);
  } finally { rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); }

  io.log(`Packed ${version}: ${out} (${files.length} files)`);
  if (bundle && existsSync(bundle)) io.log(`It includes ${basename(bundle)}, with the app's code and whole history: think twice before sharing a private one.`);
  else io.log(`warning: the app is not in it${bundle ? ` (there is no ${basename(bundle)})` : ''}: whoever opens it needs its repository for ekorin source --restore`);
  const now = join(ws, 'composition', 'timeline.json'), then = join(ws, 'film', version, 'source', 'composition', 'timeline.json');
  if (existsSync(now) && existsSync(then) && !readFileSync(now).equals(readFileSync(then))) io.log(`warning: the composition has changed since ${version}: its MP4 does not show it (run ekorin cut)`);
  return 0;
}
