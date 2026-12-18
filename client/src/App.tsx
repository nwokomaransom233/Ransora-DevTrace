import { useCallback, useMemo, useState } from 'react';
import type { Project, Task, TaskSummary } from '@ransora/shared';

import { ConfirmDialog } from './components/feedback/ConfirmDialog';
import { ErrorPanel } from './components/feedback/ErrorPanel';
import { LoadingOverlay } from './components/feedback/LoadingOverlay';
import {
  type NotificationItem,
  NotificationStack,
} from './components/feedback/NotificationStack';
import { AppShell } from './components/layout/AppShell';
import {
  Sidebar,
  type SidebarStatusFilter,
} from './components/layout/Sidebar';
import {
  type ApiConnectionBadgeState,
  Topbar,
} from './components/layout/Topbar';
import { ProjectManagerModal } from './components/projects/ProjectManagerModal';
import { TaskDetailPanel } from './components/tasks/TaskDetailPanel';
import {
  TaskFilterBar,
  type TaskFilterState,
} from './components/tasks/TaskFilterBar';
import { TaskFormModal } from './components/tasks/TaskFormModal';
import { TaskList } from './components/tasks/TaskList';
import { TaskSummaryGrid } from './components/tasks/TaskSummaryGrid';

const EMPTY_SUMMARY: TaskSummary = {
  total: 0,
  todo: 0,
  inProgress: 0,
  inReview: 0,
  done: 0,
};

const INITIAL_FILTERS: TaskFilterState = {
  search: '',
  status: '',
  priority: '',
  projectId: null,
};

export interface AppWorkspaceProps {
  readonly initialProjects?: readonly Project[];
  readonly initialTasks?: readonly Task[];
  readonly initialSummary?: TaskSummary;
  readonly initialApiStatus?: ApiConnectionBadgeState;
  readonly initialError?: string | null;
}

/**
 * Declarative React root component for Phase 5.
 * Contains zero hardcoded production task/project arrays and zero imperative
 * DOM manipulation. Phase 6 will wire live Express + PostgreSQL API hooks.
 */
