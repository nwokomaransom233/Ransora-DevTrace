import {
  DEFAULT_PROJECT_STATUS,
  PROJECT_DESCRIPTION_MAX_LENGTH,
  PROJECT_NAME_MAX_LENGTH,
  PROJECT_NAME_MIN_LENGTH,
  PROJECT_STATUS_OPTIONS,
  validateCreateProject,
  validateReplaceProject,
  type Project,
  type ProjectStatus,
} from '@ransora/shared';
import { useEffect, useState, type FormEvent } from 'react';

import { AlertBanner } from '../../components/ui/AlertBanner';
import { Button } from '../../components/ui/Button';
import { SelectField, TextField, TextareaField } from '../../components/ui/FormField';
import { ModalDialog } from '../../components/ui/ModalDialog';
import { normalizeError } from '../../lib/errors';
import { projectsApi } from '../../services/projectsApi';

export interface ProjectFormModalProps {
  readonly isOpen: boolean;
  readonly mode: 'create' | 'edit';
  readonly project?: Project | null;
  readonly onClose: () => void;
  readonly onSaved: (project: Project) => void;
}

export function ProjectFormModal({
  isOpen,
  mode,
  project = null,
  onClose,
  onSaved,
}: ProjectFormModalProps) {
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [status, setStatus] = useState<ProjectStatus>(DEFAULT_PROJECT_STATUS);
  const [errors, setErrors] = useState<readonly string[]>([]);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  useEffect(() => {
    if (!isOpen) {
      return;
    }
    if (mode === 'edit' && project) {
      setName(project.name);
      setDescription(project.description);
      setStatus(project.status);
    } else {
      setName('');
      setDescription('');
      setStatus(DEFAULT_PROJECT_STATUS);
    }
    setErrors([]);
    setSubmitError(null);
  }, [isOpen, mode, project]);

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setErrors([]);
    setSubmitError(null);

    const rawPayload = { name, description, status };
    const validation =
      mode === 'edit'
        ? validateReplaceProject(rawPayload)
        : validateCreateProject(rawPayload);

    if (!validation.valid) {
      setErrors(validation.errors);
      return;
    }

    setIsSubmitting(true);
    try {
      const saved =
        mode === 'edit' && project
          ? await projectsApi.replaceProject(project.id, validation.value)
          : await projectsApi.createProject(validation.value);
      onSaved(saved);
      onClose();
    } catch (error) {
      const normalized = normalizeError(error, 'Unable to save project.');
      setSubmitError(normalized.message);
      setErrors(normalized.details);
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <ModalDialog
      isOpen={isOpen}
      title={mode === 'edit' ? 'Edit Project' : 'Create Project'}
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
        {submitError || errors.length > 0 ? (
          <AlertBanner
            tone="danger"
            message={submitError ?? 'Please review the project details below.'}
            details={errors}
          />
        ) : null}

        <TextField
          label="Project name"
          required
          value={name}
          onChange={(event) => setName(event.target.value)}
          hint={`${PROJECT_NAME_MIN_LENGTH}–${PROJECT_NAME_MAX_LENGTH} characters, unique per owner`}
          placeholder="API Gateway Overhaul"
        />

        <TextareaField
          label="Description"
          value={description}
          onChange={(event) => setDescription(event.target.value)}
          hint={`Optional summary (max ${PROJECT_DESCRIPTION_MAX_LENGTH} characters)`}
          placeholder="Scope, goals, and key deliverables"
        />

        <SelectField
          label="Status"
          value={status}
          onChange={(event) => setStatus(event.target.value as ProjectStatus)}
        >
          {PROJECT_STATUS_OPTIONS.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </SelectField>

        <div className="modal-footer">
          <Button variant="secondary" onClick={onClose} disabled={isSubmitting}>
            Cancel
          </Button>
          <Button type="submit" disabled={isSubmitting}>
            {isSubmitting
              ? mode === 'edit'
                ? 'Saving...'
                : 'Creating...'
              : mode === 'edit'
                ? 'Save Changes'
                : 'Create Project'}
          </Button>
        </div>
      </form>
    </ModalDialog>
  );
}
