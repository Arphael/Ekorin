// handoff §4.3 and §8.4: resolve the ref, extract the frontend with git archive into target/.
// The person's repository is only read: no checkout, no index or ref changes. What the film needs to get the
// same files again goes in source.json, which it versions; --restore reads it.
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { spawnSync } from 'node:child_process';
import { CliError, SOURCE_FILE, commit as commitWs, extracted, findWorkspace, git, projectOf, trackedSource, type Io, type SourceInfo } from '../workspace.ts';
import { hasCommit, nameRepo, withRepo } from '../repo.ts';
import { setSourceInBrief } from '../../brief/brief.ts';
import { extractTar } from '../tar.ts';
import { devUrlOf } from '../devserver.ts';

const ROOT_FILES = ['package.json', 'package-lock.json', 'npm-shrinkwrap.json', 'pnpm-lock.yaml', 'pnpm-workspace.yaml', 'yarn.lock', '.npmrc'];

const inTree = (repo: string, commit: string, path: string) =>
  spawnSync('git', ['-C', repo, 'cat-file', '-e', `${commit}:${path}`]).status === 0;

/** Empties target/ and fills it with `info`'s files. Returns how many, and whether an installation was lost. */
function extract(ws: string, repo: string, { commit, paths, package: pkg }: Pick<SourceInfo, 'commit' | 'paths' | 'package'>) {
  const target = join(ws, 'target');
  // The files are those of the commit, whatever the user's git does with line endings.
  const tar = git(repo, ['-c', 'core.autocrlf=false', 'archive', '--format=tar', commit, '--', ...paths], { binary: true }) as unknown as Buffer;
  const installed = ['node_modules', join(pkg, 'node_modules')].some((d) => existsSync(join(target, d)));
  rmSync(target, { recursive: true, force: true });
  mkdirSync(target, { recursive: true });
  return { files: extractTar(tar, target).length, installed };
}

const serialize = (info: SourceInfo) => JSON.stringify(info, null, 2) + '\n';
const mark = (ws: string, info: SourceInfo) => writeFileSync(join(ws, 'target', '.ekorin-source.json'), serialize(info));
const REINSTALL = 'warning: target/node_modules was removed with the previous extraction: run ekorin install';

