// The agent's side of coexisting with Studio (doc 03 §4). Before changing the composition the agent
// reads what changed since its last commit (`ekorin compose diff --since-agent`), then applies its
// changes as operations on the current state (`ekorin compose apply <ops.json>`), never regenerating
// the file. An operation on an id that someone else changed or removed since the agent's last commit
// is a conflict: nothing is written and both values are shown, so the user decides.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Timeline } from '../compose/timeline.ts';
import { applyAll, changedIds, describe, diffTimeline, locate, serialize, type Op } from './core.ts';
import { commit, git } from '../cli/workspace.ts';

export const TIMELINE = 'composition/timeline.json';

/** The timeline as of the agent's last commit that touched it, and that commit (null if none). */
export function agentBase(ws: string): { commit: string | null; timeline: Timeline | null } {
  const sha = git(ws, ['log', '-1', '--author=^agent <', '--format=%H', '--', TIMELINE]).trim();
  if (!sha) return { commit: null, timeline: null };
  return { commit: sha, timeline: JSON.parse(git(ws, ['show', `${sha}:${TIMELINE}`])) };
}

export const readTimeline = (ws: string): Timeline => JSON.parse(readFileSync(join(ws, TIMELINE), 'utf8'));

/** What others (Studio, the user by hand) changed since the agent's last commit, with the authors. */
export function sinceAgent(ws: string) {
  const base = agentBase(ws);
  const current = readTimeline(ws);
  const from = base.timeline ?? { ...current, scenes: [], tracks: { camera: [], cursor: [], actions: [], captions: [], audio: [] } } as Timeline;
  const authors = base.commit ? git(ws, ['log', '--format=%an %s', `${base.commit}..HEAD`, '--', TIMELINE]).trim().split('\n').filter(Boolean) : [];
  const uncommitted = git(ws, ['status', '--porcelain', '--', TIMELINE]).trim() !== '';
  return { base: base.commit, ops: diffTimeline(from, current), summary: describe('since agent', from, current), commits: authors, uncommitted };
}

export interface AgentConflict { id: string; op: Op['op']; current: unknown; proposed: unknown }

/** Applies the agent's ops; conflicts leave the file untouched. `validate` returns the errors of the result. */
export function applyAgentOps(ws: string, ops: Op[], validate: (tl: Timeline) => string[]):
  { ok: true; message: string } | { ok: false; conflicts: AgentConflict[] } | { ok: false; errors: string[] } {
  const current = readTimeline(ws);
  const base = agentBase(ws).timeline;
  const changed = base ? changedIds(base, current) : new Set<string>();
  const conflicts: AgentConflict[] = [];
  const removed = new Set<string>(); // an add may reuse an id the same batch removed first (a replacement)
  for (const op of ops) {
    const id = op.op === 'add' ? op.element.id : op.id;
    if (op.op === 'remove') removed.add(id);
    if (op.op === 'add' ? (!!locate(current, id) && !removed.has(id)) || changed.has(id) : changed.has(id))
      conflicts.push({ id, op: op.op, current: locate(current, id)?.element ?? (id.startsWith('@') ? (current as unknown as Record<string, unknown>)[id.slice(1)] : 'removed'),
        proposed: op.op === 'remove' ? 'removed' : op.op === 'add' ? op.element : op });
  }
  if (conflicts.length) return { ok: false, conflicts };
  let next: Timeline;
  try { next = applyAll(current, ops).timeline; } catch (e) { return { ok: false, errors: [(e as Error).message] }; }
  const errors = validate(next);
  if (errors.length) return { ok: false, errors };
  writeFileSync(join(ws, TIMELINE), serialize(next));
  const message = describe('agent', current, next);
  commit(ws, message, { paths: ['composition'] });
  return { ok: true, message };
}

export const opsFile = (ws: string, file: string): Op[] => {
  if (!existsSync(file)) throw new Error(`missing ${file}`);
  const v = JSON.parse(readFileSync(file, 'utf8'));
  return Array.isArray(v) ? v : v.ops;
};
