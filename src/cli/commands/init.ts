import { cpSync, existsSync, readdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { CliError, commit, git, type Io } from '../workspace.ts';

const TEMPLATE = resolve(import.meta.dirname, '..', '..', '..', 'templates', 'workspace');

export function init(args: string[], io: Io): number {
  const { values, positionals } = parseArgs({ args, allowPositionals: true, options: { dir: { type: 'string' } } });
  const project = positionals[0];
  if (!project || !/^[a-z0-9][a-z0-9-]*$/.test(project)) throw new CliError('project name: lowercase letters, digits and dashes');
  const dir = resolve(io.cwd, values.dir ?? join(homedir(), 'ekorin', project));
  if (existsSync(dir) && readdirSync(dir).length) throw new CliError(`directory is not empty: ${dir}`);

  cpSync(TEMPLATE, dir, { recursive: true });
  renameSync(join(dir, 'gitignore'), join(dir, '.gitignore')); // npm drops .gitignore files from packages
  const brief = join(dir, 'brief.md');
  writeFileSync(brief, readFileSync(brief, 'utf8').replaceAll('{{project}}', project));

  git(dir, ['init', '-q', '-b', 'main']);
  git(dir, ['config', 'core.autocrlf', 'false']);
  commit(dir, `init ${project}`);
  io.log(`Workspace ready: ${dir}\nLocal git only: no remote, and Ekorin never pushes.`);
  return 0;
}
