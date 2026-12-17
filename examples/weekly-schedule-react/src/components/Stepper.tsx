const STEPS = ['Build', 'Student', 'Review'];

export function Stepper({ current }: { current: number }) {
  return (
    <ol className="stepper" aria-label="Steps">
      {STEPS.map((label, i) => (
        <li key={label} className={i === current ? 'current' : i < current ? 'done' : ''} aria-current={i === current ? 'step' : undefined}>
          <span className="step-num">{i + 1}</span>
          <span>{label}</span>
        </li>
      ))}
    </ol>
  );
}
