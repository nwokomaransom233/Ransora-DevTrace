import {
  DEFAULT_PAGE_LIMIT,
  TASK_PRIORITY_OPTIONS,
  TASK_STATUS_OPTIONS,
  type PaginationMeta,
  type Project,
  type ProjectMember,
  type Task,
  type TaskPriority,
  type TaskStatus,
  type TaskSummary,
} from '@ransora/shared';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';

import { AlertBanner } from '../components/ui/AlertBanner';
import { TaskPriorityBadge, TaskStatusBadge } from '../components/ui/Badge';
import { Button } from '../components/ui/Button';
import { Card } from '../components/ui/Card';
import { ConfirmDialog } from '../components/ui/ConfirmDialog';
import { EmptyState } from '../components/ui/EmptyState';
import { SelectField, TextField } from '../components/ui/FormField';
import { LoadingState } from '../components/ui/LoadingState';
import { PaginationControls } from '../components/ui/PaginationControls';
import { useAuth } from '../context/AuthContext';
import { TaskDetailPanel } from '../features/tasks/TaskDetailPanel';
import { TaskFormModal } from '../features/tasks/TaskFormModal';
import { useDebouncedValue } from '../hooks/useDebouncedValue';
import { isAbortError, normalizeError } from '../lib/errors';
import { projectsApi } from '../services/projectsApi';
import { tasksApi } from '../services/tasksApi';
import { formatDate } from '../utils/formatters';

const INITIAL_META: PaginationMeta = {
  count: 0,
  total: 0,
  limit: DEFAULT_PAGE_LIMIT,
  offset: 0,
  page: 1,
  totalPages: 0,
  hasMore: false,
};

const EMPTY_SUMMARY: TaskSummary = {
  total: 0,
  todo: 0,
  inProgress: 0,
  inReview: 0,
  done: 0,
};

