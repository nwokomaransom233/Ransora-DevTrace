import { useCallback, useEffect, useRef, useState } from 'react';
import type {
  CreateTaskInput,
  DeleteConfirmationPayload,
  PatchTaskInput,
  ReplaceTaskInput,
  Task,
  TaskFilterParams,
  TaskStatus,
  TaskSummary,
} from '@ransora/shared';

import { isAbortError } from '../api/apiClient';
import {
  createTask as createTaskApi,
  deleteTask as deleteTaskApi,
  getTaskById as getTaskByIdApi,
  getTaskSummary as getTaskSummaryApi,
  listTasks as listTasksApi,
  replaceTask as replaceTaskApi,
  updateTask as updateTaskApi,
} from '../api/tasksApi';
import { type HookErrorState, normalizeHookError } from './hookErrors';
import {
  DEFAULT_DEBOUNCE_DELAY_MS,
  useDebouncedValue,
} from './useDebouncedValue';

export const EMPTY_TASK_SUMMARY: TaskSummary = {
  total: 0,
  todo: 0,
  inProgress: 0,
  inReview: 0,
  done: 0,
};

export interface UseTasksOptions {
  readonly filters?: TaskFilterParams;
  readonly summaryProjectId?: number;
  readonly searchDebounceMs?: number;
  readonly autoLoad?: boolean;
}

export interface UseTasksResult {
  readonly tasks: readonly Task[];
  readonly summary: TaskSummary;
  readonly selectedTask: Task | null;
  readonly isLoadingTasks: boolean;
  readonly isLoadingSummary: boolean;
  readonly isLoadingDetail: boolean;
  readonly isMutating: boolean;
  readonly updatingTaskIds: ReadonlySet<number>;
  readonly error: HookErrorState | null;
  readonly summaryError: HookErrorState | null;
  readonly detailError: HookErrorState | null;
  readonly mutationError: HookErrorState | null;
  readonly clearMutationError: () => void;
  readonly refreshTasks: (overrideFilters?: TaskFilterParams) => Promise<Task[] | null>;
  readonly refreshSummary: (overrideProjectId?: number) => Promise<TaskSummary | null>;
  readonly refreshAll: () => Promise<void>;
  readonly selectTaskById: (id: number) => Promise<Task | null>;
  readonly clearSelectedTask: () => void;
  readonly createTask: (input: CreateTaskInput) => Promise<Task>;
  readonly replaceTask: (id: number, input: ReplaceTaskInput) => Promise<Task>;
  readonly updateTask: (id: number, patch: PatchTaskInput) => Promise<Task>;
  readonly updateTaskStatus: (id: number, status: TaskStatus) => Promise<Task>;
  readonly deleteTask: (id: number) => Promise<DeleteConfirmationPayload>;
}

/**
 * Coordinates server-side filtered task retrieval (with debounced search and
 * AbortController cancellation), SQL summary aggregation, single-task detail
 * fetching, and server-confirmed CRUD/PATCH mutations without optimistic drift.
 */
