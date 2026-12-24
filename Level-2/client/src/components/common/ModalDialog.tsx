import { type ReactNode, type SyntheticEvent, useEffect, useRef } from 'react';

import { Button } from './Button';

export interface ModalDialogProps {
  readonly isOpen: boolean;
  readonly title: string;
  readonly titleId: string;
  readonly size?: 'md' | 'wide' | 'compact';
  readonly isBusy?: boolean;
  readonly onRequestClose: () => void;
  readonly children: ReactNode;
}

/**
 * Controlled native <dialog> wrapper preserving browser-native focus trapping,
 * ::backdrop styling, Escape-key handling (blocked while async requests are
 * in flight), and deterministic focus restoration to the triggering element.
 */
export function ModalDialog({
  isOpen,
  title,
  titleId,
  size = 'md',
  isBusy = false,
  onRequestClose,
  children,
}: ModalDialogProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const triggerElementRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) {
      return;
    }

    if (isOpen) {
      if (!dialog.open) {
        triggerElementRef.current =
          document.activeElement instanceof HTMLElement
            ? document.activeElement
            : null;
        dialog.showModal();
      }
      return;
    }

    if (dialog.open) {
      dialog.close();
    }

    if (triggerElementRef.current && triggerElementRef.current.isConnected) {
      triggerElementRef.current.focus();
      triggerElementRef.current = null;
    }
  }, [isOpen]);

  const handleCancel = (event: SyntheticEvent<HTMLDialogElement>): void => {
    event.preventDefault();
    if (!isBusy) {
      onRequestClose();
    }
  };

  const handleBackdropClick = (event: React.MouseEvent<HTMLDialogElement>): void => {
    if (!isBusy && event.target === dialogRef.current) {
      onRequestClose();
    }
  };

  const sizeClass =
    size === 'wide' ? 'is-wide' : size === 'compact' ? 'is-compact' : '';

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      aria-modal="true"
      className={`app-dialog ${sizeClass}`.trim()}
      onCancel={handleCancel}
      onClick={handleBackdropClick}
    >
      <div className="dialog-header">
        <h2 id={titleId} className="dialog-title">
          {title}
        </h2>
        <Button
          variant="ghost"
          size="sm"
          aria-label={`Close ${title}`}
          disabled={isBusy}
          onClick={onRequestClose}
        >
          ✕
        </Button>
      </div>
      <div className="dialog-body">{children}</div>
    </dialog>
  );
}
