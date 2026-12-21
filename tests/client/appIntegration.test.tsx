import type {
  HealthStatusPayload,
  Project,
  Task,
  TaskSummary,
} from '@ransora/shared';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { ApiError } from '../../client/src/api/apiClient';
import * as healthApi from '../../client/src/api/healthApi';
import * as projectsApi from '../../client/src/api/projectsApi';
import * as tasksApi from '../../client/src/api/tasksApi';
import { App } from '../../client/src/App';

vi.mock('../../client/src/api/healthApi');
vi.mock('../../client/src/api/projectsApi');
vi.mock('../../client/src/api/tasksApi');

interface Deferred<T> {
  promise: Promise<T>;
  resolve: (value: T) => void;
  reject: (reason?: unknown) => void;
}

function createDeferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

const HEALTH_OK: HealthStatusPayload = {
  status: 'ok',
  service: 'Ransora DevTrace API',
  environment: 'test',
  database: 'connected',
  uptimeSeconds: 10,
  timestamp: '2026-12-19T16:00:00.000Z',
};

const PROJECT_ALPHA: Project = {
  id: 1,
  name: 'Alpha Board',
  description: 'Core project',
  status: 'active',
  taskCount: 2,
  completedTaskCount: 1,
  createdAt: '2026-12-15T10:00:00.000Z',
  updatedAt: '2026-12-15T10:00:00.000Z',
};

const PROJECT_EMPTY: Project = {
  id: 2,
  name: 'Temp Empty',
  description: 'Can be deleted',
  status: 'active',
  taskCount: 0,
  completedTaskCount: 0,
  createdAt: '2026-12-16T10:00:00.000Z',
  updatedAt: '2026-12-16T10:00:00.000Z',
};

const TASK_PROGRESS: Task = {
  id: 10,
  projectId: 1,
  projectName: 'Alpha Board',
  title: 'Wire React hooks',
  description: 'Connect App.tsx to Express 5 API',
  status: 'in-progress',
  priority: 'high',
  assignee: 'Nwokoma Ransom Chidubem',
  dueDate: '2026-12-22',
  createdAt: '2026-12-15T10:00:00.000Z',
  updatedAt: '2026-12-15T10:00:00.000Z',
};

const TASK_DONE: Task = {
  id: 11,
  projectId: 1,
  projectName: 'Alpha Board',
  title: 'Verify migrations',
  description: 'PostgreSQL 17 checks',
  status: 'done',
  priority: 'medium',
  assignee: 'Nwokoma Ransom Chidubem',
  dueDate: '2026-12-20',
  createdAt: '2026-12-15T10:00:00.000Z',
  updatedAt: '2026-12-15T10:00:00.000Z',
};

const SUMMARY_BASE: TaskSummary = {
  total: 2,
  todo: 0,
  inProgress: 1,
  inReview: 0,
  done: 1,
};

function setupDefaultMocks() {
  vi.mocked(healthApi.checkHealth).mockResolvedValue(HEALTH_OK);
  vi.mocked(projectsApi.listProjects).mockResolvedValue([PROJECT_ALPHA, PROJECT_EMPTY]);
  vi.mocked(tasksApi.listTasks).mockResolvedValue([TASK_PROGRESS, TASK_DONE]);
  vi.mocked(tasksApi.getTaskSummary).mockResolvedValue(SUMMARY_BASE);
}

beforeEach(() => {
  vi.resetAllMocks();
});

