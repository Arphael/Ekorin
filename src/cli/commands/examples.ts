// `ekorin examples export` wraps the export script (doc 01 §4).
import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import { CliError, type Io } from '../workspace.ts';

const SCRIPT = resolve(import.meta.dirname, '..', '..', '..', 'scripts', 'export-example.mjs');

export function examples(args: string[], io: Io): number {
  const [action, ...rest] = args;
  if (action !== 'export') throw new CliError('usage: ekorin examples export <name> <dir> [--route a|b|c|all]');
  const r = spawnSync(process.execPath, [SCRIPT, ...rest], { cwd: io.cwd, encoding: 'utf8' });
  if (r.stdout.trim()) io.log(r.stdout.trim());
  if (r.status !== 0) throw new CliError(r.stderr.trim().replace(/^export-example: /, ''));
  return 0;
}
