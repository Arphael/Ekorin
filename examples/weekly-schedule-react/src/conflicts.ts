// Clash detection: pure, shared by the client and the local API (Node strips the types).
export type Day = 'mon' | 'tue' | 'wed' | 'thu' | 'fri';

export interface Slot { day: Day; start: string; end: string }
export interface Group { id: string; slots: Slot[] }
export interface Subject { code: string; name: string; credits: number; groups: Group[] }

/** A chosen group, e.g. { subject: 'MAT-101', group: 'A' } -> "MAT-101-A". */
export interface Choice { subject: string; group: string }

export interface Conflict { a: string; b: string; day: Day; start: string; end: string }

export const DAYS: Day[] = ['mon', 'tue', 'wed', 'thu', 'fri'];
export const DAY_LABEL: Record<Day, string> = { mon: 'Mon', tue: 'Tue', wed: 'Wed', thu: 'Thu', fri: 'Fri' };

export const toMinutes = (hhmm: string) => {
  const [h, m] = hhmm.split(':').map(Number);
  return h * 60 + m;
};
const toHHMM = (min: number) => `${Math.floor(min / 60)}:${String(min % 60).padStart(2, '0')}`;

export const groupCode = (c: Choice) => `${c.subject}-${c.group}`;

export function slotsOf(subjects: Subject[], c: Choice): Slot[] {
  return subjects.find((s) => s.code === c.subject)?.groups.find((g) => g.id === c.group)?.slots ?? [];
}

/** Every pair of chosen groups that overlap on the same day, with the overlapping interval. */
export function findConflicts(subjects: Subject[], choices: Choice[]): Conflict[] {
  const out: Conflict[] = [];
  for (let i = 0; i < choices.length; i++) {
    for (let j = i + 1; j < choices.length; j++) {
      for (const x of slotsOf(subjects, choices[i])) {
        for (const y of slotsOf(subjects, choices[j])) {
          if (x.day !== y.day) continue;
          const start = Math.max(toMinutes(x.start), toMinutes(y.start));
          const end = Math.min(toMinutes(x.end), toMinutes(y.end));
          if (start < end) {
            out.push({ a: groupCode(choices[i]), b: groupCode(choices[j]), day: x.day, start: toHHMM(start), end: toHHMM(end) });
          }
        }
      }
    }
  }
  return out;
}

export const describeConflict = (c: Conflict) => `${c.a} overlaps ${c.b} on ${DAY_LABEL[c.day]} ${c.start}-${c.end}`;

export function credits(subjects: Subject[], choices: Choice[]): number {
  return choices.reduce((sum, c) => sum + (subjects.find((s) => s.code === c.subject)?.credits ?? 0), 0);
}
