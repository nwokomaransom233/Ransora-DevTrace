import { type FormEvent, useEffect, useRef, useState } from 'react';
import {
  DEFAULT_TASK_PRIORITY,
  DEFAULT_TASK_STATUS,
  isTaskPriority,
  isTaskStatus,
  type Project,
  type SanitizedTaskPayload,
  type Task,
  TASK_PRIORITY_OPTIONS,
  TASK_STATUS_OPTIONS,
  type TaskPriority,
  type TaskStatus,
  validateCreateTask,
} from '@ransora/shared';

import { Button } from '../common/Button';
import {
  SelectField,
  TextAreaField,
  TextInputField,
} from '../common/FormFields';
import { ModalDialog } from '../common/ModalDialog';

export interface TaskFormModalProps {
  readonly isOpen: boolean;
  readonly mode: 'create' | 'edit';
  readonly initialTask?: Task | null;
  readonly projects: readonly Project[];
  readonly isSubmitting?: boolean;
  readonly serverError?: { message: string; details?: readonly string[] } | null;
  readonly onSubmit: (payload: SanitizedTaskPayload) => void | Promise<void>;
  readonly onClose: () => void;
}

interface TaskFormDraft {
  projectId: string;
  title: string;
  description: string;
  status: TaskStatus;
  priority: TaskPriority;
  assignee: string;
  dueDate: string;
}

function buildInitialDraft(
  mode: 'create' | 'edit',
  initialTask: Task | null | undefined,
  projects: readonly Project[],
): TaskFormDraft {
  if (mode === 'edit' && initialTask) {
    return {
      projectId: String(initialTask.projectId),
      title: initialTask.title,
      description: initialTask.description,
      status: initialTask.status,
      priority: initialTask.priority,
      assignee: initialTask.assignee,
      dueDate: initialTask.dueDate ?? '',
    };
  }

  return {
    projectId: projects[0] ? String(projects[0].id) : '',
    title: '',
    description: '',
    status: DEFAULT_TASK_STATUS,
    priority: DEFAULT_TASK_PRIORITY,
    assignee: '',
    dueDate: '',
  };
}

/**
 * Controlled Create/Edit task modal inside a native <dialog>. Validates
 * synchronously with @ransora/shared rules and preserves user input if the
 * server returns an error.
 */
