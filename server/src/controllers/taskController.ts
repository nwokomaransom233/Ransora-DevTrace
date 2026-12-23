import type {
  ApiSuccessResponse,
  DeleteConfirmationPayload,
  PaginationMeta,
  SanitizedAssignTaskPayload,
  SanitizedTaskPatchPayload,
  SanitizedTaskPayload,
  SanitizedUpdateTaskStatusPayload,
  Task,
  TaskFilterParams,
  TaskSearchQueryParams,
  TaskSummary,
  TaskSummaryQueryParams,
} from '@ransora/shared';
import type { Request, RequestHandler, Response } from 'express';

import { getAuthenticatedUser } from '../middleware/authenticate.ts';
import {
  getValidatedBody,
  getValidatedParam,
  getValidatedQuery,
} from '../middleware/validateRequest.ts';
import type { TaskService } from '../services/taskService.ts';

export interface TaskControllerDependencies {
  readonly taskService: TaskService;
}

export interface TaskController {
  readonly getTaskSummary: RequestHandler;
  readonly listTasks: RequestHandler;
  readonly searchTasks: RequestHandler;
  readonly getTaskById: RequestHandler;
  readonly createTask: RequestHandler;
  readonly replaceTask: RequestHandler;
  readonly updateTask: RequestHandler;
  readonly changeTaskStatus: RequestHandler;
  readonly assignTask: RequestHandler;
  readonly deleteTask: RequestHandler;
}

/**
 * Thin HTTP controller for `/api/tasks/*` endpoints delegating RBAC,
 * relational assignee verification, cross-project move guards, and GIN FTS
 * search execution to `TaskService`.
 */
export function createTaskController(deps: TaskControllerDependencies): TaskController {
  return {
    async getTaskSummary(
      _req: Request,
      res: Response<ApiSuccessResponse<TaskSummary>>,
    ): Promise<void> {
      const actor = getAuthenticatedUser(res);
      const summaryQuery = getValidatedQuery<TaskSummaryQueryParams>(res);
      const summary = await deps.taskService.getTaskSummary(actor, summaryQuery);

      res.status(200).json({
        success: true,
        data: summary,
      });
    },

    async listTasks(
      _req: Request,
      res: Response<ApiSuccessResponse<Task[], PaginationMeta>>,
    ): Promise<void> {
      const actor = getAuthenticatedUser(res);
      const filters = getValidatedQuery<TaskFilterParams>(res);
      const result = await deps.taskService.listTasks(actor, filters);

      res.status(200).json({
        success: true,
        data: result.items,
        meta: result.meta,
      });
    },

    async searchTasks(
      _req: Request,
      res: Response<ApiSuccessResponse<Task[], PaginationMeta>>,
    ): Promise<void> {
      const actor = getAuthenticatedUser(res);
      const { query, ...filters } = getValidatedQuery<TaskSearchQueryParams>(res);
      const result = await deps.taskService.searchTasks(actor, query, filters);

      res.status(200).json({
        success: true,
        data: result.items,
        meta: result.meta,
      });
    },

    async getTaskById(
      _req: Request,
      res: Response<ApiSuccessResponse<Task>>,
    ): Promise<void> {
      const actor = getAuthenticatedUser(res);
      const taskId = getValidatedParam(res, 'id');
      const task = await deps.taskService.getTaskById(actor, taskId);

      res.status(200).json({
        success: true,
        data: task,
      });
    },

    async createTask(
      _req: Request,
      res: Response<ApiSuccessResponse<Task>>,
    ): Promise<void> {
      const actor = getAuthenticatedUser(res);
      const payload = getValidatedBody<SanitizedTaskPayload>(res);
      const created = await deps.taskService.createTask(actor, payload);

      res.status(201).json({
        success: true,
        data: created,
      });
    },

    async replaceTask(
      _req: Request,
      res: Response<ApiSuccessResponse<Task>>,
    ): Promise<void> {
      const actor = getAuthenticatedUser(res);
      const taskId = getValidatedParam(res, 'id');
      const payload = getValidatedBody<SanitizedTaskPayload>(res);
      const replaced = await deps.taskService.replaceTask(actor, taskId, payload);

      res.status(200).json({
        success: true,
        data: replaced,
      });
    },

    async updateTask(
      _req: Request,
      res: Response<ApiSuccessResponse<Task>>,
    ): Promise<void> {
      const actor = getAuthenticatedUser(res);
      const taskId = getValidatedParam(res, 'id');
      const patch = getValidatedBody<SanitizedTaskPatchPayload>(res);
      const updated = await deps.taskService.updateTask(actor, taskId, patch);

      res.status(200).json({
        success: true,
        data: updated,
      });
    },

    async changeTaskStatus(
      _req: Request,
      res: Response<ApiSuccessResponse<Task>>,
    ): Promise<void> {
      const actor = getAuthenticatedUser(res);
      const taskId = getValidatedParam(res, 'id');
      const payload = getValidatedBody<SanitizedUpdateTaskStatusPayload>(res);
      const updated = await deps.taskService.changeTaskStatus(
        actor,
        taskId,
        payload.status,
      );

      res.status(200).json({
        success: true,
        data: updated,
      });
    },

    async assignTask(
      _req: Request,
      res: Response<ApiSuccessResponse<Task>>,
    ): Promise<void> {
      const actor = getAuthenticatedUser(res);
      const taskId = getValidatedParam(res, 'id');
      const payload = getValidatedBody<SanitizedAssignTaskPayload>(res);
      const updated = await deps.taskService.assignTask(
        actor,
        taskId,
        payload.assigneeId,
      );

      res.status(200).json({
        success: true,
        data: updated,
      });
    },

    async deleteTask(
      _req: Request,
      res: Response<ApiSuccessResponse<DeleteConfirmationPayload>>,
    ): Promise<void> {
      const actor = getAuthenticatedUser(res);
      const taskId = getValidatedParam(res, 'id');
      const result = await deps.taskService.deleteTask(actor, taskId);

      res.status(200).json({
        success: true,
        data: {
          id: result.taskId,
          deleted: result.deleted,
        },
        message: 'Task deleted successfully.',
      });
    },
  };
}
