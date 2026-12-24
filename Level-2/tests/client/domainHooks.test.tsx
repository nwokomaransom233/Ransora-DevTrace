import type {
  HealthStatusPayload,
  Project,
  Task,
  TaskFilterParams,
  TaskSummary,
} from '@ransora/shared';
import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ApiError } from '../../client/src/api/apiClient';
import * as healthApi from '../../client/src/api/healthApi';
import * as projectsApi from '../../client/src/api/projectsApi';
import * as tasksApi from '../../client/src/api/tasksApi';
import { useHealth } from '../../client/src/hooks/useHealth';
import { useProjects } from '../../client/src/hooks/useProjects';
import { useTasks } from '../../client/src/hooks/useTasks';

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
  environment: 'development',
  database: 'connected',
  uptimeSeconds: 50,
  timestamp: '2026-12-19T14:00:00.000Z',
};

const PROJECT_A: Project = {
  id: 1,
  name: 'Alpha Board',
  description: 'Primary project',
  status: 'active',
  taskCount: 2,
  completedTaskCount: 1,
  createdAt: '2026-12-15T10:00:00.000Z',
  updatedAt: '2026-12-15T10:00:00.000Z',
};

const PROJECT_B: Project = {
  id: 2,
  name: 'Beta Service',
  description: '',
  status: 'active',
  taskCount: 0,
  completedTaskCount: 0,
  createdAt: '2026-12-15T10:00:00.000Z',
  updatedAt: '2026-12-15T10:00:00.000Z',
};

const TASK_1: Task = {
  id: 10,
  projectId: 1,
  projectName: 'Alpha Board',
  title: 'Implement API hooks',
  description: 'StrictMode safe',
  status: 'in-progress',
  priority: 'high',
  assignee: 'Nwokoma Ransom Chidubem',
  dueDate: '2026-12-22',
  createdAt: '2026-12-15T10:00:00.000Z',
  updatedAt: '2026-12-15T10:00:00.000Z',
};

const TASK_2: Task = {
  id: 11,
  projectId: 1,
  projectName: 'Alpha Board',
  title: 'Write integration tests',
  description: 'PostgreSQL persistence',
  status: 'done',
  priority: 'medium',
  assignee: 'Nwokoma Ransom Chidubem',
  dueDate: '2026-12-24',
  createdAt: '2026-12-16T10:00:00.000Z',
  updatedAt: '2026-12-16T10:00:00.000Z',
};

const SUMMARY_BASE: TaskSummary = {
  total: 2,
  todo: 0,
  inProgress: 1,
  inReview: 0,
  done: 1,
};

beforeEach(() => {
  vi.resetAllMocks();
});

afterEach(() => {
  vi.useRealTimers();
});

