import { useState } from 'react';
import { Link, Navigate, useNavigate } from 'react-router';
import { putStudent, type Student } from '../api';
import { Stepper } from '../components/Stepper';
import { StudentForm } from '../components/StudentForm';
import { useWizard } from '../state';

export function StudentView() {
  const w = useWizard();
  const navigate = useNavigate();
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  if (!w.canContinue) return <Navigate to="/build" replace />;

  async function submit(s: Student) {
    setSubmitting(true);
    setError('');
    try {
      w.setStudent(await putStudent(s));
      navigate('/review');
    } catch {
      setError("Couldn't save your details. Try again.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <main className="page">
      <Stepper current={1} />
      <h1>Your details</h1>
      <p className="muted">Valcourt Institute · Spring term</p>
      <StudentForm initial={w.student} onSubmit={submit} submitting={submitting} submitError={error} />
      <Link to="/build" className="link">← Back to subjects</Link>
    </main>
  );
}
