// ekorin brief check [--render]: validates brief.md (handoff §10). With --render, pending decisions
// that affect the render fail the check (handoff §9.6).
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { CliError, findWorkspace, type Io } from '../workspace.ts';
import { parseBrief, validateBrief } from '../../brief/brief.ts';

/** Files listed in the first column of audio/LICENSES.md, as workspace paths (audio/<file>). */
export function licensedAudio(ws: string): Set<string> {
  const file = join(ws, 'audio', 'LICENSES.md');
  const out = new Set<string>();
  if (!existsSync(file)) return out;
  for (const line of readFileSync(file, 'utf8').split(/\r?\n/)) {
    const cell = line.match(/^\|\s*([^|]+?)\s*\|/)?.[1];
    if (!cell || /^-+$/.test(cell) || cell === 'File') continue;
    const p = cell.replace(/`/g, '').replace(/\\/g, '/');
    out.add(p.startsWith('audio/') ? p : `audio/${p}`);
  }
  return out;
}

export function brief(args: string[], io: Io): number {
  const { values, positionals } = parseArgs({ args, allowPositionals: true, options: { render: { type: 'boolean', default: false } } });
  if (positionals[0] !== 'check') throw new CliError('usage: ekorin brief check [--render]');
  const ws = findWorkspace(io.cwd);
  const r = validateBrief(parseBrief(readFileSync(join(ws, 'brief.md'), 'utf8')), {
    exists: (p) => existsSync(join(ws, p)),
    licensed: licensedAudio(ws),
  });
  if (r.errors.length) io.log(`Errors (${r.errors.length}):\n- ${r.errors.join('\n- ')}`);
  if (r.warnings.length) io.log(`Warnings (${r.warnings.length}):\n- ${r.warnings.join('\n- ')}`);
  if (r.pending.length) io.log(`Pending (${r.pending.length})${values.render ? ', blocks the render' : ''}:\n- ${r.pending.join('\n- ')}`);
  if (!r.errors.length) io.log(r.pending.length ? 'brief.md is valid; decisions are still pending.' : 'brief.md is valid and every render decision is made.');
  return r.errors.length || (values.render && r.pending.length) ? 1 : 0;
}
