import {
  buildPaginationMeta,
  DEFAULT_PAGE_LIMIT,
  type AssignTaskInput,
  type CreateTaskInput,
  type DeleteConfirmationPayload,
  type PaginationMeta,
  type PatchTaskInput,
  type ReplaceTaskInput,
  type Task,
  type TaskFilterParams,
  type TaskSearchQueryParams,
  type TaskSummary,
  type TaskSummaryQueryParams,
  type UpdateTaskStatusInput,
} from '@ransora/shared';

import { httpClient } from './httpClient';

export const tasksApi = {
  getTaskSummary(
    params?: TaskSummaryQueryParams,
    signal?: AbortSignal,
  ): Promise<TaskSummary> {
    return httpClient.request<TaskSummary>('/tasks/summary', {
      query: params ? { projectId: params.projectId } : undefined,
      ...(signal ? { signal } : {}),
    });
  },

  async listTasks(
    filters?: TaskFilterParams,
    signal?: AbortSignal,
  ): Promise<{ items: Task[]; meta: PaginationMeta }> {
    const response = await httpClient.requestEnvelope<Task[], PaginationMeta>('/tasks', {
      query: filters
        ? {
            status: filters.status,
            priority: filters.priority,
            projectId: filters.projectId,
            assigneeId: filters.assigneeId,
            search: filters.search,
            limit: filters.limit,
            offset: filters.offset,
            page: filters.page,
          }
        : undefined,
      ...(signal ? { signal } : {}),
    });

    return {
      items: response.data,
      meta:
        response.meta ??
        buildPaginationMeta(
          response.data.length,
          response.data.length,
          filters?.limit ?? DEFAULT_PAGE_LIMIT,
          filters?.offset ?? 0,
        ),
    };
  },

  async searchTasks(
    params: TaskSearchQueryParams,
    signal?: AbortSignal,
  ): Promise<{ items: Task[]; meta: PaginationMeta }> {
    const response = await httpClient.requestEnvelope<Task[], PaginationMeta>(
      '/tasks/search',
      {
        query: {
          q: params.query,
          status: params.status,
          priority: params.priority,
          projectId: params.projectId,
          assigneeId: params.assigneeId,
          limit: params.limit,
          offset: params.offset,
          page: params.page,
        },
        ...(signal ? { signal } : {}),
      },
    );

    return {
      items: response.data,
      meta:
        response.meta ??
        buildPaginationMeta(
          response.data.length,
          response.data.length,
          params.limit ?? DEFAULT_PAGE_LIMIT,
          params.offset ?? 0,
        ),
    };
  },

  getTask(taskId: number, signal?: AbortSignal): Promise<Task> {
    return httpClient.request<Task>(`/tasks/${taskId}`, {
      ...(signal ? { signal } : {}),
    });
  },

  createTask(input: CreateTaskInput): Promise<Task> {
    return httpClient.request<Task>('/tasks', {
      method: 'POST',
      body: input,
    });
  },

  replaceTask(taskId: number, input: ReplaceTaskInput): Promise<Task> {
    return httpClient.request<Task>(`/tasks/${taskId}`, {
      method: 'PUT',
      body: input,
    });
  },

  patchTask(taskId: number, input: PatchTaskInput): Promise<Task> {
    return httpClient.request<Task>(`/tasks/${taskId}`, {
      method: 'PATCH',
      body: input,
    });
  },

  updateTaskStatus(taskId: number, input: UpdateTaskStatusInput): Promise<Task> {
    return httpClient.request<Task>(`/tasks/${taskId}/status`, {
      method: 'PATCH',
      body: input,
    });
  },

  assignTask(taskId: number, input: AssignTaskInput): Promise<Task> {
    return httpClient.request<Task>(`/tasks/${taskId}/assignee`, {
      method: 'PATCH',
      body: input,
    });
  },

  deleteTask(taskId: number): Promise<DeleteConfirmationPayload> {
    return httpClient.request<DeleteConfirmationPayload>(`/tasks/${taskId}`, {
      method: 'DELETE',
    });
  },
};
