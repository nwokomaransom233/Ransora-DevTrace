import type {
  Project,
  ProjectMember,
  ProjectMembershipSummary,
  Task,
  TaskSummary,
} from '@ransora/shared';
import { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';

import { AlertBanner } from '../components/ui/AlertBanner';
import {
  ProjectRoleBadge,
  ProjectStatusBadge,
  TaskPriorityBadge,
  TaskStatusBadge,
} from '../components/ui/Badge';
import { Button } from '../components/ui/Button';
import { Card } from '../components/ui/Card';
import { ConfirmDialog } from '../components/ui/ConfirmDialog';
import { EmptyState } from '../components/ui/EmptyState';
import { LoadingState } from '../components/ui/LoadingState';
import { useAuth } from '../context/AuthContext';
import { ProjectFormModal } from '../features/projects/ProjectFormModal';
import { ProjectMembersPanel } from '../features/projects/ProjectMembersPanel';
import { TransferOwnershipModal } from '../features/projects/TransferOwnershipModal';
import { isAbortError, normalizeError } from '../lib/errors';
import { projectsApi } from '../services/projectsApi';
import { tasksApi } from '../services/tasksApi';
import { formatDate, formatTimestamp } from '../utils/formatters';

interface ProjectDetailData {
  readonly project: Project;
  readonly members: readonly ProjectMember[];
  readonly membership: ProjectMembershipSummary;
  readonly tasks: readonly Task[];
  readonly summary: TaskSummary;
}

export function ProjectDetailPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { user } = useAuth();

  const projectId = Number(id);
  const isValidProjectId = Number.isSafeInteger(projectId) && projectId > 0;

  const [detail, setDetail] = useState<ProjectDetailData | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const [isEditOpen, setIsEditOpen] = useState(false);
  const [isTransferOpen, setIsTransferOpen] = useState(false);
  const [isDeleteOpen, setIsDeleteOpen] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);

  const loadDetail = useCallback(
    async (signal?: AbortSignal) => {
      if (!isValidProjectId) {
        setErrorMessage('Invalid project identifier.');
        setIsLoading(false);
        return;
      }

      setIsLoading(true);
      setErrorMessage(null);
      try {
        const [project, membersRes, membership, tasksRes, summary] = await Promise.all([
          projectsApi.getProject(projectId, signal),
          projectsApi.listMembers(projectId, signal),
          projectsApi.getMyMembership(projectId, signal),
          tasksApi.listTasks({ projectId, limit: 8, page: 1 }, signal),
          tasksApi.getTaskSummary({ projectId }, signal),
        ]);

        setDetail({
          project,
          members: membersRes.items,
          membership,
          tasks: tasksRes.items,
          summary,
        });
      } catch (error) {
        if (isAbortError(error)) {
          return;
        }
        setErrorMessage(normalizeError(error, 'Unable to load project details.').message);
      } finally {
        setIsLoading(false);
      }
    },
    [isValidProjectId, projectId],
  );

  useEffect(() => {
    const controller = new AbortController();
    void loadDetail(controller.signal);
    return () => {
      controller.abort();
    };
  }, [loadDetail]);

  const handleConfirmDelete = async () => {
    if (!detail) {
      return;
    }
    setIsDeleting(true);
    setDeleteError(null);
    try {
      await projectsApi.deleteProject(detail.project.id);
      setIsDeleteOpen(false);
      void navigate('/projects', { replace: true });
    } catch (error) {
      setDeleteError(
        normalizeError(
          error,
          'Unable to delete project. Ensure all tasks are deleted first.',
        ).message,
      );
    } finally {
      setIsDeleting(false);
    }
  };

  if (isLoading) {
    return (
      <Card>
        <LoadingState label="Loading project workspace..." />
      </Card>
    );
  }

  if (errorMessage || !detail) {
    return (
      <div className="form-stack">
        <AlertBanner
          tone="danger"
          message={errorMessage ?? 'Project could not be loaded.'}
          onRetry={() => {
            void loadDetail();
          }}
        />
        <div>
          <Link to="/projects" className="btn btn-secondary btn-sm">
            Back to Projects
          </Link>
        </div>
      </div>
    );
  }

  const { project, members, membership, tasks, summary } = detail;
  const { permissions } = membership;

  return (
    <div className="form-stack">
      <div className="page-header">
        <div>
          <div className="meta-inline">
            <Link to="/projects">Projects</Link>
            <span>/</span>
            <span>#{project.id}</span>
          </div>
          <h1 className="page-header-title">{project.name}</h1>
          <p className="page-header-description">
            {project.description || 'No description provided for this project.'}
          </p>
        </div>

        <div className="page-header-actions">
          <Link
            to={`/tasks?projectId=${project.id}`}
            className="btn btn-secondary btn-sm"
          >
            Open Task Board
          </Link>
          {permissions.canManageProject ? (
            <Button variant="secondary" size="sm" onClick={() => setIsEditOpen(true)}>
              Edit Project
            </Button>
          ) : null}
          {permissions.canTransferOwnership ? (
            <Button variant="secondary" size="sm" onClick={() => setIsTransferOpen(true)}>
              Transfer Ownership
            </Button>
          ) : null}
          {permissions.canManageProject ? (
            <Button
              variant="danger"
              size="sm"
              onClick={() => {
                setDeleteError(null);
                setIsDeleteOpen(true);
              }}
            >
              Delete Project
            </Button>
          ) : null}
        </div>
      </div>

      <Card>
        <div className="meta-inline">
          <ProjectStatusBadge status={project.status} />
          <ProjectRoleBadge role={membership.role} />
          <span>Owner: {project.ownerName}</span>
          <span>
            Task edit access: {permissions.canEditTasks ? 'Allowed' : 'Read-only'}
          </span>
          <span>Updated {formatTimestamp(project.updatedAt)}</span>
        </div>

        <section className="stats-grid" aria-label="Project task counts">
          <div className="stat-card">
            <span className="stat-card-label">Total</span>
            <span className="stat-card-value">{summary.total}</span>
          </div>
          <div className="stat-card">
            <span className="stat-card-label">To Do</span>
            <span className="stat-card-value">{summary.todo}</span>
          </div>
          <div className="stat-card">
            <span className="stat-card-label">In Progress</span>
            <span className="stat-card-value">{summary.inProgress}</span>
          </div>
          <div className="stat-card">
            <span className="stat-card-label">In Review</span>
            <span className="stat-card-value">{summary.inReview}</span>
          </div>
          <div className="stat-card">
            <span className="stat-card-label">Completed</span>
            <span className="stat-card-value">{summary.done}</span>
          </div>
        </section>
      </Card>

      {user ? (
        <ProjectMembersPanel
          projectId={project.id}
          members={members}
          permissions={permissions}
          currentUserId={user.id}
          onMembersChanged={() => loadDetail()}
        />
      ) : null}

      <Card
        title="Recent Project Tasks"
        subtitle="Use the Task Board to filter, search, paginate, create, and update tasks."
        actions={
          <Link to={`/tasks?projectId=${project.id}`} className="btn btn-primary btn-sm">
            Manage Project Tasks
          </Link>
        }
      >
        {tasks.length === 0 ? (
          <EmptyState
            title="No tasks in this project"
            description="Tasks created under this project will appear here."
          />
        ) : (
          <div className="item-list">
            {tasks.map((task) => (
              <div key={task.id} className="list-row">
                <div>
                  <strong>{task.title}</strong>
                  <div className="meta-inline">
                    <span>Assignee: {task.assigneeName ?? 'Unassigned'}</span>
                    <span>Due: {formatDate(task.dueDate)}</span>
                  </div>
                </div>
                <div className="meta-inline">
                  <TaskPriorityBadge priority={task.priority} />
                  <TaskStatusBadge status={task.status} />
                </div>
              </div>
            ))}
          </div>
        )}
      </Card>

      <ProjectFormModal
        isOpen={isEditOpen}
        mode="edit"
        project={project}
        onClose={() => setIsEditOpen(false)}
        onSaved={() => {
          void loadDetail();
        }}
      />

      <TransferOwnershipModal
        isOpen={isTransferOpen}
        project={project}
        members={members}
        onClose={() => setIsTransferOpen(false)}
        onTransferred={() => {
          void loadDetail();
        }}
      />

      <ConfirmDialog
        isOpen={isDeleteOpen}
        title="Delete Project"
        description={`Delete "${project.name}"? Projects with remaining tasks cannot be deleted until tasks are moved or deleted.`}
        confirmLabel="Delete Project"
        isSubmitting={isDeleting}
        errorMessage={deleteError}
        onCancel={() => {
          setIsDeleteOpen(false);
          setDeleteError(null);
        }}
        onConfirm={() => {
          void handleConfirmDelete();
        }}
      />
    </div>
  );
}
