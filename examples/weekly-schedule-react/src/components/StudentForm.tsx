import { useState, type FormEvent, type ReactNode } from 'react';
import { getStudent, type Student } from '../api';

export const PROGRAMS = ['Architecture', 'Communication Design', 'Computer Science', 'Industrial Design', 'Interior Design'];
const ID = /^[A-Z]\d{2}-\d{4}$/;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

type Errors = Partial<Record<keyof Student, string>>;

export function validate(s: Student): Errors {
  const e: Errors = {};
  if (!s.name.trim()) e.name = 'Enter your full name.';
  if (!ID.test(s.id)) e.id = 'Use the format A01-2391.';
  if (!s.program) e.program = 'Choose your program.';
  if (!EMAIL.test(s.email)) e.email = 'Enter a valid email.';
  return e;
}

export function StudentForm({ initial, onSubmit, submitting, submitError }: {
  initial: Student; onSubmit: (s: Student) => void; submitting: boolean; submitError: string;
}) {
  const [s, setS] = useState(initial);
  const [touched, setTouched] = useState<Partial<Record<keyof Student, boolean>>>({});
  const errors = validate(s);
  const show = (k: keyof Student) => (touched[k] ? errors[k] : undefined);
  const set = (k: keyof Student) => (v: string) => setS((p) => ({ ...p, [k]: v }));
  const blur = (k: keyof Student) => () => setTouched((t) => ({ ...t, [k]: true }));

  // A known student id fills in the rest of the form.
  async function lookup() {
    blur('id')();
    if (!ID.test(s.id)) return;
    try {
      const found = await getStudent(s.id);
      setS((p) => ({ ...found, ...Object.fromEntries(Object.entries(p).filter(([, v]) => v)) }));
    } catch { /* new student */ }
  }

  function submit(e: FormEvent) {
    e.preventDefault();
    setTouched({ name: true, id: true, program: true, email: true });
    if (!Object.keys(errors).length) onSubmit(s);
  }

  const field = (k: keyof Student, label: string, input: ReactNode) => (
    <div className="field">
      <label htmlFor={`f-${k}`} className="field-label">{label}</label>
      {input}
      <p id={`e-${k}`} className="field-error">{show(k) ?? ''}</p>
    </div>
  );
  const common = (k: keyof Student) => ({
    id: `f-${k}`, value: s[k], 'aria-invalid': !!show(k), 'aria-describedby': `e-${k}`, 'data-testid': `student-${k}`,
  });

  return (
    <form className="form" noValidate onSubmit={submit}>
      {field('name', 'Full name', <input {...common('name')} autoComplete="name" onChange={(e) => set('name')(e.target.value)} onBlur={blur('name')} />)}
      {field('id', 'Student ID', <input {...common('id')} placeholder="A01-2391" onChange={(e) => set('id')(e.target.value.toUpperCase())} onBlur={lookup} />)}
      {field('program', 'Program', (
        <select {...common('program')} onChange={(e) => set('program')(e.target.value)} onBlur={blur('program')}>
          <option value="">Choose a program</option>
          {PROGRAMS.map((p) => <option key={p}>{p}</option>)}
        </select>
      ))}
      {field('email', 'Email', <input {...common('email')} type="email" autoComplete="email" onChange={(e) => set('email')(e.target.value)} onBlur={blur('email')} />)}
      {submitError && <p role="alert" className="error">{submitError}</p>}
      <button type="submit" className="primary" disabled={submitting} data-testid="next">Next</button>
    </form>
  );
}
