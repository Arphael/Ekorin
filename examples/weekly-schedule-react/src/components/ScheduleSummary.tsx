import type { Student } from '../api';
import { DAY_LABEL, groupCode, slotsOf, type Choice, type Subject } from '../conflicts';

export function ScheduleSummary({ subjects, choices, student }: { subjects: Subject[]; choices: Choice[]; student: Student }) {
  return (
    <section className="summary" aria-label="Summary">
      <p className="summary-student" data-testid="summary-student">{student.name} · {student.id} · {student.program}</p>
      <ul>
        {choices.map((c) => {
          const s = subjects.find((x) => x.code === c.subject);
          return (
            <li key={c.subject} data-testid={`summary-${groupCode(c)}`}>
              <span className="subject-code">{groupCode(c)}</span>
              <span>{s?.name}</span>
              <span className="muted">{slotsOf(subjects, c).map((x) => `${DAY_LABEL[x.day]} ${x.start}-${x.end}`).join(' · ')}</span>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
