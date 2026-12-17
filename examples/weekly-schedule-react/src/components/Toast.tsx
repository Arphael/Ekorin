import { useToast } from '../toast';

export function Toast() {
  const message = useToast();
  return (
    <div className="toast-region" role="status" aria-live="polite">
      {message && <div className="toast" data-testid="toast">{message}</div>}
    </div>
  );
}
