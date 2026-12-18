import { Button } from '../common/Button';
import { ModalDialog } from '../common/ModalDialog';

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
