import { cpSync, existsSync, readdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { writeProjectIgnore } from '../project.ts';
import { CliError, projectOf, startHistory, type Io } from '../workspace.ts';

const TEMPLATE = resolve(import.meta.dirname, '..', '..', '..', 'templates', 'workspace');

/** Ekorin's projects/ folder; the variable is for the tests. */
const projects = () => process.env.EKORIN_PROJECTS ?? resolve(import.meta.dirname, '..', '..', '..', 'projects');

export function init(args: string[], io: Io): number {
  const { values, positionals } = parseArgs({ args, allowPositionals: true, options: { dir: { type: 'string' } } });
  const name = positionals[0];
  if (!name || !/^[a-z0-9][a-z0-9-]*(\/[a-z0-9][a-z0-9-]*)?$/.test(name)) throw new CliError('usage: ekorin init <project>/<film>; names have lowercase letters, digits and dashes');
  const [owner, film] = name.split('/');
  if (!film && !values.dir) throw new CliError('give <project>/<film>, or a folder with --dir');
  const dir = resolve(io.cwd, values.dir ?? join(projects(), owner, 'films', film));
  const project = film ?? owner;
  if (existsSync(dir) && readdirSync(dir).length) throw new CliError(`directory is not empty: ${dir}`);

  cpSync(TEMPLATE, dir, { recursive: true });
  renameSync(join(dir, 'gitignore'), join(dir, '.gitignore')); // npm drops .gitignore files from packages
  const brief = join(dir, 'brief.md');
  writeFileSync(brief, readFileSync(brief, 'utf8').replaceAll('{{project}}', project));

  if (projectOf(dir)) {
    // Which cuts' MP4s Ekorin's Git takes is for the project's .gitignore; this one would overrule it.
    const ignore = join(dir, '.gitignore');
    writeFileSync(ignore, readFileSync(ignore, 'utf8').replace(/# Cut MP4s.*\r?\n.*\.mp4\r?\n/, ''));
    writeProjectIgnore(dir);
  }
  startHistory(dir, `init ${project}`);
  io.log(`Workspace ready: ${dir}\nIts history is local: no remote, and Ekorin never pushes.`);
  return 0;
}