describe('App integration — live hooks, modals, errors & state consistency', () => {
  it('keeps initial loading overlay visible until all four startup requests settle and avoids premature disconnected state', async () => {
    const healthDeferred = createDeferred<HealthStatusPayload>();
    const projectsDeferred = createDeferred<Project[]>();
    const tasksDeferred = createDeferred<Task[]>();
    const summaryDeferred = createDeferred<TaskSummary>();

    vi.mocked(healthApi.checkHealth).mockReturnValueOnce(healthDeferred.promise);
    vi.mocked(projectsApi.listProjects).mockReturnValueOnce(projectsDeferred.promise);
    vi.mocked(tasksApi.listTasks).mockReturnValueOnce(tasksDeferred.promise);
    vi.mocked(tasksApi.getTaskSummary).mockReturnValueOnce(summaryDeferred.promise);

    render(<App />);

    expect(document.getElementById('loading-overlay')).toBeInTheDocument();
    expect(screen.getByText('Awaiting Sync')).toBeInTheDocument();
    expect(screen.queryByText('Disconnected')).not.toBeInTheDocument();

    // Resolving health + projects + summary while tasks remain pending keeps overlay up
    healthDeferred.resolve(HEALTH_OK);
    projectsDeferred.resolve([PROJECT_ALPHA]);
    summaryDeferred.resolve(SUMMARY_BASE);

    await waitFor(() => {
      expect(screen.getByText('API Connected')).toBeInTheDocument();
    });
    expect(document.getElementById('loading-overlay')).toBeInTheDocument();

    // Once the final request resolves, overlay clears and tasks render
    tasksDeferred.resolve([TASK_PROGRESS, TASK_DONE]);
    await waitFor(() => {
      expect(document.getElementById('loading-overlay')).toBeNull();
    });
    expect(screen.getByText('Wire React hooks')).toBeInTheDocument();
    expect(screen.getByText('Verify migrations')).toBeInTheDocument();
  });

  it('preserves successfully loaded tasks on partial failure and recovers via Retry', async () => {
    const user = userEvent.setup();
    vi.mocked(healthApi.checkHealth).mockResolvedValue(HEALTH_OK);
    vi.mocked(projectsApi.listProjects)
      .mockRejectedValueOnce(new ApiError('Database unavailable', 503, 'DATABASE_UNAVAILABLE'))
      .mockResolvedValueOnce([PROJECT_ALPHA]);
    vi.mocked(tasksApi.listTasks).mockResolvedValue([TASK_PROGRESS]);
    vi.mocked(tasksApi.getTaskSummary).mockResolvedValue(SUMMARY_BASE);

    render(<App />);

    await waitFor(() => {
      expect(screen.getByText('Unable to load projects')).toBeInTheDocument();
    });
    // Successfully fetched task list remains visible
    expect(screen.getByText('Wire React hooks')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Retry' }));
    await waitFor(() => {
      expect(screen.queryByText('Unable to load projects')).not.toBeInTheDocument();
    });
    expect(screen.getByText('Workspace synced with PostgreSQL.')).toBeInTheDocument();
  });

  it('sends server-side task filters and keeps global summary unscoped', async () => {
    const user = userEvent.setup();
    setupDefaultMocks();

    render(<App />);
    await waitFor(() => {
      expect(screen.getByText('Wire React hooks')).toBeInTheDocument();
    });

    const filterRegion = screen.getByRole('region', {
      name: 'Filter and search tasks',
    });
    vi.mocked(tasksApi.listTasks).mockResolvedValueOnce([TASK_DONE]);
    await user.selectOptions(within(filterRegion).getByLabelText('Project'), '1');
    await user.selectOptions(within(filterRegion).getByLabelText('Status'), 'done');

    await waitFor(() => {
      expect(tasksApi.listTasks).toHaveBeenCalledWith(
        { projectId: 1, status: 'done' },
        expect.objectContaining({ signal: expect.any(AbortSignal) }),
      );
    });
    // Summary endpoint stays global ({}) without projectId
    expect(tasksApi.getTaskSummary).toHaveBeenLastCalledWith(
      {},
      expect.objectContaining({ signal: expect.any(AbortSignal) }),
    );
  });

  it('supports task details, create, edit, inline PATCH status to Completed, failed PATCH rollback-free alert, and delete confirmation', async () => {
    const user = userEvent.setup();
    setupDefaultMocks();
    vi.mocked(tasksApi.getTaskById).mockResolvedValue(TASK_PROGRESS);

    render(<App />);
    await waitFor(() => {
      expect(screen.getByText('Wire React hooks')).toBeInTheDocument();
    });

    // Open Details via GET /api/tasks/:id
    const progressCard = screen.getByRole('article', { name: 'Task: Wire React hooks' });
    await user.click(within(progressCard).getByRole('button', { name: 'Details' }));
    await waitFor(() => {
      expect(tasksApi.getTaskById).toHaveBeenCalledWith(
        10,
        expect.objectContaining({ signal: expect.any(AbortSignal) }),
      );
      expect(screen.getByRole('complementary', { name: 'Selected task details' })).toBeInTheDocument();
    });

    // Failed inline PATCH keeps confirmed 'in-progress' status and emits persistent error banner
    vi.mocked(tasksApi.updateTask).mockRejectedValueOnce(
      new ApiError('Database unavailable', 503, 'DATABASE_UNAVAILABLE'),
    );
    await user.selectOptions(
      screen.getByLabelText('Status for Wire React hooks'),
      'done',
    );
    await waitFor(() => {
      expect(screen.getAllByRole('alert').some((el) => el.textContent?.includes('Database unavailable'))).toBe(true);
    });
    expect(screen.getByLabelText('Status for Wire React hooks')).toHaveValue('in-progress');

    // Successful inline PATCH moves task to 'done' and shows "Completed"
    const updatedTask: Task = { ...TASK_PROGRESS, status: 'done' };
    const updatedSummary: TaskSummary = {
      total: 2,
      todo: 0,
      inProgress: 0,
      inReview: 0,
      done: 2,
    };
    vi.mocked(tasksApi.updateTask).mockResolvedValueOnce(updatedTask);
    vi.mocked(tasksApi.listTasks).mockResolvedValueOnce([updatedTask, TASK_DONE]);
    vi.mocked(tasksApi.getTaskSummary).mockResolvedValueOnce(updatedSummary);

    await user.selectOptions(
      screen.getByLabelText('Status for Wire React hooks'),
      'done',
    );
    await waitFor(() => {
      expect(screen.getByText('Moved "Wire React hooks" to Completed.')).toBeInTheDocument();
    });

    // Create task flow
    const createdTask: Task = {
      ...TASK_PROGRESS,
      id: 12,
      title: 'Added via modal',
      status: 'todo',
    };
    vi.mocked(tasksApi.createTask).mockResolvedValueOnce(createdTask);
    vi.mocked(tasksApi.listTasks).mockResolvedValueOnce([createdTask, updatedTask, TASK_DONE]);
    vi.mocked(tasksApi.getTaskSummary).mockResolvedValueOnce({
      total: 3,
      todo: 1,
      inProgress: 0,
      inReview: 0,
      done: 2,
    });

    await user.click(screen.getByRole('button', { name: '+ New Task' }));
    await user.type(screen.getByLabelText(/Task Title/i), 'Added via modal');
    await user.click(screen.getByRole('button', { name: 'Create Task' }));

    await waitFor(() => {
      expect(screen.getByText('Created task "Added via modal".')).toBeInTheDocument();
    });

    // Delete task via ConfirmDialog
    vi.mocked(tasksApi.deleteTask).mockResolvedValueOnce({ id: 12, deleted: true });
    vi.mocked(tasksApi.listTasks).mockResolvedValueOnce([updatedTask, TASK_DONE]);
    vi.mocked(tasksApi.getTaskSummary).mockResolvedValueOnce(updatedSummary);

    const newCard = screen.getByRole('article', { name: 'Task: Added via modal' });
    await user.click(within(newCard).getByRole('button', { name: 'Delete' }));
    const confirmDialog = screen.getByRole('dialog', { name: 'Delete Task' });
    await user.click(within(confirmDialog).getByRole('button', { name: 'Delete Task' }));

    await waitFor(() => {
      expect(tasksApi.deleteTask).toHaveBeenCalledWith(12);
      expect(screen.getByText('Deleted task "Added via modal".')).toBeInTheDocument();
    });
  });

  it('handles PROJECT_NAME_CONFLICT, PROJECT_HAS_TASKS on delete, and resets active project filter on confirmed project delete', async () => {
    const user = userEvent.setup();
    setupDefaultMocks();

    render(<App />);
    await waitFor(() => {
      expect(screen.getByText('Wire React hooks')).toBeInTheDocument();
    });

    // Select Temp Empty project filter first so we verify filter resets when deleted
    await user.selectOptions(screen.getByLabelText('Project'), '2');
    await waitFor(() => {
      expect(screen.getByLabelText('Project')).toHaveValue('2');
    });

    // Open Manage Projects modal
    await user.click(screen.getByRole('button', { name: 'Projects' }));
    const modal = screen.getByRole('dialog', { name: 'Manage Projects' });

    // Duplicate project name returns 409 PROJECT_NAME_CONFLICT -> draft preserved
    vi.mocked(projectsApi.createProject).mockRejectedValueOnce(
      new ApiError('A project named "Alpha Board" already exists.', 409, 'PROJECT_NAME_CONFLICT'),
    );
    const nameInput = within(modal).getByLabelText(/Project Name/i);
    await user.type(nameInput, 'Alpha Board');
    await user.click(within(modal).getByRole('button', { name: 'Create Project' }));

    await waitFor(() => {
      expect(within(modal).getByRole('alert')).toHaveTextContent(
        'A project named "Alpha Board" already exists.',
      );
    });
    expect(nameInput).toHaveValue('Alpha Board');

    // Attempt delete on empty project -> simulate backend 409 PROJECT_HAS_TASKS race
    const tempCard = within(modal).getByRole('article', { name: 'Project: Temp Empty' });
    await user.click(within(tempCard).getByRole('button', { name: 'Delete' }));
    const confirmDialog = screen.getByRole('dialog', { name: 'Delete Project' });

    vi.mocked(projectsApi.deleteProject).mockRejectedValueOnce(
      new ApiError('Project still has 1 task(s).', 409, 'PROJECT_HAS_TASKS'),
    );
    await user.click(within(confirmDialog).getByRole('button', { name: 'Delete Project' }));

    await waitFor(() => {
      expect(within(confirmDialog).getByRole('alert')).toHaveTextContent(
        'Project still has 1 task(s).',
      );
    });
    expect(screen.getByRole('dialog', { name: 'Delete Project' })).toBeInTheDocument();

    // Retry delete succeeds -> closes ConfirmDialog, removes project, resets active filter to ''
    vi.mocked(projectsApi.deleteProject).mockResolvedValueOnce({ id: 2, deleted: true });
    await user.click(within(confirmDialog).getByRole('button', { name: 'Delete Project' }));

    await waitFor(() => {
      expect(screen.getByText('Deleted project "Temp Empty".')).toBeInTheDocument();
      expect(screen.getByLabelText('Project')).toHaveValue('');
    });
  });

  it('triggers manual full-screen refresh sync and notifies success', async () => {
    const user = userEvent.setup();
    setupDefaultMocks();

    render(<App />);
    await waitFor(() => {
      expect(screen.getByText('API Connected')).toBeInTheDocument();
      expect(document.getElementById('loading-overlay')).toBeNull();
      expect(screen.getByRole('button', { name: 'Refresh' })).toBeEnabled();
    });

    const slowRefresh = createDeferred<Task[]>();
    vi.mocked(tasksApi.listTasks).mockReturnValueOnce(slowRefresh.promise);

    await user.click(screen.getByRole('button', { name: 'Refresh' }));
    expect(document.getElementById('loading-overlay')).toBeInTheDocument();

    slowRefresh.resolve([TASK_PROGRESS, TASK_DONE]);
    await waitFor(() => {
      expect(document.getElementById('loading-overlay')).toBeNull();
      expect(screen.getByText('Workspace synced with PostgreSQL.')).toBeInTheDocument();
    });
  });
});