export function TasksPage() {
  const { user } = useAuth();
  const [searchParams, setSearchParams] = useSearchParams();

  const initialProjectParam = searchParams.get('projectId');
  const [projectIdFilter, setProjectIdFilter] = useState<number | ''>(() => {
    const parsed = Number(initialProjectParam);
    return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : '';
  });
  const [statusFilter, setStatusFilter] = useState<TaskStatus | ''>('');
  const [priorityFilter, setPriorityFilter] = useState<TaskPriority | ''>('');
  const [assignedScope, setAssignedScope] = useState<'all' | 'me'>('all');
  const [searchInput, setSearchInput] = useState('');
  const [page, setPage] = useState(1);

  const debouncedSearch = useDebouncedValue(searchInput.trim(), 220);

  const [projects, setProjects] = useState<Project[]>([]);
  const [tasks, setTasks] = useState<Task[]>([]);
  const [meta, setMeta] = useState<PaginationMeta>(INITIAL_META);
  const [summary, setSummary] = useState<TaskSummary>(EMPTY_SUMMARY);
  const [isLoading, setIsLoading] = useState(true);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const [selectedTaskId, setSelectedTaskId] = useState<number | null>(null);
  const [membersByProject, setMembersByProject] = useState<
    Record<number, ProjectMember[]>
  >({});
  const [isLoadingMembers, setIsLoadingMembers] = useState(false);
  const [isMutating, setIsMutating] = useState(false);

  const [modalState, setModalState] = useState<{
    readonly isOpen: boolean;
    readonly mode: 'create' | 'edit';
    readonly task: Task | null;
  }>({ isOpen: false, mode: 'create', task: null });

  const [taskToDelete, setTaskToDelete] = useState<Task | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    void projectsApi
      .listProjects(undefined, controller.signal)
      .then((res) => setProjects(res.items))
      .catch((error) => {
        if (!isAbortError(error)) {
          setErrorMessage(
            normalizeError(error, 'Unable to load authorized projects.').message,
          );
        }
      });
    return () => {
      controller.abort();
    };
  }, []);

  const loadTasksAndSummary = useCallback(
    async (signal?: AbortSignal) => {
      setIsLoading(true);
      setErrorMessage(null);

      const commonFilters = {
        ...(projectIdFilter !== '' ? { projectId: projectIdFilter } : {}),
        ...(statusFilter !== '' ? { status: statusFilter } : {}),
        ...(priorityFilter !== '' ? { priority: priorityFilter } : {}),
        ...(assignedScope === 'me' && user ? { assigneeId: user.id } : {}),
        page,
        limit: DEFAULT_PAGE_LIMIT,
      };

      try {
        const [taskResult, summaryResult] = await Promise.all([
          debouncedSearch.length > 0
            ? tasksApi.searchTasks({ ...commonFilters, query: debouncedSearch }, signal)
            : tasksApi.listTasks(commonFilters, signal),
          tasksApi.getTaskSummary(
            projectIdFilter !== '' ? { projectId: projectIdFilter } : undefined,
            signal,
          ),
        ]);

        setTasks(taskResult.items);
        setMeta(taskResult.meta);
        setSummary(summaryResult);
      } catch (error) {
        if (isAbortError(error)) {
          return;
        }
        setErrorMessage(normalizeError(error, 'Unable to load tasks.').message);
      } finally {
        if (!signal?.aborted) {
          setIsLoading(false);
        }
      }
    },
    [
      assignedScope,
      debouncedSearch,
      page,
      priorityFilter,
      projectIdFilter,
      statusFilter,
      user,
    ],
  );

  useEffect(() => {
    const controller = new AbortController();
    void loadTasksAndSummary(controller.signal);
    return () => {
      controller.abort();
    };
  }, [loadTasksAndSummary]);

  const selectedTask = useMemo(
    () => tasks.find((item) => item.id === selectedTaskId) ?? null,
    [selectedTaskId, tasks],
  );

  useEffect(() => {
    if (!selectedTask) {
      return;
    }

    const projectId = selectedTask.projectId;
    if (membersByProject[projectId]) {
      return;
    }

    const controller = new AbortController();
    setIsLoadingMembers(true);
    void projectsApi
      .listMembers(projectId, controller.signal)
      .then((res) => {
        setMembersByProject((prev) => ({ ...prev, [projectId]: res.items }));
      })
      .catch(() => {
        // Leave existing state unchanged; backend enforces authorization on assignment.
      })
      .finally(() => {
        setIsLoadingMembers(false);
      });

    return () => {
      controller.abort();
    };
  }, [membersByProject, selectedTask]);

  const roleByProject = useMemo(() => {
    const map = new Map<number, Project['currentUserRole']>();
    for (const project of projects) {
      map.set(project.id, project.currentUserRole);
    }
    return map;
  }, [projects]);

  const canEditProject = (projectId: number): boolean => {
    const role = roleByProject.get(projectId);
    return role === 'owner' || role === 'editor';
  };

  const hasEditableProject = projects.some(
    (project) =>
      project.currentUserRole === 'owner' || project.currentUserRole === 'editor',
  );

  const handleProjectFilterChange = (value: string) => {
    const nextProjectId = value === '' ? '' : Number(value);
    setProjectIdFilter(nextProjectId);
    setPage(1);
    if (nextProjectId === '') {
      searchParams.delete('projectId');
    } else {
      searchParams.set('projectId', String(nextProjectId));
    }
    setSearchParams(searchParams, { replace: true });
  };

  const handleStatusChange = async (taskId: number, status: TaskStatus) => {
    setActionError(null);
    setIsMutating(true);
    try {
      const updated = await tasksApi.updateTaskStatus(taskId, { status });
      setTasks((prev) => prev.map((item) => (item.id === updated.id ? updated : item)));
      const refreshedSummary = await tasksApi.getTaskSummary(
        projectIdFilter !== '' ? { projectId: projectIdFilter } : undefined,
      );
      setSummary(refreshedSummary);
    } catch (error) {
      setActionError(normalizeError(error, 'Unable to update task status.').message);
    } finally {
      setIsMutating(false);
    }
  };

  const handleAssigneeChange = async (taskId: number, assigneeId: number | null) => {
    setActionError(null);
    setIsMutating(true);
    try {
      const updated = await tasksApi.assignTask(taskId, { assigneeId });
      setTasks((prev) => prev.map((item) => (item.id === updated.id ? updated : item)));
    } catch (error) {
      setActionError(normalizeError(error, 'Unable to assign task.').message);
    } finally {
      setIsMutating(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!taskToDelete) {
      return;
    }
    setIsDeleting(true);
    setDeleteError(null);
    try {
      await tasksApi.deleteTask(taskToDelete.id);
      if (selectedTaskId === taskToDelete.id) {
        setSelectedTaskId(null);
      }
      setTaskToDelete(null);
      await loadTasksAndSummary();
    } catch (error) {
      setDeleteError(normalizeError(error, 'Unable to delete task.').message);
    } finally {
      setIsDeleting(false);
    }
  };

  return (
    <div className="form-stack">
      <div className="page-header">
        <div>
          <h1 className="page-header-title">Task Board</h1>
          <p className="page-header-description">
            PostgreSQL full-text search, pagination, inline status tracking, and
            relational assignment.
          </p>
        </div>
        <div className="page-header-actions">
          <Button
            disabled={!hasEditableProject}
            onClick={() => setModalState({ isOpen: true, mode: 'create', task: null })}
          >
            New Task
          </Button>
        </div>
      </div>

      <section className="stats-grid" aria-label="Task summary">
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

      <Card>
        <div className="filter-toolbar">
          <TextField
            label="Full-text search"
            type="search"
            value={searchInput}
            onChange={(event) => {
              setSearchInput(event.target.value);
              setPage(1);
            }}
            placeholder="Search task titles & descriptions..."
            hint="Uses PostgreSQL full-text word matching"
          />

          <SelectField
            label="Project"
            value={projectIdFilter === '' ? '' : String(projectIdFilter)}
            onChange={(event) => handleProjectFilterChange(event.target.value)}
          >
            <option value="">All accessible projects</option>
            {projects.map((project) => (
              <option key={project.id} value={project.id}>
                {project.name}
              </option>
            ))}
          </SelectField>

          <SelectField
            label="Status"
            value={statusFilter}
            onChange={(event) => {
              setStatusFilter(event.target.value as TaskStatus | '');
              setPage(1);
            }}
          >
            <option value="">All statuses</option>
            {TASK_STATUS_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </SelectField>

          <SelectField
            label="Priority"
            value={priorityFilter}
            onChange={(event) => {
              setPriorityFilter(event.target.value as TaskPriority | '');
              setPage(1);
            }}
          >
            <option value="">All priorities</option>
            {TASK_PRIORITY_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </SelectField>

          <SelectField
            label="Assignment"
            value={assignedScope}
            onChange={(event) => {
              setAssignedScope(event.target.value as 'all' | 'me');
              setPage(1);
            }}
          >
            <option value="all">All assignees</option>
            <option value="me">Assigned to me</option>
          </SelectField>
        </div>
      </Card>

      {errorMessage ? (
        <AlertBanner
          tone="danger"
          message={errorMessage}
          onRetry={() => {
            void loadTasksAndSummary();
          }}
        />
      ) : null}

      {actionError ? (
        <AlertBanner
          tone="danger"
          message={actionError}
          onDismiss={() => setActionError(null)}
        />
      ) : null}

      <div className="tasks-workspace-grid">
        <Card title={`Tasks (${meta.total})`}>
          {isLoading ? (
            <LoadingState label="Loading tasks..." />
          ) : tasks.length === 0 ? (
            <EmptyState
              title="No matching tasks"
              description={
                debouncedSearch.length > 0
                  ? 'No tasks matched your full-text search terms and active filters.'
                  : 'Create a task in an editable project or adjust your filters.'
              }
            />
          ) : (
            <div className="item-list">
              {tasks.map((task) => {
                const editable = canEditProject(task.projectId);
                const isSelected = task.id === selectedTaskId;
                return (
                  <article
                    key={task.id}
                    className={`list-row ${isSelected ? 'is-selected' : ''}`.trim()}
                  >
                    <div className="form-stack" style={{ gap: '0.4rem', flex: 1 }}>
                      <div className="page-header-actions">
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => setSelectedTaskId(task.id)}
                          aria-pressed={isSelected}
                        >
                          <strong>{task.title}</strong>
                        </Button>
                      </div>
                      <div className="meta-inline">
                        <span>{task.projectName}</span>
                        <span>Assignee: {task.assigneeName ?? 'Unassigned'}</span>
                        <span>Due: {formatDate(task.dueDate)}</span>
                      </div>
                      <div className="meta-inline">
                        <TaskPriorityBadge priority={task.priority} />
                        <TaskStatusBadge status={task.status} />
                      </div>
                    </div>

                    <div className="page-header-actions">
                      <select
                        aria-label={`Change status for ${task.title}`}
                        className="form-control"
                        style={{ width: 'auto' }}
                        value={task.status}
                        disabled={!editable || isMutating}
                        onChange={(event) => {
                          void handleStatusChange(
                            task.id,
                            event.target.value as TaskStatus,
                          );
                        }}
                      >
                        {TASK_STATUS_OPTIONS.map((option) => (
                          <option key={option.value} value={option.value}>
                            {option.label}
                          </option>
                        ))}
                      </select>

                      <Button
                        variant="secondary"
                        size="sm"
                        onClick={() => setSelectedTaskId(task.id)}
                      >
                        Inspect
                      </Button>
                    </div>
                  </article>
                );
              })}

              <PaginationControls
                meta={meta}
                isLoading={isLoading}
                onPageChange={(nextPage) => setPage(nextPage)}
              />
            </div>
          )}
        </Card>

        <TaskDetailPanel
          task={selectedTask}
          canEdit={selectedTask ? canEditProject(selectedTask.projectId) : false}
          members={selectedTask ? (membersByProject[selectedTask.projectId] ?? []) : []}
          isLoadingMembers={isLoadingMembers}
          isMutating={isMutating}
          onStatusChange={(taskId, status) => {
            void handleStatusChange(taskId, status);
          }}
          onAssigneeChange={(taskId, assigneeId) => {
            void handleAssigneeChange(taskId, assigneeId);
          }}
          onEdit={(task) => setModalState({ isOpen: true, mode: 'edit', task })}
          onDelete={(task) => {
            setDeleteError(null);
            setTaskToDelete(task);
          }}
          onClearSelection={() => setSelectedTaskId(null)}
        />
      </div>

      <TaskFormModal
        isOpen={modalState.isOpen}
        mode={modalState.mode}
        task={modalState.task}
        projects={projects}
        defaultProjectId={projectIdFilter === '' ? undefined : projectIdFilter}
        onClose={() => setModalState({ isOpen: false, mode: 'create', task: null })}
        onSaved={(saved) => {
          setSelectedTaskId(saved.id);
          void loadTasksAndSummary();
        }}
      />

      <ConfirmDialog
        isOpen={taskToDelete !== null}
        title="Delete Task"
        description={
          taskToDelete
            ? `Permanently delete task "${taskToDelete.title}"? This action cannot be undone.`
            : ''
        }
        confirmLabel="Delete Task"
        isSubmitting={isDeleting}
        errorMessage={deleteError}
        onCancel={() => {
          setTaskToDelete(null);
          setDeleteError(null);
        }}
        onConfirm={() => {
          void handleConfirmDelete();
        }}
      />
    </div>
  );
}
