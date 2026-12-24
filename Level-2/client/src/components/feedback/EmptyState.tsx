import { Button } from '../common/Button';

export interface EmptyStateProps {
  readonly title?: string;
  readonly description?: string;
  readonly actionLabel?: string;
  readonly onAction?: () => void;
}

/**
 * Reusable empty-state panel when no tasks or projects match the active query.
 */
export function EmptyState({
  title = 'No tasks match your current view',
  description = 'Try clearing your search or filters, or create a new task to get started.',
  actionLabel,
  onAction,
}: EmptyStateProps) {
  return (
    <div className="state-panel" role="status" aria-live="polite">
      <h3 className="state-panel-title">{title}</h3>
      <p className="state-panel-text">{description}</p>
      {actionLabel && onAction ? (
        <Button variant="secondary" onClick={onAction}>
          {actionLabel}
        </Button>
      ) : null}
    </div>
  );
}
