import { useState } from 'react';
import { DAY_LABEL, type Choice, type Group, type Subject } from '../conflicts';

const slotText = (g: Group) => g.slots.map((s) => `${DAY_LABEL[s.day]} ${s.start}-${s.end}`).join(' · ');

function GroupOption({ subject, group, checked, onChoose }: { subject: Subject; group: Group; checked: boolean; onChoose: () => void }) {
  const id = `${subject.code}-${group.id}`;
  return (
    <label className={`group${checked ? ' chosen' : ''}`} htmlFor={id}>
      <input id={id} type="radio" name={subject.code} checked={checked} onChange={onChoose} data-testid={`group-${id}`} />
      <span className="group-id">Group {group.id}</span>
      <span className="group-slots">{slotText(group)}</span>
    </label>
  );
}

function SubjectCard({ subject, choice, onChoose, onRemove }: {
  subject: Subject; choice?: Choice; onChoose: (group: string) => void; onRemove: () => void;
}) {
  return (
    <li className={`subject${choice ? ' added' : ''}`} data-testid={`subject-${subject.code}`}>
      <div className="subject-head">
        <span className="subject-code">{subject.code}</span>
        <span className="subject-name">{subject.name}</span>
        <span className="subject-credits">{subject.credits} credits</span>
      </div>
      <fieldset className="groups">
        <legend className="sr-only">Groups for {subject.code}</legend>
        {subject.groups.map((g) => (
          <GroupOption key={g.id} subject={subject} group={g} checked={choice?.group === g.id} onChoose={() => onChoose(g.id)} />
        ))}
      </fieldset>
      {choice && <button type="button" className="link" onClick={onRemove}>Remove {subject.code}</button>}
    </li>
  );
}

export function SubjectList({ subjects, choices, onChoose, onRemove }: {
  subjects: Subject[]; choices: Choice[]; onChoose: (subject: string, group: string) => void; onRemove: (subject: string) => void;
}) {
  const [q, setQ] = useState('');
  const needle = q.trim().toLowerCase();
  const shown = subjects.filter((s) => !needle || s.code.toLowerCase().includes(needle) || s.name.toLowerCase().includes(needle));
  return (
    <section className="subjects" aria-label="Subjects">
      <label htmlFor="subject-search" className="field-label">Find a subject</label>
      <input id="subject-search" type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Code or name" data-testid="subject-search" />
      <ul>
        {shown.map((s) => (
          <SubjectCard key={s.code} subject={s} choice={choices.find((c) => c.subject === s.code)}
            onChoose={(g) => onChoose(s.code, g)} onRemove={() => onRemove(s.code)} />
        ))}
      </ul>
    </section>
  );
}
