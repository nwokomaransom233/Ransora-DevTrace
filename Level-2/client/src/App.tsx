import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  TASK_STATUS_LABELS,
  type Project,
  type SanitizedProjectPayload,
  type SanitizedTaskPayload,
  type Task,
  type TaskFilterParams,
  type TaskStatus,
} from '@ransora/shared';

import {
  ConfirmDialog,
  type DeleteTarget,
  getDeleteDialogCopy,
} from './components/feedback/ConfirmDialog';
import { ErrorPanel } from './components/feedback/ErrorPanel';
import { LoadingOverlay } from './components/feedback/LoadingOverlay';
import { NotificationStack } from './components/feedback/NotificationStack';
import { AppShell } from './components/layout/AppShell';
import {
  Sidebar,
  type SidebarStatusFilter,
} from './components/layout/Sidebar';
import { Topbar } from './components/layout/Topbar';
import { ProjectManagerModal } from './components/projects/ProjectManagerModal';
import { TaskDetailPanel } from './components/tasks/TaskDetailPanel';
import {
  TaskFilterBar,
  type TaskFilterState,
} from './components/tasks/TaskFilterBar';
import { TaskFormModal } from './components/tasks/TaskFormModal';
import { TaskList } from './components/tasks/TaskList';
import { TaskSummaryGrid } from './components/tasks/TaskSummaryGrid';
import { normalizeHookError } from './hooks/hookErrors';
import { useHealth } from './hooks/useHealth';
import { useLoadingCounter } from './hooks/useLoadingCounter';
import { useNotifications } from './hooks/useNotifications';
import { useProjects } from './hooks/useProjects';
import { useTasks } from './hooks/useTasks';

const INITIAL_FILTERS: TaskFilterState = {
  search: '',
  status: '',
  priority: '',
  projectId: null,
};

interface TaskModalState {
  readonly isOpen: boolean;
  readonly mode: 'create' | 'edit';
  readonly task: Task | null;
}

/**
 * Live React workspace coordinating health, relational projects, server-side
 * filtered tasks (with debounced search inside useTasks), global SQL summary,
 * reference-counted full-screen sync overlay, notifications, and modals.
 */