export function useTasks(options: UseTasksOptions = {}): UseTasksResult {
  const {
    filters = {},
    summaryProjectId,
    searchDebounceMs = DEFAULT_DEBOUNCE_DELAY_MS,
    autoLoad = true,
  } = options;

  const filterStatus = filters.status;
  const filterPriority = filters.priority;
  const filterProjectId = filters.projectId;
  const rawSearch = filters.search ?? '';
  const debouncedSearch = useDebouncedValue(rawSearch, searchDebounceMs);
  const trimmedDebouncedSearch = debouncedSearch.trim();

  const [tasks, setTasks] = useState<readonly Task[]>([]);
  const [summary, setSummary] = useState<TaskSummary>(EMPTY_TASK_SUMMARY);
  const [selectedTask, setSelectedTask] = useState<Task | null>(null);

  const [isLoadingTasks, setIsLoadingTasks] = useState(false);
  const [isLoadingSummary, setIsLoadingSummary] = useState(false);
  const [isLoadingDetail, setIsLoadingDetail] = useState(false);
  const [isMutating, setIsMutating] = useState(false);
  const [updatingTaskIds, setUpdatingTaskIds] = useState<ReadonlySet<number>>(
    () => new Set(),
  );

  const [error, setError] = useState<HookErrorState | null>(null);
  const [summaryError, setSummaryError] = useState<HookErrorState | null>(null);
  const [detailError, setDetailError] = useState<HookErrorState | null>(null);
  const [mutationError, setMutationError] = useState<HookErrorState | null>(null);

  const mountedRef = useRef(true);
  const tasksRequestIdRef = useRef(0);
  const summaryRequestIdRef = useRef(0);
  const detailRequestIdRef = useRef(0);

  const tasksAbortRef = useRef<AbortController | null>(null);
  const summaryAbortRef = useRef<AbortController | null>(null);
  const detailAbortRef = useRef<AbortController | null>(null);

  const mutatingCountRef = useRef(0);
  const updatingTaskCountsRef = useRef<Map<number, number>>(new Map());
  const selectedTaskIdRef = useRef<number | null>(null);

  const beginMutation = useCallback(() => {
    mutatingCountRef.current += 1;
    if (mountedRef.current) {
      setIsMutating(true);
      setMutationError(null);
    }
  }, []);

  const endMutation = useCallback(() => {
    mutatingCountRef.current = Math.max(0, mutatingCountRef.current - 1);
    if (mountedRef.current) {
      setIsMutating(mutatingCountRef.current > 0);
    }
  }, []);

  const startTaskUpdating = useCallback((taskId: number) => {
    const nextCount = (updatingTaskCountsRef.current.get(taskId) ?? 0) + 1;
    updatingTaskCountsRef.current.set(taskId, nextCount);
    if (mountedRef.current) {
      setUpdatingTaskIds(new Set(updatingTaskCountsRef.current.keys()));
    }
  }, []);

  const stopTaskUpdating = useCallback((taskId: number) => {
    const current = updatingTaskCountsRef.current.get(taskId) ?? 0;
    if (current <= 1) {
      updatingTaskCountsRef.current.delete(taskId);
    } else {
      updatingTaskCountsRef.current.set(taskId, current - 1);
    }
    if (mountedRef.current) {
      setUpdatingTaskIds(new Set(updatingTaskCountsRef.current.keys()));
    }
  }, []);

  const clearMutationError = useCallback(() => {
    if (mountedRef.current) {
      setMutationError(null);
    }
  }, []);

  const refreshTasks = useCallback(
    async (overrideFilters?: TaskFilterParams): Promise<Task[] | null> => {
      tasksAbortRef.current?.abort();
      const controller = new AbortController();
      tasksAbortRef.current = controller;

      const requestId = ++tasksRequestIdRef.current;

      const effectiveFilters: TaskFilterParams =
        overrideFilters ?? {
          ...(filterStatus !== undefined ? { status: filterStatus } : {}),
          ...(filterPriority !== undefined ? { priority: filterPriority } : {}),
          ...(filterProjectId !== undefined ? { projectId: filterProjectId } : {}),
          ...(trimmedDebouncedSearch !== ''
            ? { search: trimmedDebouncedSearch }
            : {}),
        };

      if (mountedRef.current) {
        setIsLoadingTasks(true);
        setError(null);
      }

      try {
        const fetched = await listTasksApi(effectiveFilters, {
          signal: controller.signal,
        });

        if (!mountedRef.current || requestId !== tasksRequestIdRef.current) {
          return null;
        }

        setTasks(fetched);
        setError(null);
        return fetched;
      } catch (err) {
        if (isAbortError(err, controller.signal)) {
          return null;
        }

        if (!mountedRef.current || requestId !== tasksRequestIdRef.current) {
          return null;
        }

        setError(normalizeHookError(err, 'Unable to load tasks from the server.'));
        return null;
      } finally {
        if (mountedRef.current && requestId === tasksRequestIdRef.current) {
          setIsLoadingTasks(false);
        }
        if (tasksAbortRef.current === controller) {
          tasksAbortRef.current = null;
        }
      }
    },
    [filterStatus, filterPriority, filterProjectId, trimmedDebouncedSearch],
  );

  const refreshSummary = useCallback(
    async (overrideProjectId?: number): Promise<TaskSummary | null> => {
      summaryAbortRef.current?.abort();
      const controller = new AbortController();
      summaryAbortRef.current = controller;

      const requestId = ++summaryRequestIdRef.current;
      const targetProjectId =
        overrideProjectId !== undefined ? overrideProjectId : summaryProjectId;

      if (mountedRef.current) {
        setIsLoadingSummary(true);
        setSummaryError(null);
      }

      try {
        const fetchedSummary = await getTaskSummaryApi(
          targetProjectId !== undefined ? { projectId: targetProjectId } : {},
          { signal: controller.signal },
        );

        if (!mountedRef.current || requestId !== summaryRequestIdRef.current) {
          return null;
        }

        setSummary(fetchedSummary);
        setSummaryError(null);
        return fetchedSummary;
      } catch (err) {
        if (isAbortError(err, controller.signal)) {
          return null;
        }

        if (!mountedRef.current || requestId !== summaryRequestIdRef.current) {
          return null;
        }

        setSummaryError(
          normalizeHookError(err, 'Unable to load dashboard task summary.'),
        );
        return null;
      } finally {
        if (mountedRef.current && requestId === summaryRequestIdRef.current) {
          setIsLoadingSummary(false);
        }
        if (summaryAbortRef.current === controller) {
          summaryAbortRef.current = null;
        }
      }
    },
    [summaryProjectId],
  );

  const selectTaskById = useCallback(async (id: number): Promise<Task | null> => {
    detailAbortRef.current?.abort();
    const controller = new AbortController();
    detailAbortRef.current = controller;

    const requestId = ++detailRequestIdRef.current;
    selectedTaskIdRef.current = id;

    if (mountedRef.current) {
      setIsLoadingDetail(true);
      setDetailError(null);
    }

    try {
      const task = await getTaskByIdApi(id, { signal: controller.signal });

      if (!mountedRef.current || requestId !== detailRequestIdRef.current) {
        return null;
      }

      setSelectedTask(task);
      setDetailError(null);
      return task;
    } catch (err) {
      if (isAbortError(err, controller.signal)) {
        return null;
      }

      if (!mountedRef.current || requestId !== detailRequestIdRef.current) {
        return null;
      }

      setSelectedTask(null);
      selectedTaskIdRef.current = null;
      setDetailError(normalizeHookError(err, 'Unable to load task details.'));
      return null;
    } finally {
      if (mountedRef.current && requestId === detailRequestIdRef.current) {
        setIsLoadingDetail(false);
      }
      if (detailAbortRef.current === controller) {
        detailAbortRef.current = null;
      }
    }
  }, []);

  const clearSelectedTask = useCallback(() => {
    detailAbortRef.current?.abort();
    detailAbortRef.current = null;
    detailRequestIdRef.current += 1;
    selectedTaskIdRef.current = null;

    if (mountedRef.current) {
      setSelectedTask(null);
      setDetailError(null);
      setIsLoadingDetail(false);
    }
  }, []);

  const refreshAll = useCallback(async (): Promise<void> => {
    const operations: Promise<unknown>[] = [refreshTasks(), refreshSummary()];
    if (selectedTaskIdRef.current !== null) {
      operations.push(selectTaskById(selectedTaskIdRef.current));
    }
    await Promise.all(operations);
  }, [refreshTasks, refreshSummary, selectTaskById]);

  const createTask = useCallback(
    async (input: CreateTaskInput): Promise<Task> => {
      beginMutation();
      try {
        const created = await createTaskApi(input);
        if (mountedRef.current) {
          await Promise.all([refreshTasks(), refreshSummary()]);
        }
        return created;
      } catch (err) {
        if (!isAbortError(err) && mountedRef.current) {
          setMutationError(normalizeHookError(err, 'Unable to create task.'));
        }
        throw err;
      } finally {
        endMutation();
      }
    },
    [beginMutation, endMutation, refreshTasks, refreshSummary],
  );

  const replaceTask = useCallback(
    async (id: number, input: ReplaceTaskInput): Promise<Task> => {
      beginMutation();
      startTaskUpdating(id);
      try {
        const replaced = await replaceTaskApi(id, input);
        if (mountedRef.current) {
          if (selectedTaskIdRef.current === replaced.id) {
            setSelectedTask(replaced);
          }
          await Promise.all([refreshTasks(), refreshSummary()]);
        }
        return replaced;
      } catch (err) {
        if (!isAbortError(err) && mountedRef.current) {
          setMutationError(normalizeHookError(err, 'Unable to update task.'));
        }
        throw err;
      } finally {
        stopTaskUpdating(id);
        endMutation();
      }
    },
    [
      beginMutation,
      endMutation,
      refreshSummary,
      refreshTasks,
      startTaskUpdating,
      stopTaskUpdating,
    ],
  );

  const updateTask = useCallback(
    async (id: number, patch: PatchTaskInput): Promise<Task> => {
      beginMutation();
      startTaskUpdating(id);
      try {
        const updated = await updateTaskApi(id, patch);
        if (mountedRef.current) {
          if (selectedTaskIdRef.current === updated.id) {
            setSelectedTask(updated);
          }
          await Promise.all([refreshTasks(), refreshSummary()]);
        }
        return updated;
      } catch (err) {
        if (!isAbortError(err) && mountedRef.current) {
          setMutationError(normalizeHookError(err, 'Unable to update task.'));
        }
        throw err;
      } finally {
        stopTaskUpdating(id);
        endMutation();
      }
    },
    [
      beginMutation,
      endMutation,
      refreshSummary,
      refreshTasks,
      startTaskUpdating,
      stopTaskUpdating,
    ],
  );

  const updateTaskStatus = useCallback(
    (id: number, status: TaskStatus): Promise<Task> => updateTask(id, { status }),
    [updateTask],
  );

  const deleteTask = useCallback(
    async (id: number): Promise<DeleteConfirmationPayload> => {
      beginMutation();
      startTaskUpdating(id);
      try {
        const confirmation = await deleteTaskApi(id);
        if (mountedRef.current) {
          if (selectedTaskIdRef.current === id) {
            clearSelectedTask();
          }
          await Promise.all([refreshTasks(), refreshSummary()]);
        }
        return confirmation;
      } catch (err) {
        if (!isAbortError(err) && mountedRef.current) {
          setMutationError(normalizeHookError(err, 'Unable to delete task.'));
        }
        throw err;
      } finally {
        stopTaskUpdating(id);
        endMutation();
      }
    },
    [
      beginMutation,
      clearSelectedTask,
      endMutation,
      refreshSummary,
      refreshTasks,
      startTaskUpdating,
      stopTaskUpdating,
    ],
  );

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      tasksAbortRef.current?.abort();
      summaryAbortRef.current?.abort();
      detailAbortRef.current?.abort();
      tasksAbortRef.current = null;
      summaryAbortRef.current = null;
      detailAbortRef.current = null;
    };
  }, []);

  useEffect(() => {
    if (!autoLoad) {
      return;
    }
    void refreshTasks();
  }, [autoLoad, refreshTasks]);

  useEffect(() => {
    if (!autoLoad) {
      return;
    }
    void refreshSummary();
  }, [autoLoad, refreshSummary]);

  return {
    tasks,
    summary,
    selectedTask,
    isLoadingTasks,
    isLoadingSummary,
    isLoadingDetail,
    isMutating,
    updatingTaskIds,
    error,
    summaryError,
    detailError,
    mutationError,
    clearMutationError,
    refreshTasks,
    refreshSummary,
    refreshAll,
    selectTaskById,
    clearSelectedTask,
    createTask,
    replaceTask,
    updateTask,
    updateTaskStatus,
    deleteTask,
  };
}
