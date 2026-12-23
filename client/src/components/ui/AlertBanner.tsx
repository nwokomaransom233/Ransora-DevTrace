import { Button } from './Button';

export type AlertTone = 'info' | 'success' | 'warning' | 'danger';

export interface AlertBannerProps {
  readonly tone?: AlertTone;
  readonly title?: string;
  readonly message: string;
  readonly details?: readonly string[];
  readonly onDismiss?: () => void;
  readonly onRetry?: () => void;
}

export function AlertBanner({
  tone = 'info',
  title,
  message,
  details = [],
  onDismiss,
  onRetry,
}: AlertBannerProps) {
  const role = tone === 'danger' || tone === 'warning' ? 'alert' : 'status';

  return (
    <div className={`alert alert-${tone}`} role={role}>
      <div className="alert-body">
        {title ? <p className="alert-title">{title}</p> : null}
        <p className="alert-message">{message}</p>
        {details.length > 0 ? (
          <ul className="alert-list">
            {details.map((detail) => (
              <li key={detail}>{detail}</li>
            ))}
          </ul>
        ) : null}
      </div>
      {onRetry || onDismiss ? (
        <div className="page-header-actions">
          {onRetry ? (
            <Button variant="secondary" size="sm" onClick={onRetry}>
              Retry
            </Button>
          ) : null}
          {onDismiss ? (
            <Button
              variant="ghost"
              size="sm"
              onClick={onDismiss}
              aria-label="Dismiss alert"
            >
              Dismiss
            </Button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