describe('useHealth', () => {
  it('verifies connected health under React StrictMode and supports retry after outage', async () => {
    vi.mocked(healthApi.checkHealth)
      .mockRejectedValueOnce(new DOMException('Aborted', 'AbortError'))
      .mockResolvedValueOnce(HEALTH_OK);

    const { result } = renderHook(() => useHealth(), {
      reactStrictMode: true,
    });

    expect(healthApi.checkHealth).toHaveBeenCalledTimes(2);
    await waitFor(() => {
      expect(result.current.apiStatus).toBe('online');
    });
    expect(result.current.health).toEqual(HEALTH_OK);
    expect(result.current.error).toBeNull();
    expect(result.current.isChecking).toBe(false);

    // Simulated DATABASE_UNAVAILABLE flips status to offline
    vi.mocked(healthApi.checkHealth).mockRejectedValueOnce(
      new ApiError('PostgreSQL database connectivity check failed.', 503, 'DATABASE_UNAVAILABLE'),
    );
    await act(async () => {
      await result.current.refresh();
    });
    expect(result.current.apiStatus).toBe('offline');
    expect(result.current.health).toBeNull();
    expect(result.current.error?.code).toBe('DATABASE_UNAVAILABLE');

    // Retry recovers back to online
    vi.mocked(healthApi.checkHealth).mockResolvedValueOnce(HEALTH_OK);
    await act(async () => {
      await result.current.refresh();
    });
    expect(result.current.apiStatus).toBe('online');
    expect(result.current.error).toBeNull();
  });

  it('ignores AbortError and cancels pending health check on unmount without marking offline', async () => {
    const deferred = createDeferred<HealthStatusPayload>();
    let capturedSignal: AbortSignal | undefined;

    vi.mocked(healthApi.checkHealth).mockImplementationOnce((options) => {
      capturedSignal = options?.signal;
      return deferred.promise;
    });

    const { result, unmount } = renderHook(() => useHealth());
    expect(result.current.isChecking).toBe(true);

    unmount();
    expect(capturedSignal?.aborted).toBe(true);

    // Even if an AbortError resolves later, nothing throws
    await act(async () => {
      deferred.reject(new DOMException('Aborted', 'AbortError'));
    });
  });

  it('handles NETWORK_ERROR as disconnected offline state', async () => {
    vi.mocked(healthApi.checkHealth).mockRejectedValueOnce(
      new ApiError('Unable to reach server.', 0, 'NETWORK_ERROR'),
    );

    const { result } = renderHook(() => useHealth());

    await waitFor(() => {
      expect(result.current.apiStatus).toBe('offline');
    });
    expect(result.current.error?.code).toBe('NETWORK_ERROR');
  });
});

describe('useProjects', () => {
  it('loads projects, supports status filter, create, edit/replace, partial update, and delete', async () => {
    vi.mocked(projectsApi.listProjects).mockResolvedValueOnce([PROJECT_B, PROJECT_A]);

    const { result } = renderHook(() => useProjects({ status: 'active' }));

    await waitFor(() => {
      expect(result.current.isLoading).toBe(false);
    });
    expect(projectsApi.listProjects).toHaveBeenCalledWith(
      { status: 'active' },
      expect.objectContaining({ signal: expect.any(AbortSignal) }),
    );
    expect(result.current.projects).toHaveLength(2);

    // Create project -> sorted into local list
    const projectC: Project = { ...PROJECT_B, id: 3, name: 'Analytics Hub' };
    vi.mocked(projectsApi.createProject).mockResolvedValueOnce(projectC);
    await act(async () => {
      await result.current.createProject({ name: 'Analytics Hub' });
    });
    expect(result.current.projects.map((p) => p.name)).toEqual([
      'Alpha Board',
      'Analytics Hub',
      'Beta Service',
    ]);

    // Replace project changing status to 'archived' removes it from active filter view
    vi.mocked(projectsApi.replaceProject).mockResolvedValueOnce({
      ...projectC,
      status: 'archived',
    });
    await act(async () => {
      await result.current.replaceProject(3, {
        name: 'Analytics Hub',
        description: '',
        status: 'archived',
      });
    });
    expect(result.current.projects.some((p) => p.id === 3)).toBe(false);

    // Partial update keeps project when status stays 'active'
    vi.mocked(projectsApi.updateProject).mockResolvedValueOnce({
      ...PROJECT_B,
      description: 'Updated via PATCH',
    });
    await act(async () => {
      await result.current.updateProject(2, { description: 'Updated via PATCH' });
    });
    expect(
      result.current.projects.find((p) => p.id === 2)?.description,
    ).toBe('Updated via PATCH');

    // Delete empty project
    vi.mocked(projectsApi.deleteProject).mockResolvedValueOnce({
      id: 2,
      deleted: true,
    });
    await act(async () => {
      await result.current.deleteProject(2);
    });
    expect(result.current.projects.map((p) => p.id)).toEqual([1]);
    expect(result.current.deletingProjectId).toBeNull();
  });

  it('surfaces PROJECT_NAME_CONFLICT, PROJECT_HAS_TASKS, and list load failures without corrupting state', async () => {
    vi.mocked(projectsApi.listProjects).mockResolvedValueOnce([PROJECT_A]);

    const { result } = renderHook(() => useProjects());
    await waitFor(() => {
      expect(result.current.projects).toHaveLength(1);
    });

    vi.mocked(projectsApi.createProject).mockRejectedValueOnce(
      new ApiError('A project named "Alpha Board" already exists.', 409, 'PROJECT_NAME_CONFLICT'),
    );
    await act(async () => {
      await expect(
        result.current.createProject({ name: 'alpha board' }),
      ).rejects.toMatchObject({ code: 'PROJECT_NAME_CONFLICT', status: 409 });
    });
    expect(result.current.mutationError?.code).toBe('PROJECT_NAME_CONFLICT');
    expect(result.current.projects).toHaveLength(1);

    vi.mocked(projectsApi.deleteProject).mockRejectedValueOnce(
      new ApiError('Project still has 2 task(s).', 409, 'PROJECT_HAS_TASKS'),
    );
    await act(async () => {
      await expect(result.current.deleteProject(1)).rejects.toMatchObject({
        code: 'PROJECT_HAS_TASKS',
        status: 409,
      });
    });
    expect(result.current.mutationError?.code).toBe('PROJECT_HAS_TASKS');
    expect(result.current.projects).toHaveLength(1);
    expect(result.current.deletingProjectId).toBeNull();

    act(() => {
      result.current.clearMutationError();
    });
    expect(result.current.mutationError).toBeNull();

    // Request failure on refresh preserves explicit error state
    vi.mocked(projectsApi.listProjects).mockRejectedValueOnce(
      new ApiError('Server offline', 0, 'NETWORK_ERROR'),
    );
    await act(async () => {
      await result.current.refresh();
    });
    expect(result.current.error?.code).toBe('NETWORK_ERROR');
  });

  it('prevents stale project list response from overwriting newer state', async () => {
    const slowFirst = createDeferred<Project[]>();
    const fastSecond = createDeferred<Project[]>();

    vi.mocked(projectsApi.listProjects)
      .mockReturnValueOnce(slowFirst.promise)
      .mockReturnValueOnce(fastSecond.promise);

    const { result } = renderHook(() => useProjects());

    let secondRefreshPromise!: Promise<Project[] | null>;
    act(() => {
      secondRefreshPromise = result.current.refresh();
    });

    await act(async () => {
      fastSecond.resolve([PROJECT_B]);
      await secondRefreshPromise;
    });
    expect(result.current.projects).toEqual([PROJECT_B]);

    // Stale first request resolves later and must be ignored
    await act(async () => {
      slowFirst.resolve([PROJECT_A]);
    });
    expect(result.current.projects).toEqual([PROJECT_B]);
  });
});

