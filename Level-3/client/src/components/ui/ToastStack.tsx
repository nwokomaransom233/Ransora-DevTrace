import { Button } from './Button';

export interface ToastMessage {
  readonly id: string;
  readonly tone: 'info' | 'success' | 'error';
  readonly title: string;
  readonly description?: string;
}

export function ToastStack({
  toasts,
  onDismiss,
}: {
  readonly toasts: readonly ToastMessage[];
  readonly onDismiss: (id: string) => void;
}) {
  if (toasts.length === 0) {
    return null;
  }

  return (
    <div className="toast-stack" aria-live="polite" aria-label="Live notifications">
      {toasts.map((toast) => (
        <div
          key={toast.id}
          className={`toast-item ${
            toast.tone === 'error'
              ? 'is-error'
              : toast.tone === 'success'
                ? 'is-success'
                : ''
          }`.trim()}
          role="status"
        >
          <div>
            <strong>{toast.title}</strong>
            {toast.description ? <p className="form-hint">{toast.description}</p> : null}
          </div>
          <Button
            variant="ghost"
            size="sm"
            onClick={() => onDismiss(toast.id)}
            aria-label={`Dismiss ${toast.title}`}
          >
            Close
          </Button>
        </div>
      ))}
    </div>
  );
}
