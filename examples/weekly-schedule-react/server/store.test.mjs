import { describe, expect, it } from 'vitest';
import { loadState, putSchedule, putStudent, SEED } from './store.mjs';

const theo = { id: 'A01-2391', name: 'Theo Kasai', program: 'Industrial Design', email: 'theo.kasai@valcourt.example' };
const routeA = [{ subject: 'MAT-101', group: 'A' }, { subject: 'PHY-110', group: 'C' }, { subject: 'HIS-205', group: 'A' }];

describe('putStudent', () => {
  it('stores a valid student', () => {
    const state = loadState(SEED);
    expect(putStudent(state, 'A01-2391', theo).status).toBe(200);
    expect(state.students['A01-2391'].name).toBe('Theo Kasai');
  });
  it('rejects a mismatched id, a bad id format and a missing field', () => {
    const state = loadState(SEED);
    expect(putStudent(state, 'A01-9999', theo).status).toBe(400);
    expect(putStudent(state, 'X', { ...theo, id: 'X' }).status).toBe(400);
    expect(putStudent(state, 'A01-2391', { ...theo, email: 'nope' }).status).toBe(400);
  });
});

describe('putSchedule', () => {
  it('stores the route A schedule', () => {
    const state = loadState(SEED);
    putStudent(state, 'A01-2391', theo);
    expect(putSchedule(state, 's-2391', { studentId: 'A01-2391', choices: routeA }).status).toBe(200);
    expect(state.schedules['s-2391'].choices).toEqual(routeA);
  });
  it('returns 409 for clashing groups (server-side defense)', () => {
    const state = loadState(SEED);
    putStudent(state, 'A01-2391', theo);
    const r = putSchedule(state, 's-2391', { studentId: 'A01-2391', choices: [{ subject: 'MAT-101', group: 'A' }, { subject: 'PHY-110', group: 'B' }, { subject: 'HIS-205', group: 'A' }] });
    expect(r.status).toBe(409);
    expect(r.body.conflicts[0]).toBe('MAT-101-A overlaps PHY-110-B on Tue 9:00-10:30');
  });
  it('rejects unknown students, unknown groups and fewer than 3 subjects', () => {
    const state = loadState(SEED);
    expect(putSchedule(state, 's-2391', { studentId: 'A01-2391', choices: routeA }).status).toBe(400);
    putStudent(state, 'A01-2391', theo);
    expect(putSchedule(state, 's-2391', { studentId: 'A01-2391', choices: [...routeA.slice(0, 2), { subject: 'HIS-205', group: 'Z' }] }).status).toBe(400);
    expect(putSchedule(state, 's-2391', { studentId: 'A01-2391', choices: routeA.slice(0, 2) }).status).toBe(400);
  });
});