describe('useTasks', () => {
  it('loads tasks and summary, debounces search, cancels superseded requests, and ignores stale results', async () => {
    const slowOld = createDeferred<Task[]>();
    const fastNew = createDeferred<Task[]>();

    vi.mocked(tasksApi.getTaskSummary).mockResolvedValue(SUMMARY_BASE);
    vi.mocked(tasksApi.listTasks)
      .mockResolvedValueOnce([TASK_1, TASK_2])
      .mockReturnValueOnce(slowOld.promise)
      .mockReturnValueOnce(fastNew.promise);

    const { result, rerender } = renderHook(
      ({ filters }: { filters: TaskFilterParams }) =>
        useTasks({ filters, searchDebounceMs: 50 }),
      { initialProps: { filters: { status: 'in-progress' } as TaskFilterParams } },
    );

    await waitFor(() => {
      expect(result.current.tasks).toEqual([TASK_1, TASK_2]);
      expect(result.current.summary).toEqual(SUMMARY_BASE);
    });
    expect(tasksApi.listTasks).toHaveBeenCalledWith(
      { status: 'in-progress' },
      expect.objectContaining({ signal: expect.any(AbortSignal) }),
    );

    // Update search rapidly -> only final value triggers listTasks after debounce
    rerender({ filters: { status: 'in-progress', search: 'a' } });
    rerender({ filters: { status: 'in-progress', search: 'api' } });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 70));
    });

    const signalForApiSearch = vi.mocked(tasksApi.listTasks).mock.calls[1]?.[1]?.signal;
    expect(vi.mocked(tasksApi.listTasks).mock.calls[1]?.[0]).toEqual({
      status: 'in-progress',
      search: 'api',
    });

    // Change priority filter while 'api' search is still in flight -> aborts 'api'
    rerender({ filters: { status: 'in-progress', priority: 'high', search: 'api' } });
    await waitFor(() => {
      expect(vi.mocked(tasksApi.listTasks)).toHaveBeenCalledTimes(3);
    });
    expect(signalForApiSearch?.aborted).toBe(true);

    // Newer request resolves first
    await act(async () => {
      fastNew.resolve([TASK_1]);
    });
    expect(result.current.tasks).toEqual([TASK_1]);

    // Stale request resolves later and must be dropped
    await act(async () => {
      slowOld.resolve([TASK_2]);
    });
    expect(result.current.tasks).toEqual([TASK_1]);
  });

  it('retrieves task details via getTaskById and clears stale selection on 404', async () => {
    vi.mocked(tasksApi.listTasks).mockResolvedValueOnce([TASK_1]);
    vi.mocked(tasksApi.getTaskSummary).mockResolvedValueOnce(SUMMARY_BASE);
    vi.mocked(tasksApi.getTaskById).mockResolvedValueOnce(TASK_1);

    const { result } = renderHook(() => useTasks());
    await waitFor(() => {
      expect(result.current.tasks).toHaveLength(1);
    });

    await act(async () => {
      await result.current.selectTaskById(10);
    });
    expect(result.current.selectedTask).toEqual(TASK_1);
    expect(result.current.detailError).toBeNull();

    vi.mocked(tasksApi.getTaskById).mockRejectedValueOnce(
      new ApiError('Task not found.', 404, 'TASK_NOT_FOUND'),
    );
    await act(async () => {
      await result.current.selectTaskById(999);
    });
    expect(result.current.selectedTask).toBeNull();
    expect(result.current.detailError?.code).toBe('TASK_NOT_FOUND');
  });

  it('executes create, replace, inline PATCH status, and delete with server-confirmed summary refresh', async () => {
    const task3: Task = { ...TASK_1, id: 12, title: 'New task', status: 'todo' };
    const summaryAfterCreate: TaskSummary = {
      total: 3,
      todo: 1,
      inProgress: 1,
      inReview: 0,
      done: 1,
    };
    const task3Done: Task = { ...task3, status: 'done' };
    const summaryAfterPatch: TaskSummary = {
      total: 3,
      todo: 0,
      inProgress: 1,
      inReview: 0,
      done: 2,
    };

    vi.mocked(tasksApi.listTasks).mockResolvedValueOnce([TASK_1, TASK_2]);
    vi.mocked(tasksApi.getTaskSummary).mockResolvedValueOnce(SUMMARY_BASE);

    const { result } = renderHook(() => useTasks());
    await waitFor(() => {
      expect(result.current.summary).toEqual(SUMMARY_BASE);
    });

    // Create task -> refreshes both list & summary
    vi.mocked(tasksApi.createTask).mockResolvedValueOnce(task3);
    vi.mocked(tasksApi.listTasks).mockResolvedValueOnce([task3, TASK_1, TASK_2]);
    vi.mocked(tasksApi.getTaskSummary).mockResolvedValueOnce(summaryAfterCreate);

    await act(async () => {
      await result.current.createTask({ projectId: 1, title: 'New task' });
    });
    expect(result.current.tasks).toHaveLength(3);
    expect(result.current.summary).toEqual(summaryAfterCreate);

    // Replace task via PUT
    const task3Replaced: Task = { ...task3, title: 'New task (edited)' };
    vi.mocked(tasksApi.replaceTask).mockResolvedValueOnce(task3Replaced);
    vi.mocked(tasksApi.listTasks).mockResolvedValueOnce([task3Replaced, TASK_1, TASK_2]);
    vi.mocked(tasksApi.getTaskSummary).mockResolvedValueOnce(summaryAfterCreate);

    await act(async () => {
      await result.current.replaceTask(12, {
        projectId: 1,
        title: 'New task (edited)',
        status: 'todo',
        priority: 'high',
      });
    });
    expect(result.current.tasks[0]?.title).toBe('New task (edited)');

    // Inline PATCH status to 'done'
    vi.mocked(tasksApi.updateTask).mockResolvedValueOnce(task3Done);
    vi.mocked(tasksApi.listTasks).mockResolvedValueOnce([task3Done, TASK_1, TASK_2]);
    vi.mocked(tasksApi.getTaskSummary).mockResolvedValueOnce(summaryAfterPatch);

    await act(async () => {
      await result.current.updateTaskStatus(12, 'done');
    });
    expect(tasksApi.updateTask).toHaveBeenCalledWith(12, { status: 'done' });
    expect(result.current.tasks[0]?.status).toBe('done');
    expect(result.current.summary).toEqual(summaryAfterPatch);
    expect(result.current.updatingTaskIds.size).toBe(0);

    // Select then delete task -> clears selectedTask and refreshes list/summary
    vi.mocked(tasksApi.getTaskById).mockResolvedValueOnce(task3Done);
    await act(async () => {
      await result.current.selectTaskById(12);
    });
    expect(result.current.selectedTask?.id).toBe(12);

    vi.mocked(tasksApi.deleteTask).mockResolvedValueOnce({ id: 12, deleted: true });
    vi.mocked(tasksApi.listTasks).mockResolvedValueOnce([TASK_1, TASK_2]);
    vi.mocked(tasksApi.getTaskSummary).mockResolvedValueOnce(SUMMARY_BASE);

    await act(async () => {
      await result.current.deleteTask(12);
    });
    expect(result.current.selectedTask).toBeNull();
    expect(result.current.tasks).toEqual([TASK_1, TASK_2]);
    expect(result.current.summary).toEqual(SUMMARY_BASE);
  });

  it('does NOT apply optimistic unpersisted status updates when PATCH fails', async () => {
    vi.mocked(tasksApi.listTasks).mockResolvedValueOnce([TASK_1]);
    vi.mocked(tasksApi.getTaskSummary).mockResolvedValueOnce(SUMMARY_BASE);

    const { result } = renderHook(() => useTasks());
    await waitFor(() => {
      expect(result.current.tasks[0]?.status).toBe('in-progress');
    });

    vi.mocked(tasksApi.updateTask).mockRejectedValueOnce(
      new ApiError('Database unavailable', 503, 'DATABASE_UNAVAILABLE'),
    );

    await act(async () => {
      await expect(
        result.current.updateTaskStatus(10, 'done'),
      ).rejects.toMatchObject({ code: 'DATABASE_UNAVAILABLE', status: 503 });
    });

    // UI state MUST stay on server-confirmed 'in-progress', never optimistic 'done'
    expect(result.current.tasks[0]?.status).toBe('in-progress');
    expect(result.current.updatingTaskIds.has(10)).toBe(false);
    expect(result.current.mutationError?.code).toBe('DATABASE_UNAVAILABLE');
  });

  it('ignores AbortError on task list fetch and exposes non-abort API errors cleanly', async () => {
    vi.mocked(tasksApi.listTasks).mockRejectedValueOnce(
      new DOMException('Cancelled', 'AbortError'),
    );
    vi.mocked(tasksApi.getTaskSummary).mockResolvedValueOnce(SUMMARY_BASE);

    const { result } = renderHook(() => useTasks());
    await waitFor(() => {
      expect(result.current.summary).toEqual(SUMMARY_BASE);
    });
    expect(result.current.error).toBeNull();

    vi.mocked(tasksApi.listTasks).mockRejectedValueOnce(
      new ApiError('Unable to reach API', 0, 'NETWORK_ERROR'),
    );
    await act(async () => {
      await result.current.refreshTasks();
    });
    expect(result.current.error?.code).toBe('NETWORK_ERROR');
  });
});
