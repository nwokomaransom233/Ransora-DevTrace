import { Button } from '../common/Button';

export interface ErrorPanelProps {
  readonly title?: string;
  readonly message: string;
  readonly details?: readonly string[];
  readonly onRetry?: () => void;
  readonly retryLabel?: string;
}

/**
 * Accessible alert panel for failed network or API data loads with retry action.
 */
export function ErrorPanel({
  title = 'Unable to load workspace data',
  message,
  details,
  onRetry,
  retryLabel = 'Retry',
}: ErrorPanelProps) {
  return (
    <div className="state-panel is-error" role="alert">
      <h3 className="state-panel-title">{title}</h3>
      <p className="state-panel-text">{message}</p>
      {details && details.length > 0 ? (
        <ul>
          {details.map((detail) => (
            <li key={detail}>{detail}</li>
          ))}
        </ul>
      ) : null}
      {onRetry ? (
        <Button variant="primary" onClick={onRetry}>
          {retryLabel}
        </Button>
      ) : null}
    </div>
  );
}
