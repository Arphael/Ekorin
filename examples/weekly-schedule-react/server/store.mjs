// In-memory state loaded from seed/seed.json, persisted to server/.data/state.json.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describeConflict, findConflicts } from '../src/conflicts.ts';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
export const SEED = join(ROOT, 'seed', 'seed.json');
export const DATA = join(ROOT, 'server', '.data', 'state.json');

export const STUDENT_ID = /^[A-Z]\d{2}-\d{4}$/;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function loadState(file = DATA) {
  return JSON.parse(readFileSync(existsSync(file) ? file : SEED, 'utf8'));
}

export function saveState(state, file = DATA) {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify(state, null, 2));
}

const bad = (error) => ({ status: 400, body: { error } });

export function putStudent(state, id, body) {
  if (!STUDENT_ID.test(id) || body?.id !== id) return bad('student id must match the path and look like A01-2391');
  for (const f of ['name', 'program', 'email']) {
    if (typeof body[f] !== 'string' || !body[f].trim()) return bad(`${f} is required`);
  }
  if (!EMAIL.test(body.email)) return bad('email is invalid');
  state.students[id] = { id, name: body.name.trim(), program: body.program.trim(), email: body.email.trim() };
  return { status: 200, body: state.students[id] };
}

export function putSchedule(state, id, body) {
  const choices = Array.isArray(body?.choices) ? body.choices : [];
  if (!state.students[body?.studentId]) return bad('unknown student');
  if (choices.length < 3) return bad('at least 3 subjects are required');
  for (const c of choices) {
    const subject = state.subjects.find((s) => s.code === c?.subject);
    if (!subject?.groups.some((g) => g.id === c.group)) return bad(`unknown group ${c?.subject}-${c?.group}`);
  }
  if (new Set(choices.map((c) => c.subject)).size !== choices.length) return bad('a subject can be chosen once');
  const conflicts = findConflicts(state.subjects, choices);
  if (conflicts.length) return { status: 409, body: { error: 'groups overlap', conflicts: conflicts.map(describeConflict) } };
  state.schedules[id] = { id, studentId: body.studentId, choices: choices.map(({ subject, group }) => ({ subject, group })) };
  return { status: 200, body: state.schedules[id] };
}
