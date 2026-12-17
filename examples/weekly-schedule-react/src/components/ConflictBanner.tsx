import { describeConflict, type Conflict } from '../conflicts';

export function ConflictBanner({ conflicts }: { conflicts: Conflict[] }) {
  if (!conflicts.length) return null;
  return (
    <div className="banner" role="alert" data-testid="conflict-banner">
      <strong>Schedule clash</strong>
      {conflicts.map((c) => <p key={`${c.a}-${c.b}-${c.day}`}>{describeConflict(c)}</p>)}
    </div>
  );
}
