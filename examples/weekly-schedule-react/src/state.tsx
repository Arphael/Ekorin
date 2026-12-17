// Wizard state shared by the three steps (client-only until saved).
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { getSubjects, type Student } from './api';
import { credits, findConflicts, type Choice, type Conflict, type Subject } from './conflicts';

export const MIN_SUBJECTS = 3;

interface Wizard {
  subjects: Subject[];
  loadError: boolean;
  choices: Choice[];
  conflicts: Conflict[];
  totalCredits: number;
  canContinue: boolean;
  blockedReason: string;
  choose: (subject: string, group: string) => void;
  remove: (subject: string) => void;
  student: Student;
  setStudent: (s: Student) => void;
  reset: () => void;
}

const EMPTY_STUDENT: Student = { id: '', name: '', program: '', email: '' };
const Ctx = createContext<Wizard | null>(null);

export function WizardProvider({ children }: { children: ReactNode }) {
  const [subjects, setSubjects] = useState<Subject[]>([]);
  const [loadError, setLoadError] = useState(false);
  const [choices, setChoices] = useState<Choice[]>([]);
  const [student, setStudent] = useState<Student>(EMPTY_STUDENT);

  useEffect(() => { getSubjects().then(setSubjects, () => setLoadError(true)); }, []);
  const reset = useCallback(() => { setChoices([]); setStudent(EMPTY_STUDENT); }, []);

  const value = useMemo<Wizard>(() => {
    const conflicts = findConflicts(subjects, choices);
    const blockedReason = conflicts.length
      ? 'Resolve the clash to continue.'
      : choices.length < MIN_SUBJECTS ? `Choose at least ${MIN_SUBJECTS} subjects to continue.` : '';
    return {
      subjects, loadError, choices, conflicts, totalCredits: credits(subjects, choices),
      canContinue: !blockedReason, blockedReason,
      // Choosing another group of a chosen subject switches it in place.
      choose: (subject, group) => setChoices((cs) => cs.some((c) => c.subject === subject)
        ? cs.map((c) => (c.subject === subject ? { subject, group } : c))
        : [...cs, { subject, group }]),
      remove: (subject) => setChoices((cs) => cs.filter((c) => c.subject !== subject)),
      student, setStudent,
      reset,
    };
  }, [subjects, loadError, choices, student, reset]);

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useWizard(): Wizard {
  const w = useContext(Ctx);
  if (!w) throw new Error('useWizard outside WizardProvider');
  return w;
}
