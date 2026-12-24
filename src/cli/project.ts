// HISTORY.md: how a film got to each cut, told from its local history, which stays on this machine.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { git } from './workspace.ts';

const TITLE = '# History\n\nWhat changed in each cut, from the film\'s local history. Written by `ekorin cut` and `ekorin history`.\n';

/** Adds to HISTORY.md the cuts it does not describe yet; `current` is the one being made, not committed. */
export function writeHistory(ws: string, current?: string): void {
  const file = join(ws, 'HISTORY.md');
  let text = existsSync(file) ? readFileSync(file, 'utf8') : TITLE;
  let changes: string[] = [];
  const add = (version: string, date: string) => {
    if (!text.includes(`\n## ${version} ·`)) text += `\n## ${version} · ${date}\n\n${(changes.length ? changes : ['no changes']).map((c) => `- ${c}`).join('\n')}\n`;
    changes = [];
  };
  for (const line of git(ws, ['log', '--reverse', '--format=%as %s']).trim().split('\n')) {
    const date = line.slice(0, 10), subject = line.slice(11);
    const cut = subject.match(/^cut (v\d+)$/)?.[1];
    if (cut) add(cut, date);
    else if (!/^(before cut|history|kit v\d+|start from Ekorin's copy)$/.test(subject) && changes.at(-1) !== subject) changes.push(subject);
  }
  if (current) add(current, new Date().toISOString().slice(0, 10));
  writeFileSync(file, text);
}
