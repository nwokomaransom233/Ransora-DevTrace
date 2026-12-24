import type { Project, Task } from '@ransora/shared';

import { Button } from '../common/Button';
import { ModalDialog } from '../common/ModalDialog';

export type DeleteTarget =
  | { readonly kind: 'task'; readonly task: Task }
  | { readonly kind: 'project'; readonly project: Project };

export interface DeleteDialogCopy {
  readonly title: string;
  readonly message: string;
  readonly confirmLabel: string;
}

export function getDeleteDialogCopy(target: DeleteTarget | null): DeleteDialogCopy {
  if (!target) {
    return {
      title: 'Confirm Deletion',
      message: '',
      confirmLabel: 'Delete',
    };
  }

  if (target.kind === 'task') {
    return {
      title: 'Delete Task',
      message: `Are you sure you want to permanently delete task "${target.task.title}" from "${target.task.projectName}"?`,
      confirmLabel: 'Delete Task',
    };
  }

  return {
    title: 'Delete Project',
    message: `Are you sure you want to permanently delete project "${target.project.name}"? Only projects with zero tasks can be removed.`,
    confirmLabel: 'Delete Project',
  };
}

export interface ConfirmDialogProps {
  readonly isOpen: boolean;
  readonly title: string;
  readonly message: string;
  readonly confirmLabel?: string;
  readonly cancelLabel?: string;
  readonly isConfirming?: boolean;
  readonly errorMessage?: string | null;
  readonly onConfirm: () => void;
  readonly onCancel: () => void;
}

/**
 * Accessible confirmation dialog used for destructive actions such as deleting
 * a task or an empty project, preventing double submissions while in flight.
 */
export function ConfirmDialog({
  isOpen,
  title,
  message,
  confirmLabel = 'Delete',
  cancelLabel = 'Cancel',
  isConfirming = false,
  errorMessage,
  onConfirm,
  onCancel,
}: ConfirmDialogProps) {
  return (
    <ModalDialog
      isOpen={isOpen}
      title={title}
      titleId="confirm-dialog-title"
      size="compact"
      isBusy={isConfirming}
      onRequestClose={onCancel}
    >
      <p>{message}</p>

      {errorMessage ? (
        <div className="form-error-summary" role="alert">
          <p>{errorMessage}</p>
        </div>
      ) : null}

      <div className="dialog-actions">
        <Button variant="secondary" disabled={isConfirming} onClick={onCancel}>
          {cancelLabel}
        </Button>
        <Button variant="danger" disabled={isConfirming} onClick={onConfirm}>
          {isConfirming ? 'Deleting...' : confirmLabel}
        </Button>
      </div>
    </ModalDialog>
  );
}
