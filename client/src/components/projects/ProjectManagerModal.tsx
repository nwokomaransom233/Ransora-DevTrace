import { type FormEvent, useEffect, useState } from 'react';
import {
  DEFAULT_PROJECT_STATUS,
  type Project,
  type SanitizedProjectPayload,
  validateCreateProject,
} from '@ransora/shared';

import { Button } from '../common/Button';
import { ModalDialog } from '../common/ModalDialog';
import { EmptyState } from '../feedback/EmptyState';
import { ProjectCard } from './ProjectCard';
import { type ProjectFormDraft, ProjectFormFields } from './ProjectFormFields';

export interface ProjectManagerModalProps {
  readonly isOpen: boolean;
  readonly projects: readonly Project[];
  readonly isSubmitting?: boolean;
  readonly deletingProjectId?: number | null;
  readonly serverError?: { message: string; details?: readonly string[] } | null;
  readonly onSaveProject: (
    payload: SanitizedProjectPayload,
    editingProjectId: number | null,
  ) => void | Promise<void>;
  readonly onDeleteProject: (project: Project) => void;
  readonly onFilterByProject: (projectId: number) => void;
  readonly onClose: () => void;
}

const EMPTY_DRAFT: ProjectFormDraft = {
  name: '',
  description: '',
  status: DEFAULT_PROJECT_STATUS,
};

/**
 * Modal workspace for inspecting project cards, creating/editing projects,
 * jumping straight to project-filtered tasks, and deleting empty projects.
 */
export function ProjectManagerModal({
  isOpen,
  projects,
  isSubmitting = false,
  deletingProjectId = null,
  serverError = null,
  onSaveProject,
  onDeleteProject,
  onFilterByProject,
  onClose,
}: ProjectManagerModalProps) {
  const [editingProject, setEditingProject] = useState<Project | null>(null);
  const [draft, setDraft] = useState<ProjectFormDraft>(EMPTY_DRAFT);
  const [validationErrors, setValidationErrors] = useState<string[]>([]);

  useEffect(() => {
    if (!isOpen) {
      setEditingProject(null);
      setDraft(EMPTY_DRAFT);
      setValidationErrors([]);
    }
  }, [isOpen]);

  const handleStartEdit = (project: Project): void => {
    setEditingProject(project);
    setDraft({
      name: project.name,
      description: project.description,
      status: project.status,
    });
    setValidationErrors([]);
  };

  const handleCancelEdit = (): void => {
    setEditingProject(null);
    setDraft(EMPTY_DRAFT);
    setValidationErrors([]);
  };

  const handleSubmit = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault();
    if (isSubmitting) {
      return;
    }

    const validation = validateCreateProject(draft);
    if (!validation.valid) {
      setValidationErrors([...validation.errors]);
      return;
    }

    setValidationErrors([]);
    void onSaveProject(validation.value, editingProject ? editingProject.id : null);
  };

  return (
    <ModalDialog
      isOpen={isOpen}
      title="Manage Projects"
      titleId="project-manager-dialog-title"
      size="wide"
      isBusy={isSubmitting || deletingProjectId !== null}
      onRequestClose={onClose}
    >
      <form onSubmit={handleSubmit} noValidate>
        <div className="section-header">
          <h3 className="section-title">
            {editingProject ? `Edit "${editingProject.name}"` : 'New Project'}
          </h3>
          {editingProject ? (
            <Button size="sm" variant="ghost" onClick={handleCancelEdit}>
              Cancel Edit
            </Button>
          ) : null}
        </div>

        {validationErrors.length > 0 || serverError ? (
          <div className="form-error-summary" role="alert" style={{ marginBottom: '0.75rem' }}>
            <p>
              {serverError?.message ?? 'Please resolve the following project errors:'}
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

        <div style={{ display: 'flex', flexDirection: 'column', gap: '0.85rem' }}>
          <ProjectFormFields
            draft={draft}
            disabled={isSubmitting}
            onChange={setDraft}
          />
          <div className="dialog-actions" style={{ borderTop: 'none', paddingTop: 0 }}>
            <Button type="submit" variant="primary" disabled={isSubmitting}>
              {isSubmitting
                ? 'Saving...'
                : editingProject
                  ? 'Save Project Changes'
                  : 'Create Project'}
            </Button>
          </div>
        </div>
      </form>

      <section aria-label="Existing projects">
        <div className="section-header">
          <h3 className="section-title">Existing Projects ({projects.length})</h3>
        </div>

        {projects.length === 0 ? (
          <EmptyState
            title="No projects available"
            description="Create a project above before adding tasks."
          />
        ) : (
          <div className="project-card-grid">
            {projects.map((project) => (
              <ProjectCard
                key={project.id}
                project={project}
                isDeleting={deletingProjectId === project.id}
                onFilterByProject={(projectId) => {
                  onFilterByProject(projectId);
                  onClose();
                }}
                onEdit={handleStartEdit}
                onDelete={onDeleteProject}
              />
            ))}
          </div>
        )}
      </section>
    </ModalDialog>
  );
}
