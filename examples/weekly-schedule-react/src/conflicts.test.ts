import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { credits, describeConflict, findConflicts, type Subject } from './conflicts';

const { subjects } = JSON.parse(readFileSync(new URL('../seed/seed.json', import.meta.url), 'utf8')) as { subjects: Subject[] };

describe('findConflicts (doc 01 §2.3-2.4)', () => {
  it('finds no clash for a single group', () => {
    expect(findConflicts(subjects, [{ subject: 'MAT-101', group: 'A' }])).toEqual([]);
  });
  it('flags MAT-101-A vs PHY-110-B on Tue 9:00-10:30 only', () => {
    const c = findConflicts(subjects, [{ subject: 'MAT-101', group: 'A' }, { subject: 'PHY-110', group: 'B' }]);
    expect(c).toHaveLength(1);
    expect(describeConflict(c[0])).toBe('MAT-101-A overlaps PHY-110-B on Tue 9:00-10:30');
  });
  it('resolves the clash with PHY-110-C and accepts HIS-205-A (route A, 18 credits)', () => {
    const choices = [{ subject: 'MAT-101', group: 'A' }, { subject: 'PHY-110', group: 'C' }, { subject: 'HIS-205', group: 'A' }];
    expect(findConflicts(subjects, choices)).toEqual([]);
    expect(credits(subjects, choices)).toBe(18);
  });
  it('reports the overlapping interval, not the whole slots', () => {
    const custom: Subject[] = [
      { code: 'X', name: 'X', credits: 1, groups: [{ id: 'A', slots: [{ day: 'mon', start: '09:00', end: '11:00' }] }] },
      { code: 'Y', name: 'Y', credits: 1, groups: [{ id: 'A', slots: [{ day: 'mon', start: '10:15', end: '12:00' }] }] },
    ];
    expect(findConflicts(custom, [{ subject: 'X', group: 'A' }, { subject: 'Y', group: 'A' }])[0]).toMatchObject({ start: '10:15', end: '11:00' });
  });
  it('does not flag slots that only touch', () => {
    const custom: Subject[] = [
      { code: 'X', name: 'X', credits: 1, groups: [{ id: 'A', slots: [{ day: 'mon', start: '09:00', end: '10:00' }] }] },
      { code: 'Y', name: 'Y', credits: 1, groups: [{ id: 'A', slots: [{ day: 'mon', start: '10:00', end: '11:00' }] }] },
    ];
    expect(findConflicts(custom, [{ subject: 'X', group: 'A' }, { subject: 'Y', group: 'A' }])).toEqual([]);
  });
});
