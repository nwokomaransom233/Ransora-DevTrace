import {
  DEFAULT_TASK_PRIORITY,
  DEFAULT_TASK_STATUS,
  TASK_DESCRIPTION_MAX_LENGTH,
  TASK_PRIORITY_OPTIONS,
  TASK_STATUS_OPTIONS,
  TASK_TITLE_MAX_LENGTH,
  TASK_TITLE_MIN_LENGTH,
  validateCreateTask,
  validateReplaceTask,
  type Project,
  type ProjectMember,
  type Task,
  type TaskPriority,
  type TaskStatus,
} from '@ransora/shared';
import { useEffect, useState, type FormEvent } from 'react';

import { AlertBanner } from '../../components/ui/AlertBanner';
import { Button } from '../../components/ui/Button';
import { SelectField, TextField, TextareaField } from '../../components/ui/FormField';
import { ModalDialog } from '../../components/ui/ModalDialog';
import { isAbortError, normalizeError } from '../../lib/errors';
import { projectsApi } from '../../services/projectsApi';
import { tasksApi } from '../../services/tasksApi';

export interface TaskFormModalProps {
  readonly isOpen: boolean;
  readonly mode: 'create' | 'edit';
  readonly task?: Task | null;
  readonly projects: readonly Project[];
  readonly defaultProjectId?: number;
  readonly onClose: () => void;
  readonly onSaved: (task: Task) => void;
}

