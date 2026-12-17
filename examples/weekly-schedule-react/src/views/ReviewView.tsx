import { useState } from 'react';
import { Link, Navigate, useNavigate } from 'react-router';
import { ApiError, putSchedule, scheduleIdFor } from '../api';
import { ScheduleSummary } from '../components/ScheduleSummary';
import { Stepper } from '../components/Stepper';
import { WeekGrid } from '../components/WeekGrid';
import { useWizard } from '../state';
import { showToast } from '../toast';

export function ReviewView() {
  const w = useWizard();
  const navigate = useNavigate();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  if (!w.canContinue || !w.student.id) return <Navigate to="/build" replace />;

  async function save() {
    setSaving(true);
    setError('');
    const id = scheduleIdFor(w.student.id);
    try {
      await putSchedule(id, w.student.id, w.choices);
      showToast('Schedule saved');
      navigate(`/schedules/${id}`); // the saved view clears the draft once mounted
    } catch (e) {
      setError(e instanceof ApiError && e.status === 409 ? `Groups overlap: ${e.body.conflicts?.join('; ')}` : "Couldn't save the schedule. Try again.");
      setSaving(false);
    }
  }

  return (
    <main className="page">
      <Stepper current={2} />
      <h1>Review</h1>
      <p className="counter">{w.choices.length} subjects · {w.totalCredits} credits</p>
      <ScheduleSummary subjects={w.subjects} choices={w.choices} student={w.student} />
      <WeekGrid subjects={w.subjects} choices={w.choices} />
      <div className="actions">
        <button type="button" className="primary" disabled={saving || !w.canContinue} onClick={save} data-testid="save-schedule">Save schedule</button>
        {error && <p role="alert" className="error">{error}</p>}
      </div>
      <Link to="/student" className="link">← Back to your details</Link>
    </main>
  );
}