export function source(args: string[], io: Io): number {
  const { values, positionals } = parseArgs({ args, allowPositionals: true, options: {
    package: { type: 'string', default: '.' }, 'dev-command': { type: 'string' }, 'dev-url': { type: 'string' }, restore: { type: 'boolean', default: false },
  } });
  const ws = findWorkspace(io.cwd);
  const [repoArg, ref] = positionals;
  if (values.restore) return restore(ws, repoArg && resolve(io.cwd, repoArg), io);
  if (!repoArg || !ref) throw new CliError('usage: ekorin source <repo> <ref> [--package <path>], or ekorin source --restore [<repo>]');
  if (ref.startsWith('-')) throw new CliError(`invalid ref "${ref}"`); // never let git read it as an option
  const path = resolve(io.cwd, repoArg);
  if (path.endsWith('.bundle') ? !existsSync(path) : !existsSync(join(path, '.git')) && spawnSync('git', ['-C', path, 'rev-parse', '--git-dir']).status !== 0)
    throw new CliError(`not a git repository: ${path}`);
  return withRepo(path, (repo) => {
    const r = spawnSync('git', ['-C', repo, 'rev-parse', '--verify', '--quiet', `${ref}^{commit}`], { encoding: 'utf8' });
    if (r.status !== 0) throw new CliError(`cannot resolve "${ref}" in ${path}`);
    const commit = r.stdout.trim();

    const pkg = values.package!.replace(/\\/g, '/').replace(/^\.\/|\/$/g, '') || '.';
    if (pkg !== '.' && !inTree(repo, commit, pkg)) throw new CliError(`package path ${pkg} does not exist at ${commit.slice(0, 7)}`);
    const paths = pkg === '.' ? ['.'] : [pkg, ...ROOT_FILES.filter((f) => inTree(repo, commit, f))];
    const { files, installed } = extract(ws, repo, { commit, paths, package: pkg });

    const target = join(ws, 'target');
    const pkgJson = join(target, pkg, 'package.json');
    const manifest = existsSync(pkgJson) ? JSON.parse(readFileSync(pkgJson, 'utf8')) : {};
    const devCommand = values['dev-command'] ?? (manifest.scripts?.dev ? 'npm run dev' : null);
    const config = existsSync(join(target, pkg)) ? readdirSync(join(target, pkg)).find((f) => /^vite\.config\.[cm]?[jt]s$/.test(f)) : undefined;
    const found = devCommand && !values['dev-url'] ? devUrlOf(devCommand, manifest, config ? readFileSync(join(target, pkg, config), 'utf8') : '') : null;
    const info: SourceInfo = {
      repo: nameRepo(ws, path, repo), ref, commit, package: pkg, paths,
      dev: devCommand ? { command: devCommand, url: values['dev-url'] ?? found!.url } : null,
    };
    mark(ws, info);
    writeFileSync(join(ws, SOURCE_FILE), serialize(info));
    // handoff §8.4: the brief keeps the requested ref and the resolved commit.
    const briefFile = join(ws, 'brief.md');
    writeFileSync(briefFile, setSourceInBrief(readFileSync(briefFile, 'utf8'), { repo: info.repo, ref, commit }));
    commitWs(ws, `source ${ref} ${commit.slice(0, 7)}`);

    io.log(`Extracted ${files} files of ${pkg === '.' ? 'the repository' : pkg} at ${commit.slice(0, 7)} (${ref}) into target/`);
    io.log(info.dev ? `Dev server: ${info.dev.command} -> ${info.dev.url}${found?.from ? ` (${found.from})` : ''}` : 'No dev script found: pass --dev-command and --dev-url');
    if (found && !found.from) io.log('warning: the port was not found in the project, so the URL is a guess: pass --dev-url if it is another');
    if (installed) io.log(REINSTALL);
    // The working copy is not versioned with the project: only its bundle reaches another machine.
    const bundle = `${path}.bundle`;
    if (projectOf(ws) && info.repo.startsWith('../') && !path.endsWith('.bundle') && !(existsSync(bundle) && withRepo(bundle, (b) => hasCommit(b, commit))))
      io.log(`warning: ${basename(bundle)} does not have ${commit.slice(0, 7)}, so another copy of this project cannot restore the app: run git bundle create ../${basename(bundle)} HEAD --branches --tags in ${basename(path)}/`);
    return 0;
  });
}

/** The files of source.json's commit back in target/: from the project's repository or its bundle, or from `given`. */
function restore(ws: string, given: string | undefined, io: Io): number {
  const info = trackedSource(ws);
  if (!info) throw new CliError(`no ${SOURCE_FILE} in this film: run ekorin source <repo> <ref>`);
  const short = info.commit.slice(0, 7);
  const now = extracted(ws);
  if (now?.commit === info.commit && now.package === info.package) { io.log(`target/ already has the app at ${short}`); return 0; }
  const own = projectOf(ws) && info.repo.startsWith('../') ? resolve(ws, info.repo) : null;
  const places = given ? [given] : own ? [own, `${own}.bundle`].filter((p) => existsSync(p)) : [];
  if (!places.length) throw new CliError(`the app comes from ${info.repo}${own ? ', which is not here' : ', outside this project'}: run ekorin source --restore <repo>`);
  for (const path of places) {
    if (!existsSync(path)) throw new CliError(`not a git repository: ${path}`);
    const done = withRepo(path, (repo) => (hasCommit(repo, info.commit) ? extract(ws, repo, info) : null));
    if (!done) continue;
    mark(ws, info);
    io.log(`Restored ${done.files} files at ${short} (${info.ref}) from ${basename(path)} into target/: run ekorin install`);
    return 0;
  }
  throw new CliError(`${places.map((p) => basename(p)).join(' and ')}: does not have commit ${short}`);
}
