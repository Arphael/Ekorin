// ekorin skill install <claude|codex>: copies skill/ekorin, which teaches an agent to make films with Ekorin,
// to the folder where that agent looks for skills. ekorin.json, beside it, says where Ekorin is and what was
// installed: a copy that no longer matches it was changed by someone, and is kept unless --force.
import { createHash } from 'node:crypto';
import { cpSync, existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, relative, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { CliError, type Io } from '../workspace.ts';

const HOME = resolve(import.meta.dirname, '..', '..', '..'), FROM = join(HOME, 'skill', 'ekorin'), RECORD = 'ekorin.json';
const FOLDERS: Record<string, string> = { claude: '.claude', codex: '.agents' };
const sha = (file: string) => createHash('sha256').update(readFileSync(file)).digest('hex');

export function skill(args: string[], io: Io): number {
  const { values, positionals: [action, agent] } = parseArgs({ args, allowPositionals: true, options: { project: { type: 'string' }, force: { type: 'boolean' } } });
  if (action !== 'install' || !Object.hasOwn(FOLDERS, agent ?? '')) throw new CliError('usage: ekorin skill install <claude|codex> [--project <folder>] [--force]');
  const base = values.project === undefined ? homedir() : resolve(io.cwd, values.project);
  if (!existsSync(base) || !statSync(base).isDirectory()) throw new CliError(`${base} does not exist`);
  const dir = join(base, FOLDERS[agent], 'skills', 'ekorin');
  if (lstatSync(dir, { throwIfNoEntry: false })?.isSymbolicLink()) throw new CliError(`${dir} is a link to another folder: remove it first`);

  const files = readdirSync(FROM, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => relative(FROM, join(e.parentPath, e.name)).replaceAll('\\', '/'));
  let installed: Record<string, string> = {};
  try { installed = JSON.parse(readFileSync(join(dir, RECORD), 'utf8')).files ?? {}; } catch { /* no record: what is there is not ours */ }
  // Only names inside the skill: the record is a file anyone can edit.
  const gone = Object.keys(installed).filter((f) => !files.includes(f) && /^(references\/)?[\w-]+\.md$/.test(f) && existsSync(join(dir, f)));
  const changed = [...files, ...gone].filter((f) => existsSync(join(dir, f)) && sha(join(dir, f)) !== installed[f] && !(files.includes(f) && sha(join(dir, f)) === sha(join(FROM, f))));
  if (changed.length && !values.force) throw new CliError(`${dir} has changes that are not Ekorin's (${changed.join(', ')}): --force replaces them`);

  for (const f of gone) rmSync(join(dir, f));
  for (const f of files) { mkdirSync(dirname(join(dir, f)), { recursive: true }); cpSync(join(FROM, f), join(dir, f)); }
  writeFileSync(join(dir, RECORD), `${JSON.stringify({ home: HOME, files: Object.fromEntries(files.map((f) => [f, sha(join(dir, f))])) }, null, 2)}\n`);
  io.log(`Skill installed: ${dir}\nStart a new session of ${agent === 'claude' ? 'Claude Code' : 'Codex'} and ask it for a film of your app.`);
  return 0;
}
