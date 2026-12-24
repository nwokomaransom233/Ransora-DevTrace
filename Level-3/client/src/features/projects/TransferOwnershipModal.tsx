import {
  validateTransferOwnership,
  type Project,
  type ProjectMember,
} from '@ransora/shared';
import { useEffect, useState, type FormEvent } from 'react';

import { AlertBanner } from '../../components/ui/AlertBanner';
import { Button } from '../../components/ui/Button';
import { SelectField } from '../../components/ui/FormField';
import { ModalDialog } from '../../components/ui/ModalDialog';
import { normalizeError } from '../../lib/errors';
import { projectsApi } from '../../services/projectsApi';

export interface TransferOwnershipModalProps {
  readonly isOpen: boolean;
  readonly project: Project;
  readonly members: readonly ProjectMember[];
  readonly onClose: () => void;
  readonly onTransferred: (updatedProject: Project) => void;
}

export function TransferOwnershipModal({
  isOpen,
  project,
  members,
  onClose,
  onTransferred,
}: TransferOwnershipModalProps) {
  const eligibleMembers = members.filter((member) => member.role !== 'owner');
  const [selectedOwnerId, setSelectedOwnerId] = useState('');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  useEffect(() => {
    if (!isOpen) {
      return;
    }
    const firstEligible = members.find((member) => member.role !== 'owner');
    setSelectedOwnerId(firstEligible ? String(firstEligible.userId) : '');
    setErrorMessage(null);
  }, [isOpen, members, project.id]);

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setErrorMessage(null);

    const validation = validateTransferOwnership({
      newOwnerId: Number(selectedOwnerId),
    });

    if (!validation.valid) {
      setErrorMessage(
        validation.errors[0] ?? 'Select an existing collaborator to receive ownership.',
      );
      return;
    }

    setIsSubmitting(true);
    try {
      const updated = await projectsApi.transferOwnership(project.id, validation.value);
      onTransferred(updated);
      onClose();
    } catch (error) {
      setErrorMessage(
        normalizeError(error, 'Unable to transfer project ownership.').message,
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <ModalDialog
      isOpen={isOpen}
      title="Transfer Project Ownership"
      onClose={onClose}
      closeDisabled={isSubmitting}
    >
      <form
        className="form-stack"
        noValidate
        onSubmit={(event) => {
          void handleSubmit(event);
        }}
      >
        <AlertBanner
          tone="warning"
          message={`Transferring ownership of "${project.name}" changes your project role from Owner to Editor immediately.`}
        />

        {errorMessage ? <AlertBanner tone="danger" message={errorMessage} /> : null}

        {eligibleMembers.length === 0 ? (
          <AlertBanner
            tone="info"
            message="Add at least one active collaborator before transferring project ownership."
          />
        ) : (
          <SelectField
            label="New project owner"
            value={selectedOwnerId}
            onChange={(event) => setSelectedOwnerId(event.target.value)}
          >
            {eligibleMembers.map((member) => (
              <option key={member.userId} value={member.userId}>
                {member.userName} ({member.userEmail}) — currently {member.role}
              </option>
            ))}
          </SelectField>
        )}

        <div className="modal-footer">
          <Button variant="secondary" onClick={onClose} disabled={isSubmitting}>
            Cancel
          </Button>
          <Button
            variant="danger"
            type="submit"
            disabled={isSubmitting || eligibleMembers.length === 0}
          >
            {isSubmitting ? 'Transferring...' : 'Transfer Ownership'}
          </Button>
        </div>
      </form>
    </ModalDialog>
  );
}
