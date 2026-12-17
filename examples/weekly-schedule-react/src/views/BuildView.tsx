import { useNavigate } from 'react-router';
import { ConflictBanner } from '../components/ConflictBanner';
import { Stepper } from '../components/Stepper';
import { SubjectList } from '../components/SubjectList';
import { WeekGrid } from '../components/WeekGrid';
import { useWizard } from '../state';

export function BuildView() {
  const w = useWizard();
  const navigate = useNavigate();
  const n = w.choices.length;
  return (
    <main className="page">
      <Stepper current={0} />
      <h1>Build your week</h1>
      <p className="counter" data-testid="credit-counter">{n} {n === 1 ? 'subject' : 'subjects'} · {w.totalCredits} credits</p>
      <ConflictBanner conflicts={w.conflicts} />
      <WeekGrid subjects={w.subjects} choices={w.choices} conflicts={w.conflicts} />
      <div className="actions">
        <button type="button" className="primary" disabled={!w.canContinue} aria-describedby="next-reason"
          onClick={() => navigate('/student')} data-testid="next">Next</button>
        <p id="next-reason" className="reason" data-testid="next-reason">{w.blockedReason}</p>
      </div>
      {w.loadError
        ? <p role="alert" className="error">Couldn't load subjects. Reload the page to retry.</p>
        : <SubjectList subjects={w.subjects} choices={w.choices} onChoose={w.choose} onRemove={w.remove} />}
    </main>
  );
}