export function TaskFormModal({
  isOpen,
  mode,
  task = null,
  projects,
  defaultProjectId,
  onClose,
  onSaved,
}: TaskFormModalProps) {
  const editableProjects = projects.filter(
    (project) =>
      project.currentUserRole === 'owner' || project.currentUserRole === 'editor',
  );

  const [projectId, setProjectId] = useState<string>('');
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [status, setStatus] = useState<TaskStatus>(DEFAULT_TASK_STATUS);
  const [priority, setPriority] = useState<TaskPriority>(DEFAULT_TASK_PRIORITY);
  const [assigneeId, setAssigneeId] = useState<string>('');
  const [dueDate, setDueDate] = useState('');

  const [members, setMembers] = useState<ProjectMember[]>([]);
  const [isLoadingMembers, setIsLoadingMembers] = useState(false);
  const [errors, setErrors] = useState<readonly string[]>([]);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  useEffect(() => {
    if (!isOpen) {
      return;
    }

    if (mode === 'edit' && task) {
      setProjectId(String(task.projectId));
      setTitle(task.title);
      setDescription(task.description);
      setStatus(task.status);
      setPriority(task.priority);
      setAssigneeId(task.assigneeId !== null ? String(task.assigneeId) : '');
      setDueDate(task.dueDate ?? '');
    } else {
      const available = projects.filter(
        (project) =>
          project.currentUserRole === 'owner' || project.currentUserRole === 'editor',
      );
      const fallbackProject =
        (defaultProjectId && available.some((item) => item.id === defaultProjectId)
          ? defaultProjectId
          : available[0]?.id) ?? '';
      setProjectId(fallbackProject !== '' ? String(fallbackProject) : '');
      setTitle('');
      setDescription('');
      setStatus(DEFAULT_TASK_STATUS);
      setPriority(DEFAULT_TASK_PRIORITY);
      setAssigneeId('');
      setDueDate('');
    }
    setErrors([]);
    setSubmitError(null);
  }, [isOpen, mode, task, defaultProjectId, projects]);

  useEffect(() => {
    if (!isOpen) {
      return;
    }
    const parsedProjectId = Number(projectId);
    if (!Number.isSafeInteger(parsedProjectId) || parsedProjectId < 1) {
      setMembers([]);
      return;
    }

    const controller = new AbortController();
    setIsLoadingMembers(true);

    void projectsApi
      .listMembers(parsedProjectId, controller.signal)
      .then((response) => {
        setMembers(response.items);
        setAssigneeId((currentAssignee) => {
          if (!currentAssignee) {
            return '';
          }
          const numericId = Number(currentAssignee);
          return response.items.some((member) => member.userId === numericId)
            ? currentAssignee
            : '';
        });
      })
      .catch((error) => {
        if (!isAbortError(error)) {
          setMembers([]);
        }
      })
      .finally(() => {
        setIsLoadingMembers(false);
      });

    return () => {
      controller.abort();
    };
  }, [isOpen, projectId]);

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setErrors([]);
    setSubmitError(null);

    const parsedProjectId = Number(projectId);
    const parsedAssigneeId = assigneeId === '' ? null : Number(assigneeId);
    const rawPayload = {
      projectId: parsedProjectId,
      title,
      description,
      status,
      priority,
      assigneeId: parsedAssigneeId,
      dueDate: dueDate.trim() === '' ? null : dueDate.trim(),
    };

    const validation =
      mode === 'edit' ? validateReplaceTask(rawPayload) : validateCreateTask(rawPayload);

    if (!validation.valid) {
      setErrors(validation.errors);
      return;
    }

    setIsSubmitting(true);
    try {
      const saved =
        mode === 'edit' && task
          ? await tasksApi.replaceTask(task.id, validation.value)
          : await tasksApi.createTask(validation.value);
      onSaved(saved);
      onClose();
    } catch (error) {
      const normalized = normalizeError(error, 'Unable to save task.');
      setSubmitError(normalized.message);
      setErrors(normalized.details);
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <ModalDialog
      isOpen={isOpen}
      title={mode === 'edit' ? 'Edit Task' : 'Create Task'}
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
            message={submitError ?? 'Please review the task details below.'}
            details={errors}
          />
        ) : null}

        {editableProjects.length === 0 ? (
          <AlertBanner
            tone="warning"
            message="You need Owner or Editor permissions in at least one project to create or edit tasks."
          />
        ) : null}

        <SelectField
          label="Project"
          value={projectId}
          onChange={(event) => setProjectId(event.target.value)}
          disabled={editableProjects.length === 0}
        >
          {editableProjects.length === 0 ? (
            <option value="">No editable projects available</option>
          ) : null}
          {editableProjects.map((project) => (
            <option key={project.id} value={project.id}>
              {project.name} ({project.currentUserRole})
            </option>
          ))}
        </SelectField>

        <TextField
          label="Task title"
          required
          value={title}
          onChange={(event) => setTitle(event.target.value)}
          hint={`${TASK_TITLE_MIN_LENGTH}–${TASK_TITLE_MAX_LENGTH} characters`}
          placeholder="Implement token rotation cleanup"
        />

        <TextareaField
          label="Description"
          value={description}
          onChange={(event) => setDescription(event.target.value)}
          hint={`Optional details (max ${TASK_DESCRIPTION_MAX_LENGTH} characters)`}
          placeholder="Acceptance criteria, edge cases, and verification notes"
        />

        <div className="form-row">
          <SelectField
            label="Status"
            value={status}
            onChange={(event) => setStatus(event.target.value as TaskStatus)}
          >
            {TASK_STATUS_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </SelectField>

          <SelectField
            label="Priority"
            value={priority}
            onChange={(event) => setPriority(event.target.value as TaskPriority)}
          >
            {TASK_PRIORITY_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </SelectField>
        </div>

        <div className="form-row">
          <SelectField
            label="Assignee"
            value={assigneeId}
            disabled={isLoadingMembers || editableProjects.length === 0}
            onChange={(event) => setAssigneeId(event.target.value)}
            hint="Only members of the selected project can be assigned"
          >
            <option value="">
              {isLoadingMembers ? 'Loading project members...' : 'Unassigned'}
            </option>
            {members.map((member) => (
              <option key={member.userId} value={member.userId}>
                {member.userName} ({member.role})
              </option>
            ))}
          </SelectField>

          <TextField
            label="Due date (UTC)"
            type="date"
            value={dueDate}
            onChange={(event) => setDueDate(event.target.value)}
          />
        </div>

        <div className="modal-footer">
          <Button variant="secondary" onClick={onClose} disabled={isSubmitting}>
            Cancel
          </Button>
          <Button type="submit" disabled={isSubmitting || editableProjects.length === 0}>
            {isSubmitting
              ? mode === 'edit'
                ? 'Saving...'
                : 'Creating...'
              : mode === 'edit'
                ? 'Save Task'
                : 'Create Task'}
          </Button>
        </div>
      </form>
    </ModalDialog>
  );
}
