import { AlertBanner } from './AlertBanner';
import { Button } from './Button';
import { ModalDialog } from './ModalDialog';

export interface ConfirmDialogProps {
  readonly isOpen: boolean;
  readonly title: string;
  readonly description: string;
  readonly confirmLabel?: string;
  readonly cancelLabel?: string;
  readonly variant?: 'danger' | 'primary';
  readonly isSubmitting?: boolean;
  readonly errorMessage?: string | null;
  readonly onConfirm: () => void;
  readonly onCancel: () => void;
}

export function ConfirmDialog({
  isOpen,
  title,
  description,
  confirmLabel = 'Confirm',
  cancelLabel = 'Cancel',
  variant = 'danger',
  isSubmitting = false,
  errorMessage = null,
  onConfirm,
  onCancel,
}: ConfirmDialogProps) {
  return (
    <ModalDialog
      isOpen={isOpen}
      title={title}
      onClose={onCancel}
      closeDisabled={isSubmitting}
      footer={
        <>
          <Button variant="secondary" onClick={onCancel} disabled={isSubmitting}>
            {cancelLabel}
          </Button>
          <Button variant={variant} onClick={onConfirm} disabled={isSubmitting}>
            {isSubmitting ? 'Processing...' : confirmLabel}
          </Button>
        </>
      }
    >
      <div className="form-stack">
        <p className="alert-message">{description}</p>
        {errorMessage ? <AlertBanner tone="danger" message={errorMessage} /> : null}
      </div>
    </ModalDialog>
  );
}
