// handoff §4.3 and §8.4: resolve the ref, extract the frontend with git archive into target/.
// The person's repository is only read: no checkout, no index or ref changes.
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { spawnSync } from 'node:child_process';
import { CliError, commit as commitWs, findWorkspace, git, type Io, type SourceInfo } from '../workspace.ts';
import { setSourceInBrief } from '../../brief/brief.ts';
import { extractTar } from '../tar.ts';
import { devUrlOf } from '../devserver.ts';

const ROOT_FILES = ['package.json', 'package-lock.json', 'npm-shrinkwrap.json', 'pnpm-lock.yaml', 'pnpm-workspace.yaml', 'yarn.lock', '.npmrc'];

const inTree = (repo: string, commit: string, path: string) =>
  spawnSync('git', ['-C', repo, 'cat-file', '-e', `${commit}:${path}`]).status === 0;

export function source(args: string[], io: Io): number {
  const { values, positionals } = parseArgs({ args, allowPositionals: true, options: {
    package: { type: 'string', default: '.' }, 'dev-command': { type: 'string' }, 'dev-url': { type: 'string' },
  } });
  const ws = findWorkspace(io.cwd);
  const [repoArg, ref] = positionals;
  if (!repoArg || !ref) throw new CliError('usage: ekorin source <repo> <ref> [--package <path>]');
  if (ref.startsWith('-')) throw new CliError(`invalid ref "${ref}"`); // never let git read it as an option
  const repo = resolve(io.cwd, repoArg);
  if (!existsSync(join(repo, '.git')) && spawnSync('git', ['-C', repo, 'rev-parse', '--git-dir']).status !== 0)
    throw new CliError(`not a git repository: ${repo}`);

  const r = spawnSync('git', ['-C', repo, 'rev-parse', '--verify', '--quiet', `${ref}^{commit}`], { encoding: 'utf8' });
  if (r.status !== 0) throw new CliError(`cannot resolve "${ref}" in ${repo}`);
  const commit = r.stdout.trim();

  const pkg = values.package!.replace(/\\/g, '/').replace(/^\.\/|\/$/g, '') || '.';
  if (pkg !== '.' && !inTree(repo, commit, pkg)) throw new CliError(`package path ${pkg} does not exist at ${commit.slice(0, 7)}`);
  const paths = pkg === '.' ? ['.'] : [pkg, ...ROOT_FILES.filter((f) => inTree(repo, commit, f))];

  const target = join(ws, 'target');
  const installed = ['node_modules', join(pkg, 'node_modules')].some((d) => existsSync(join(target, d)));
  rmSync(target, { recursive: true, force: true });
  mkdirSync(target, { recursive: true });
  const tar = git(repo, ['archive', '--format=tar', commit, '--', ...paths], { binary: true }) as unknown as Buffer;
  const files = extractTar(tar, target);

  const pkgJson = join(target, pkg, 'package.json');
  const manifest = existsSync(pkgJson) ? JSON.parse(readFileSync(pkgJson, 'utf8')) : {};
  const devCommand = values['dev-command'] ?? (manifest.scripts?.dev ? 'npm run dev' : null);
  const config = existsSync(join(target, pkg)) ? readdirSync(join(target, pkg)).find((f) => /^vite\.config\.[cm]?[jt]s$/.test(f)) : undefined;
  const found = devCommand && !values['dev-url'] ? devUrlOf(devCommand, manifest, config ? readFileSync(join(target, pkg, config), 'utf8') : '') : null;
  const info: SourceInfo = {
    repo, ref, commit, package: pkg, paths,
    dev: devCommand ? { command: devCommand, url: values['dev-url'] ?? found!.url } : null,
  };
  writeFileSync(join(target, '.ekorin-source.json'), JSON.stringify(info, null, 2) + '\n');
  // handoff §8.4: the brief keeps the requested ref and the resolved commit.
  const briefFile = join(ws, 'brief.md');
  writeFileSync(briefFile, setSourceInBrief(readFileSync(briefFile, 'utf8'), { repo, ref, commit }));
  commitWs(ws, `source ${ref} ${commit.slice(0, 7)}`);

  io.log(`Extracted ${files.length} files of ${pkg === '.' ? 'the repository' : pkg} at ${commit.slice(0, 7)} (${ref}) into target/`);
  io.log(info.dev ? `Dev server: ${info.dev.command} -> ${info.dev.url}${found?.from ? ` (${found.from})` : ''}` : 'No dev script found: pass --dev-command and --dev-url');
  if (found && !found.from) io.log('warning: the port was not found in the project, so the URL is a guess: pass --dev-url if it is another');
  if (installed) io.log('warning: target/node_modules was removed with the previous extraction: run ekorin install');
  return 0;
}