export function App() {
  const { isLoading: isManualSyncing, runWithLoading } = useLoadingCounter();
  const {
    notifications,
    notifyInfo,
    notifySuccess,
    notifyError,
    dismissNotification,
  } = useNotifications();

  const [isSidebarOpen, setIsSidebarOpen] = useState(false);
  const [filters, setFilters] = useState<TaskFilterState>(INITIAL_FILTERS);
  const [isProjectModalOpen, setIsProjectModalOpen] = useState(false);
  const [taskModalState, setTaskModalState] = useState<TaskModalState>({
    isOpen: false,
    mode: 'create',
    task: null,
  });
  const [deleteTarget, setDeleteTarget] = useState<DeleteTarget | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [hasCompletedInitialLoad, setHasCompletedInitialLoad] = useState(false);

  const sawInitialBusyRef = useRef(false);
  const mountedRef = useRef(true);
  const lastLoadErrorSignatureRef = useRef<string | null>(null);
  const lastDetailErrorRef = useRef<string | null>(null);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const taskApiFilters = useMemo<TaskFilterParams>(
    () => ({
      ...(filters.status !== '' ? { status: filters.status } : {}),
      ...(filters.priority !== '' ? { priority: filters.priority } : {}),
      ...(filters.projectId !== null ? { projectId: filters.projectId } : {}),
      ...(filters.search !== '' ? { search: filters.search } : {}),
    }),
    [filters.status, filters.priority, filters.projectId, filters.search],
  );

  const {
    apiStatus,
    isChecking: isCheckingHealth,
    error: healthError,
    refresh: refreshHealth,
  } = useHealth();

  const {
    projects,
    isLoading: isLoadingProjects,
    isMutating: isProjectMutating,
    deletingProjectId,
    error: projectsError,
    mutationError: projectMutationError,
    clearMutationError: clearProjectMutationError,
    refresh: refreshProjects,
    createProject,
    replaceProject,
    deleteProject,
  } = useProjects();

  const {
    tasks,
    summary,
    selectedTask,
    isLoadingTasks,
    isLoadingSummary,
    isMutating: isTaskMutating,
    updatingTaskIds,
    error: tasksError,
    summaryError,
    detailError,
    mutationError: taskMutationError,
    clearMutationError: clearTaskMutationError,
    refreshTasks,
    refreshSummary,
    selectTaskById,
    clearSelectedTask,
    createTask,
    replaceTask,
    updateTaskStatus,
    deleteTask,
  } = useTasks({ filters: taskApiFilters });

  const isAnyInitialRequestActive =
    isCheckingHealth || isLoadingProjects || isLoadingTasks || isLoadingSummary;

  const hasInitialOutcome =
    apiStatus !== 'idle' ||
    projects.length > 0 ||
    tasks.length > 0 ||
    summary.total > 0 ||
    healthError !== null ||
    projectsError !== null ||
    tasksError !== null ||
    summaryError !== null;

  useEffect(() => {
    if (hasCompletedInitialLoad) {
      return;
    }

    if (isAnyInitialRequestActive) {
      sawInitialBusyRef.current = true;
      return;
    }

    if (sawInitialBusyRef.current || hasInitialOutcome) {
      setHasCompletedInitialLoad(true);
    }
  }, [hasCompletedInitialLoad, hasInitialOutcome, isAnyInitialRequestActive]);

  const isOverlayLoading = !hasCompletedInitialLoad || isManualSyncing;

  const primaryLoadError =
    tasksError ?? projectsError ?? summaryError ?? healthError;

  useEffect(() => {
    if (!hasCompletedInitialLoad) {
      return;
    }

    if (!primaryLoadError) {
      lastLoadErrorSignatureRef.current = null;
      return;
    }

    const signature = `${primaryLoadError.code}:${primaryLoadError.message}`;
    if (lastLoadErrorSignatureRef.current !== signature) {
      lastLoadErrorSignatureRef.current = signature;
      notifyError(primaryLoadError.message);
    }
  }, [hasCompletedInitialLoad, notifyError, primaryLoadError]);

  useEffect(() => {
    if (!detailError) {
      lastDetailErrorRef.current = null;
      return;
    }

    const signature = `${detailError.code}:${detailError.message}`;
    if (lastDetailErrorRef.current !== signature) {
      lastDetailErrorRef.current = signature;
      notifyError(detailError.message);
    }
  }, [detailError, notifyError]);

  const handleRefreshAll = useCallback(async (): Promise<void> => {
    lastLoadErrorSignatureRef.current = null;
    await runWithLoading(async () => {
      const selectedId = selectedTask?.id ?? null;
      const operations: Promise<unknown>[] = [
        refreshHealth(),
        refreshProjects(),
        refreshTasks(),
        refreshSummary(),
      ];
      if (selectedId !== null) {
        operations.push(selectTaskById(selectedId));
      }

      const results = await Promise.all(operations);
      if (!mountedRef.current) {
        return;
      }

      const allSucceeded = results.every((result) => result !== null);
      if (allSucceeded) {
        notifySuccess('Workspace synced with PostgreSQL.');
      }
    });
  }, [
    notifySuccess,
    refreshHealth,
    refreshProjects,
    refreshSummary,
    refreshTasks,
    runWithLoading,
    selectTaskById,
    selectedTask,
  ]);

  const handleOpenCreateTask = useCallback(() => {
    clearTaskMutationError();
    setTaskModalState({ isOpen: true, mode: 'create', task: null });
  }, [clearTaskMutationError]);

  const handleOpenEditTask = useCallback(
    (task: Task) => {
      clearTaskMutationError();
      setTaskModalState({ isOpen: true, mode: 'edit', task });
    },
    [clearTaskMutationError],
  );

  const handleCloseTaskModal = useCallback(() => {
    clearTaskMutationError();
    setTaskModalState({ isOpen: false, mode: 'create', task: null });
  }, [clearTaskMutationError]);

  const handleOpenProjectModal = useCallback(() => {
    clearProjectMutationError();
    setIsProjectModalOpen(true);
  }, [clearProjectMutationError]);

  const handleCloseProjectModal = useCallback(() => {
    clearProjectMutationError();
    setIsProjectModalOpen(false);
  }, [clearProjectMutationError]);

  const handleSelectTask = useCallback(
    (task: Task) => {
      void selectTaskById(task.id);
    },
    [selectTaskById],
  );

  const handleTaskSubmit = useCallback(
    async (payload: SanitizedTaskPayload): Promise<void> => {
      try {
        if (taskModalState.mode === 'edit' && taskModalState.task) {
          const updated = await replaceTask(taskModalState.task.id, payload);
          setTaskModalState({ isOpen: false, mode: 'create', task: null });
          clearTaskMutationError();
          void refreshProjects();
          notifySuccess(`Updated task "${updated.title}".`);
        } else {
          const created = await createTask(payload);
          setTaskModalState({ isOpen: false, mode: 'create', task: null });
          clearTaskMutationError();
          void refreshProjects();
          notifySuccess(`Created task "${created.title}".`);
        }
      } catch (err) {
        const safe = normalizeHookError(err, 'Unable to save task.');
        notifyError(safe.message);
        if (safe.code === 'TASK_NOT_FOUND' || safe.code === 'PROJECT_NOT_FOUND') {
          void refreshProjects();
          void refreshTasks();
          void refreshSummary();
        }
      }
    },
    [
      clearTaskMutationError,
      createTask,
      notifyError,
      notifySuccess,
      refreshProjects,
      refreshSummary,
      refreshTasks,
      replaceTask,
      taskModalState,
    ],
  );

  const handleQuickStatusChange = useCallback(
    async (task: Task, nextStatus: TaskStatus): Promise<void> => {
      try {
        const updated = await updateTaskStatus(task.id, nextStatus);
        void refreshProjects();
        notifySuccess(
          `Moved "${updated.title}" to ${TASK_STATUS_LABELS[updated.status]}.`,
        );
      } catch (err) {
        const safe = normalizeHookError(err, 'Unable to update task status.');
        notifyError(safe.message);
        if (safe.code === 'TASK_NOT_FOUND') {
          void refreshTasks();
          void refreshSummary();
          void refreshProjects();
        }
      }
    },
    [
      notifyError,
      notifySuccess,
      refreshProjects,
      refreshSummary,
      refreshTasks,
      updateTaskStatus,
    ],
  );

  const handleSaveProject = useCallback(
    async (
      payload: SanitizedProjectPayload,
      editingProjectId: number | null,
    ): Promise<boolean> => {
      try {
        if (editingProjectId !== null) {
          const updated = await replaceProject(editingProjectId, payload);
          clearProjectMutationError();
          void refreshTasks();
          notifySuccess(`Updated project "${updated.name}".`);
        } else {
          const created = await createProject(payload);
          clearProjectMutationError();
          notifySuccess(`Created project "${created.name}".`);
        }
        return true;
      } catch (err) {
        const safe = normalizeHookError(err, 'Unable to save project.');
        notifyError(safe.message);
        if (safe.code === 'PROJECT_NOT_FOUND') {
          void refreshProjects();
        }
        return false;
      }
    },
    [
      clearProjectMutationError,
      createProject,
      notifyError,
      notifySuccess,
      refreshProjects,
      refreshTasks,
      replaceProject,
    ],
  );

  const handleRequestDeleteTask = useCallback(
    (task: Task) => {
      clearTaskMutationError();
      setDeleteError(null);
      setDeleteTarget({ kind: 'task', task });
    },
    [clearTaskMutationError],
  );

  const handleRequestDeleteProject = useCallback(
    (project: Project) => {
      clearProjectMutationError();
      setDeleteError(null);
      setDeleteTarget({ kind: 'project', project });
    },
    [clearProjectMutationError],
  );

  const handleCancelDelete = useCallback(() => {
    setDeleteError(null);
    setDeleteTarget(null);
  }, []);

  const handleConfirmDelete = useCallback(async (): Promise<void> => {
    if (!deleteTarget) {
      return;
    }

    if (deleteTarget.kind === 'task') {
      const targetTask = deleteTarget.task;
      try {
        await deleteTask(targetTask.id);
        setDeleteError(null);
        setDeleteTarget(null);
        void refreshProjects();
        notifySuccess(`Deleted task "${targetTask.title}".`);
      } catch (err) {
        const safe = normalizeHookError(err, 'Unable to delete task.');
        setDeleteError(safe.message);
        notifyError(safe.message);
        if (safe.code === 'TASK_NOT_FOUND') {
          void refreshTasks();
          void refreshSummary();
          void refreshProjects();
        }
      }
      return;
    }

    const targetProject = deleteTarget.project;
    try {
      await deleteProject(targetProject.id);
      setDeleteError(null);
      setDeleteTarget(null);
      setFilters((prev) =>
        prev.projectId === targetProject.id ? { ...prev, projectId: null } : prev,
      );
      notifySuccess(`Deleted project "${targetProject.name}".`);
    } catch (err) {
      const safe = normalizeHookError(err, 'Unable to delete project.');
      setDeleteError(safe.message);
      notifyError(safe.message);
      if (safe.code === 'PROJECT_HAS_TASKS' || safe.code === 'PROJECT_NOT_FOUND') {
        void refreshProjects();
      }
    }
  }, [
    deleteProject,
    deleteTarget,
    deleteTask,
    notifyError,
    notifySuccess,
    refreshProjects,
    refreshSummary,
    refreshTasks,
  ]);

  const handleFilterByProject = useCallback(
    (projectId: number) => {
      const target = projects.find((project) => project.id === projectId);
      setFilters((prev) => ({ ...prev, projectId }));
      if (target) {
        notifyInfo(`Filtered tasks by "${target.name}".`);
      }
    },
    [notifyInfo, projects],
  );

  const hasActiveFilters =
    filters.search.trim().length > 0 ||
    filters.status !== '' ||
    filters.priority !== '' ||
    filters.projectId !== null;

  const sidebarStatus: SidebarStatusFilter = filters.status || 'all';
  const deleteCopy = getDeleteDialogCopy(deleteTarget);

  const isConfirmDeleting =
    deleteTarget?.kind === 'task'
      ? updatingTaskIds.has(deleteTarget.task.id)
      : deleteTarget?.kind === 'project'
        ? deletingProjectId === deleteTarget.project.id
        : false;

  const partialError = !tasksError
    ? (projectsError ?? summaryError ?? healthError)
    : null;

  const partialErrorTitle = projectsError
    ? 'Unable to load projects'
    : summaryError
      ? 'Unable to load dashboard summary'
      : 'API connectivity warning';

  return (
    <>
      <LoadingOverlay isLoading={isOverlayLoading} />

      <AppShell
        sidebar={
          <Sidebar
            isOpen={isSidebarOpen}
            activeStatus={sidebarStatus}
            activeProjectId={filters.projectId}
            summary={summary}
            projects={projects}
            onSelectStatus={(status) =>
              setFilters((prev) => ({
                ...prev,
                status: status === 'all' ? '' : status,
              }))
            }
            onSelectProject={(projectId) =>
              setFilters((prev) => ({ ...prev, projectId }))
            }
            onManageProjects={handleOpenProjectModal}
            onCloseDrawer={() => setIsSidebarOpen(false)}
          />
        }
        topbar={
          <Topbar
            apiStatus={apiStatus}
            isSidebarOpen={isSidebarOpen}
            isRefreshing={isOverlayLoading}
            onToggleSidebar={() => setIsSidebarOpen((prev) => !prev)}
            onRefresh={() => void handleRefreshAll()}
            onOpenProjects={handleOpenProjectModal}
            onCreateTask={handleOpenCreateTask}
          />
        }
      >
        <TaskSummaryGrid summary={summary} />

        <TaskFilterBar
          filters={filters}
          projects={projects}
          onChange={setFilters}
          onReset={() => setFilters(INITIAL_FILTERS)}
        />

        {partialError ? (
          <ErrorPanel
            title={partialErrorTitle}
            message={partialError.message}
            details={partialError.details}
            onRetry={() => void handleRefreshAll()}
          />
        ) : null}

        {tasksError ? (
          <ErrorPanel
            title="Unable to load tasks"
            message={tasksError.message}
            details={tasksError.details}
            onRetry={() => void handleRefreshAll()}
          />
        ) : (
          <div className={`content-layout ${selectedTask ? 'has-detail' : ''}`.trim()}>
            <TaskList
              tasks={tasks}
              selectedTaskId={selectedTask?.id ?? null}
              updatingTaskIds={updatingTaskIds}
              hasActiveFilters={hasActiveFilters}
              onSelectTask={handleSelectTask}
              onEditTask={handleOpenEditTask}
              onDeleteTask={handleRequestDeleteTask}
              onQuickStatusChange={(task, nextStatus) =>
                void handleQuickStatusChange(task, nextStatus)
              }
              onResetFilters={() => setFilters(INITIAL_FILTERS)}
              onCreateTask={handleOpenCreateTask}
            />

            {selectedTask ? (
              <TaskDetailPanel
                task={selectedTask}
                isUpdating={updatingTaskIds.has(selectedTask.id)}
                onClose={clearSelectedTask}
                onEdit={handleOpenEditTask}
                onDelete={handleRequestDeleteTask}
                onQuickStatusChange={(task, nextStatus) =>
                  void handleQuickStatusChange(task, nextStatus)
                }
              />
            ) : null}
          </div>
        )}
      </AppShell>

      <TaskFormModal
        isOpen={taskModalState.isOpen}
        mode={taskModalState.mode}
        initialTask={taskModalState.task}
        projects={projects}
        isSubmitting={isTaskMutating}
        serverError={taskMutationError}
        onSubmit={handleTaskSubmit}
        onClose={handleCloseTaskModal}
      />

      <ProjectManagerModal
        isOpen={isProjectModalOpen}
        projects={projects}
        isSubmitting={isProjectMutating}
        deletingProjectId={deletingProjectId}
        isBusyOverlayOpen={deleteTarget !== null}
        serverError={projectMutationError}
        onClearServerError={clearProjectMutationError}
        onSaveProject={handleSaveProject}
        onDeleteProject={handleRequestDeleteProject}
        onFilterByProject={handleFilterByProject}
        onClose={handleCloseProjectModal}
      />

      <ConfirmDialog
        isOpen={deleteTarget !== null}
        title={deleteCopy.title}
        message={deleteCopy.message}
        confirmLabel={deleteCopy.confirmLabel}
        isConfirming={isConfirmDeleting}
        errorMessage={deleteError}
        onConfirm={() => void handleConfirmDelete()}
        onCancel={handleCancelDelete}
      />

      <NotificationStack
        notifications={notifications}
        onDismiss={dismissNotification}
      />
    </>
  );
}

export default App;
