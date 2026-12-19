import type { Project } from '@ransora/shared';

import { ProjectStatusBadge } from '../common/Badges';
import { Button } from '../common/Button';

export interface ProjectCardProps {
  readonly project: Project;
  readonly isDeleting?: boolean;
  readonly isBusy?: boolean;
  readonly onFilterByProject: (projectId: number) => void;
  readonly onEdit: (project: Project) => void;
  readonly onDelete: (project: Project) => void;
}

/**
 * Reusable project card displaying project status, description, task/completion
 * counts, and filter/edit/delete actions.
 */
export function ProjectCard({
  project,
  isDeleting = false,
  isBusy = false,
  onFilterByProject,
  onEdit,
  onDelete,
}: ProjectCardProps) {
  return (
    <article
      className="project-card"
      aria-label={`Project: ${project.name}`}
    >
      <div className="project-card-header">
        <h3 className="project-card-title">{project.name}</h3>
        <ProjectStatusBadge status={project.status} />
      </div>

      <p className="task-description">
        {project.description || 'No project description provided.'}
      </p>

      <p className="project-card-stats">
        {project.taskCount} {project.taskCount === 1 ? 'task' : 'tasks'} (
        {project.completedTaskCount} completed)
      </p>

      <div className="project-card-actions">
        <Button
          size="sm"
          variant="ghost"
          onClick={() => onFilterByProject(project.id)}
        >
          View Tasks
        </Button>
        <Button
          size="sm"
          variant="secondary"
          disabled={isBusy}
          onClick={() => onEdit(project)}
        >
          Edit
        </Button>
        <Button
          size="sm"
          variant="danger"
          disabled={isBusy || isDeleting || project.taskCount > 0}
          title={
            project.taskCount > 0
              ? 'Reassign or delete associated tasks before deleting this project.'
              : 'Delete empty project'
          }
          onClick={() => onDelete(project)}
        >
          {isDeleting ? 'Deleting...' : 'Delete'}
        </Button>
      </div>
    </article>
  );
}
