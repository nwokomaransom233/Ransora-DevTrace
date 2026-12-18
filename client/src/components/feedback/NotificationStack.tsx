import { Button } from '../common/Button';

export type NotificationTone = 'info' | 'success' | 'error';

export interface NotificationItem {
  readonly id: string;
  readonly tone: NotificationTone;
  readonly message: string;
}

export interface NotificationStackProps {
  readonly notifications: readonly NotificationItem[];
  readonly onDismiss: (id: string) => void;
}

/**
 * Accessible toast stack preserving Level 1 semantics (role="alert" for errors,
 * polite status region for info/success updates).
 */
export function NotificationStack({
  notifications,
  onDismiss,
}: NotificationStackProps) {
  if (notifications.length === 0) {
    return null;
  }

  return (
    <section
      className="notification-region"
      aria-label="Workspace notifications"
      aria-live="polite"
    >
      {notifications.map((item) => {
        const toneClass =
          item.tone === 'success'
            ? 'is-success'
            : item.tone === 'error'
              ? 'is-error'
              : '';

        return (
          <div
            key={item.id}
            role={item.tone === 'error' ? 'alert' : 'status'}
            className={`notification-banner ${toneClass}`.trim()}
          >
            <span>{item.message}</span>
            <Button
              variant="ghost"
              size="sm"
              aria-label="Dismiss notification"
              onClick={() => onDismiss(item.id)}
            >
              ✕
            </Button>
          </div>
        );
      })}
    </section>
  );
}
