import { DAYS, DAY_LABEL, groupCode, slotsOf, toMinutes, type Choice, type Conflict, type Slot, type Subject } from '../conflicts';
import { ClassBlock } from './ClassBlock';

const START = 7 * 60, END = 21 * 60;
const HOURS = Array.from({ length: (END - START) / 60 + 1 }, (_, i) => 7 + i);
const pct = (min: number) => ((min - START) / (END - START)) * 100;

// Overlapping blocks stack, shifted by lane: each gets the first free lane; a day uses as many lanes as it needs.
function layoutDay<T extends { slot: Slot }>(items: T[]): (T & { lane: number; lanes: number })[] {
  const sorted = [...items].sort((a, b) => toMinutes(a.slot.start) - toMinutes(b.slot.start));
  const laneEnds: number[] = [];
  const placed = sorted.map((it) => {
    let lane = laneEnds.findIndex((end) => end <= toMinutes(it.slot.start));
    if (lane === -1) lane = laneEnds.length;
    laneEnds[lane] = toMinutes(it.slot.end);
    return { ...it, lane };
  });
  return placed.map((p) => ({ ...p, lanes: laneEnds.length }));
}

export function WeekGrid({ subjects, choices, conflicts = [] }: { subjects: Subject[]; choices: Choice[]; conflicts?: Conflict[] }) {
  const clashing = (code: string, day: string) => conflicts.some((c) => c.day === day && (c.a === code || c.b === code));
  return (
    <div className="week" data-testid="week-grid">
      <div className="week-head">
        <span />
        {DAYS.map((d) => <span key={d}>{DAY_LABEL[d]}</span>)}
      </div>
      <div className="week-body">
        <div className="hours" aria-hidden="true">
          {HOURS.map((h) => <span key={h} style={{ top: `${pct(h * 60)}%` }}>{h}:00</span>)}
        </div>
        {DAYS.map((d) => {
          const items = layoutDay(choices.flatMap((c) => slotsOf(subjects, c).filter((s) => s.day === d).map((slot) => ({ code: groupCode(c), slot }))));
          return (
            <div key={d} className="day" data-testid={`day-${d}`}>
              {items.map(({ code, slot, lane, lanes }) => (
                <ClassBlock key={`${code}-${slot.start}`} code={code} slot={slot} clash={clashing(code, d)}
                  top={pct(toMinutes(slot.start))} height={pct(toMinutes(slot.end)) - pct(toMinutes(slot.start))} lane={lane} lanes={lanes} />
              ))}
            </div>
          );
        })}
      </div>
    </div>
  );
}