export function App({
  initialProjects = [],
  initialTasks = [],
  initialSummary = EMPTY_SUMMARY,
  initialApiStatus = 'idle',
  initialError = null,
}: AppWorkspaceProps) {
  const [projects] = useState<readonly Project[]>(initialProjects);
  const [tasks] = useState<readonly Task[]>(initialTasks);
  const [summary] = useState<TaskSummary>(initialSummary);
  const [apiStatus] = useState<ApiConnectionBadgeState>(initialApiStatus);
  const [loadError, setLoadError] = useState<string | null>(initialError);

  const [isLoading] = useState(false);
  const [isSidebarOpen, setIsSidebarOpen] = useState(false);
  const [filters, setFilters] = useState<TaskFilterState>(INITIAL_FILTERS);
  const [selectedTaskId, setSelectedTaskId] = useState<number | null>(null);

  const [isProjectModalOpen, setIsProjectModalOpen] = useState(false);
  const [taskModalState, setTaskModalState] = useState<{
    isOpen: boolean;
    mode: 'create' | 'edit';
    task: Task | null;
  }>({ isOpen: false, mode: 'create', task: null });

  const [deleteTargetTask, setDeleteTargetTask] = useState<Task | null>(null);
  const [notifications, setNotifications] = useState<readonly NotificationItem[]>([]);

  const pushInfoNotification = useCallback((message: string) => {
    setNotifications((prev) => [
      ...prev.slice(-3),
      {
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        tone: 'info',
        message,
      },
    ]);
  }, []);

  const visibleTasks = useMemo(() => {
    const query = filters.search.trim().toLowerCase();
    return tasks.filter((task) => {
      if (filters.status && task.status !== filters.status) {
        return false;
      }
      if (filters.priority && task.priority !== filters.priority) {
        return false;
      }
      if (filters.projectId !== null && task.projectId !== filters.projectId) {
        return false;
      }
      if (query) {
        const haystack =
          `${task.title} ${task.description} ${task.projectName} ${task.assignee}`.toLowerCase();
        if (!haystack.includes(query)) {
          return false;
        }
      }
      return true;
    });
  }, [tasks, filters]);

  const selectedTask = useMemo(
    () => tasks.find((task) => task.id === selectedTaskId) ?? null,
    [tasks, selectedTaskId],
  );

  const hasActiveFilters =
    filters.search.trim().length > 0 ||
    filters.status !== '' ||
    filters.priority !== '' ||
    filters.projectId !== null;

  const sidebarStatus: SidebarStatusFilter = filters.status || 'all';

  return (
    <>
      <LoadingOverlay isLoading={isLoading} />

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
            onManageProjects={() => setIsProjectModalOpen(true)}
            onCloseDrawer={() => setIsSidebarOpen(false)}
          />
        }
        topbar={
          <Topbar
            apiStatus={apiStatus}
            isSidebarOpen={isSidebarOpen}
            isRefreshing={isLoading}
            onToggleSidebar={() => setIsSidebarOpen((prev) => !prev)}
            onRefresh={() => {
              setLoadError(null);
              pushInfoNotification(
                'API sync will connect to Express + PostgreSQL in Phase 6.',
              );
            }}
            onOpenProjects={() => setIsProjectModalOpen(true)}
            onCreateTask={() =>
              setTaskModalState({ isOpen: true, mode: 'create', task: null })
            }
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

        {loadError ? (
          <ErrorPanel
            message={loadError}
            onRetry={() => setLoadError(null)}
          />
        ) : (
          <div className={`content-layout ${selectedTask ? 'has-detail' : ''}`.trim()}>
            <TaskList
              tasks={visibleTasks}
              selectedTaskId={selectedTaskId}
              hasActiveFilters={hasActiveFilters}
              onSelectTask={(task) => setSelectedTaskId(task.id)}
              onEditTask={(task) =>
                setTaskModalState({ isOpen: true, mode: 'edit', task })
              }
              onDeleteTask={(task) => setDeleteTargetTask(task)}
              onQuickStatusChange={(_task, _nextStatus) => {
                pushInfoNotification(
                  'Inline status PATCH will connect to Express + PostgreSQL in Phase 6.',
                );
              }}
              onResetFilters={() => setFilters(INITIAL_FILTERS)}
              onCreateTask={() =>
                setTaskModalState({ isOpen: true, mode: 'create', task: null })
              }
            />

            {selectedTask ? (
              <TaskDetailPanel
                task={selectedTask}
                onClose={() => setSelectedTaskId(null)}
                onEdit={(task) =>
                  setTaskModalState({ isOpen: true, mode: 'edit', task })
                }
                onDelete={(task) => setDeleteTargetTask(task)}
                onQuickStatusChange={(_task, _nextStatus) => {
                  pushInfoNotification(
                    'Inline status PATCH will connect to Express + PostgreSQL in Phase 6.',
                  );
                }}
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
        onSubmit={() => {
          setTaskModalState({ isOpen: false, mode: 'create', task: null });
          pushInfoNotification(
            'Task persistence via POST/PUT /api/tasks will connect in Phase 6.',
          );
        }}
        onClose={() =>
          setTaskModalState({ isOpen: false, mode: 'create', task: null })
        }
      />

      <ProjectManagerModal
        isOpen={isProjectModalOpen}
        projects={projects}
        onSaveProject={() => {
          pushInfoNotification(
            'Project persistence via /api/projects will connect in Phase 6.',
          );
        }}
        onDeleteProject={() => {
          pushInfoNotification(
            'Project deletion via DELETE /api/projects/:id will connect in Phase 6.',
          );
        }}
        onFilterByProject={(projectId) =>
          setFilters((prev) => ({ ...prev, projectId }))
        }
        onClose={() => setIsProjectModalOpen(false)}
      />

      <ConfirmDialog
        isOpen={deleteTargetTask !== null}
        title="Delete Task"
        message={
          deleteTargetTask
            ? `Are you sure you want to permanently delete "${deleteTargetTask.title}"?`
            : ''
        }
        onConfirm={() => {
          setDeleteTargetTask(null);
          pushInfoNotification(
            'Task deletion via DELETE /api/tasks/:id will connect in Phase 6.',
          );
        }}
        onCancel={() => setDeleteTargetTask(null)}
      />

      <NotificationStack
        notifications={notifications}
        onDismiss={(id) =>
          setNotifications((prev) => prev.filter((item) => item.id !== id))
        }
      />
    </>
  );
}
export default App;
