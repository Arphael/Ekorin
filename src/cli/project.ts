// Films inside a project (<project>/films/<film>), which live in Ekorin's own repository. What passes to it
// is the final result; how the film got there stays in the film's local history and, told, in HISTORY.md.
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { git, projectOf } from './workspace.ts';

/** Rewrites <project>/.gitignore: of each film's cuts, Ekorin's Git takes the last one, without its captures. */
export function writeProjectIgnore(ws: string): void {
  const project = projectOf(ws);
  if (!project) return;
  const last = readdirSync(join(project, 'films')).sort().flatMap((film) => {
    const file = join(project, 'films', film, 'film', 'versions.json');
    const version = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')).latestVerified : null;
    return typeof version === 'string' ? [`!/films/${film}/film/${version}/`] : [];
  });
  writeFileSync(join(project, '.gitignore'), ['# Written by ekorin init and ekorin cut: what stays on this machine.',
    '/films/*/.history/', '/films/*/film/v*/', ...last, '/films/*/film/*/keyframes/', '/films/*/film/last-failed-checks/', '/films/*/routes/*/evidence/*.png', ''].join('\n'));
}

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
    else if (!/^(before cut|history|start from Ekorin's copy)$/.test(subject) && changes.at(-1) !== subject) changes.push(subject);
  }
  if (current) add(current, new Date().toISOString().slice(0, 10));
  writeFileSync(file, text);
}
