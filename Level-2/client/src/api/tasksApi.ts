import type {
  CreateTaskInput,
  DeleteConfirmationPayload,
  PatchTaskInput,
  ReplaceTaskInput,
  Task,
  TaskFilterParams,
  TaskSummary,
  TaskSummaryQueryParams,
} from '@ransora/shared';

import {
  type ApiCallOptions,
  apiClient,
  buildQueryString,
  encodePathSegment,
} from './apiClient';

/**
 * Lists tasks from GET /api/tasks with optional status, priority, projectId,
 * and search filters. Supports AbortSignal for cancelling stale filter calls.
 */
export function listTasks(
  filters: TaskFilterParams = {},
  options: ApiCallOptions = {},
): Promise<Task[]> {
  const query = buildQueryString({
    status: filters.status,
    priority: filters.priority,
    projectId: filters.projectId,
    search: filters.search,
  });
  return apiClient.get<Task[]>(`/tasks${query}`, options);
}

/**
 * Retrieves a single task by ID from GET /api/tasks/:id.
 */
export function getTaskById(
  id: number,
  options: ApiCallOptions = {},
): Promise<Task> {
  return apiClient.get<Task>(`/tasks/${encodePathSegment(id)}`, options);
}

/**
 * Retrieves server-side SQL aggregate counts from GET /api/tasks/summary,
 * optionally scoped to a specific projectId.
 */
export function getTaskSummary(
  params: TaskSummaryQueryParams = {},
  options: ApiCallOptions = {},
): Promise<TaskSummary> {
  const query = buildQueryString({
    projectId: params.projectId,
  });
  return apiClient.get<TaskSummary>(`/tasks/summary${query}`, options);
}

/**
 * Creates a new relational task via POST /api/tasks.
 */
export function createTask(
  input: CreateTaskInput,
  options: ApiCallOptions = {},
): Promise<Task> {
  return apiClient.post<Task>('/tasks', input, options);
}

/**
 * Replaces an existing task record via PUT /api/tasks/:id.
 */
export function replaceTask(
  id: number,
  input: ReplaceTaskInput,
  options: ApiCallOptions = {},
): Promise<Task> {
  return apiClient.put<Task>(`/tasks/${encodePathSegment(id)}`, input, options);
}

/**
 * Applies a partial update (such as inline status change) via PATCH /api/tasks/:id.
 */
export function updateTask(
  id: number,
  patch: PatchTaskInput,
  options: ApiCallOptions = {},
): Promise<Task> {
  return apiClient.patch<Task>(`/tasks/${encodePathSegment(id)}`, patch, options);
}

/**
 * Permanently deletes a task via DELETE /api/tasks/:id.
 */
export function deleteTask(
  id: number,
  options: ApiCallOptions = {},
): Promise<DeleteConfirmationPayload> {
  return apiClient.delete<DeleteConfirmationPayload>(
    `/tasks/${encodePathSegment(id)}`,
    options,
  );
}