export function TaskFormModal({
  isOpen,
  mode,
  initialTask,
  projects,
  isSubmitting = false,
  serverError = null,
  onSubmit,
  onClose,
}: TaskFormModalProps) {
  const [draft, setDraft] = useState<TaskFormDraft>(() =>
    buildInitialDraft(mode, initialTask, projects),
  );
  const [validationErrors, setValidationErrors] = useState<string[]>([]);

  const projectsRef = useRef(projects);
  projectsRef.current = projects;

  const initialTaskRef = useRef(initialTask);
  initialTaskRef.current = initialTask;

  const lastSessionKeyRef = useRef<string | null>(null);
  const initialTaskId = initialTask?.id ?? null;

  useEffect(() => {
    if (!isOpen) {
      lastSessionKeyRef.current = null;
      return;
    }

    const sessionKey = `${mode}:${initialTaskId ?? 'new'}`;
    if (lastSessionKeyRef.current !== sessionKey) {
      lastSessionKeyRef.current = sessionKey;
      setDraft(buildInitialDraft(mode, initialTaskRef.current, projectsRef.current));
      setValidationErrors([]);
    }
  }, [isOpen, mode, initialTaskId]);

  useEffect(() => {
    if (!isOpen || mode !== 'create' || projects.length === 0) {
      return;
    }

    const firstProjectId = projects[0] ? String(projects[0].id) : '';
    if (!firstProjectId) {
      return;
    }

    setDraft((prev) => {
      if (prev.projectId !== '') {
        return prev;
      }
      return { ...prev, projectId: firstProjectId };
    });
  }, [isOpen, mode, projects]);

  const handleSubmit = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault();
    if (isSubmitting) {
      return;
    }

    const parsedProjectId = draft.projectId ? Number(draft.projectId) : 0;
    const validation = validateCreateTask({
      projectId: parsedProjectId,
      title: draft.title,
      description: draft.description,
      status: draft.status,
      priority: draft.priority,
      assignee: draft.assignee,
      dueDate: draft.dueDate === '' ? null : draft.dueDate,
    });

    if (!validation.valid) {
      setValidationErrors([...validation.errors]);
      return;
    }

    setValidationErrors([]);
    void onSubmit(validation.value);
  };

  const projectOptions = projects.map((project) => ({
    value: String(project.id),
    label: project.name,
  }));

  const title = mode === 'edit' ? 'Edit Task' : 'Create New Task';

  return (
    <ModalDialog
      isOpen={isOpen}
      title={title}
      titleId="task-form-dialog-title"
      isBusy={isSubmitting}
      onRequestClose={onClose}
    >
      <form className="dialog-body" style={{ padding: 0 }} onSubmit={handleSubmit} noValidate>
        {validationErrors.length > 0 || serverError ? (
          <div className="form-error-summary" role="alert">
            <p>
              {serverError?.message ?? 'Please fix the following validation issues:'}
            </p>
            <ul>
              {validationErrors.map((err) => (
                <li key={err}>{err}</li>
              ))}
              {serverError?.details?.map((detail) => (
                <li key={detail}>{detail}</li>
              ))}
            </ul>
          </div>
        ) : null}

        <SelectField
          id="task-form-project"
          label="Project"
          required
          emptyOptionLabel={
            projects.length === 0 ? 'Create a project first' : 'Select a project'
          }
          options={projectOptions}
          value={draft.projectId}
          disabled={isSubmitting || projects.length === 0}
          onChange={(event) =>
            setDraft((prev) => ({ ...prev, projectId: event.target.value }))
          }
        />

        <TextInputField
          id="task-form-title"
          label="Task Title"
          required
          maxLength={120}
          placeholder="e.g. Implement PostgreSQL task repository"
          value={draft.title}
          disabled={isSubmitting}
          onChange={(event) =>
            setDraft((prev) => ({ ...prev, title: event.target.value }))
          }
        />

        <TextAreaField
          id="task-form-description"
          label="Description"
          maxLength={500}
          placeholder="Outline acceptance criteria or technical notes..."
          value={draft.description}
          disabled={isSubmitting}
          onChange={(event) =>
            setDraft((prev) => ({ ...prev, description: event.target.value }))
          }
        />

        <div className="form-row">
          <SelectField
            id="task-form-status"
            label="Status"
            options={TASK_STATUS_OPTIONS}
            value={draft.status}
            disabled={isSubmitting}
            onChange={(event) => {
              const val = event.target.value;
              if (isTaskStatus(val)) {
                setDraft((prev) => ({ ...prev, status: val }));
              }
            }}
          />

          <SelectField
            id="task-form-priority"
            label="Priority"
            options={TASK_PRIORITY_OPTIONS}
            value={draft.priority}
            disabled={isSubmitting}
            onChange={(event) => {
              const val = event.target.value;
              if (isTaskPriority(val)) {
                setDraft((prev) => ({ ...prev, priority: val }));
              }
            }}
          />
        </div>

        <div className="form-row">
          <TextInputField
            id="task-form-assignee"
            label="Assignee"
            maxLength={80}
            placeholder="e.g. Nwokoma Ransom Chidubem"
            value={draft.assignee}
            disabled={isSubmitting}
            onChange={(event) =>
              setDraft((prev) => ({ ...prev, assignee: event.target.value }))
            }
          />

          <TextInputField
            id="task-form-due-date"
            type="date"
            label="Due Date"
            value={draft.dueDate}
            disabled={isSubmitting}
            onChange={(event) =>
              setDraft((prev) => ({ ...prev, dueDate: event.target.value }))
            }
          />
        </div>

        <div className="dialog-actions">
          <Button variant="secondary" disabled={isSubmitting} onClick={onClose}>
            Cancel
          </Button>
          <Button
            type="submit"
            variant="primary"
            disabled={isSubmitting || projects.length === 0}
          >
            {isSubmitting
              ? 'Saving...'
              : mode === 'edit'
                ? 'Save Changes'
                : 'Create Task'}
          </Button>
        </div>
      </form>
    </ModalDialog>
  );
}
