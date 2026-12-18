import type {
  ApiSuccessResponse,
  CollectionMeta,
  DeleteConfirmationPayload,
  Task,
  TaskSummary,
} from '@ransora/shared';
import type { Request, Response } from 'express';

import { getValidatedId } from '../middleware/validateParams.ts';
import {
  getValidatedTaskPatch,
  getValidatedTaskPayload,
  getValidatedTaskQuery,
  getValidatedTaskSummaryQuery,
} from '../middleware/validateTask.ts';
import type { TaskService } from '../services/taskService.ts';

export interface TaskController {
  getTaskSummary(
    req: Request,
    res: Response<ApiSuccessResponse<TaskSummary>>,
  ): Promise<void>;
  listTasks(
    req: Request,
    res: Response<ApiSuccessResponse<Task[], CollectionMeta>>,
  ): Promise<void>;
  getTaskById(
    req: Request,
    res: Response<ApiSuccessResponse<Task>>,
  ): Promise<void>;
  createTask(
    req: Request,
    res: Response<ApiSuccessResponse<Task>>,
  ): Promise<void>;
  replaceTask(
    req: Request,
    res: Response<ApiSuccessResponse<Task>>,
  ): Promise<void>;
  updateTask(
    req: Request,
    res: Response<ApiSuccessResponse<Task>>,
  ): Promise<void>;
  deleteTask(
    req: Request,
    res: Response<ApiSuccessResponse<DeleteConfirmationPayload>>,
  ): Promise<void>;
}

export function createTaskController(taskService: TaskService): TaskController {
  return {
    async getTaskSummary(
      _req: Request,
      res: Response<ApiSuccessResponse<TaskSummary>>,
    ): Promise<void> {
      const summaryParams = getValidatedTaskSummaryQuery(res);
      const summary = await taskService.getTaskSummary(summaryParams);
      res.status(200).json({
        success: true,
        data: summary,
      });
    },

    async listTasks(
      _req: Request,
      res: Response<ApiSuccessResponse<Task[], CollectionMeta>>,
    ): Promise<void> {
      const filters = getValidatedTaskQuery(res);
      const tasks = await taskService.listTasks(filters);
      res.status(200).json({
        success: true,
        data: tasks,
        meta: { count: tasks.length },
      });
    },

    async getTaskById(
      _req: Request,
      res: Response<ApiSuccessResponse<Task>>,
    ): Promise<void> {
      const id = getValidatedId(res);
      const task = await taskService.getTaskById(id);
      res.status(200).json({
        success: true,
        data: task,
      });
    },

    async createTask(
      _req: Request,
      res: Response<ApiSuccessResponse<Task>>,
    ): Promise<void> {
      const payload = getValidatedTaskPayload(res);
      const created = await taskService.createTask(payload);
      res.status(201).json({
        success: true,
        data: created,
      });
    },

    async replaceTask(
      _req: Request,
      res: Response<ApiSuccessResponse<Task>>,
    ): Promise<void> {
      const id = getValidatedId(res);
      const payload = getValidatedTaskPayload(res);
      const replaced = await taskService.replaceTask(id, payload);
      res.status(200).json({
        success: true,
        data: replaced,
      });
    },

    async updateTask(
      _req: Request,
      res: Response<ApiSuccessResponse<Task>>,
    ): Promise<void> {
      const id = getValidatedId(res);
      const patch = getValidatedTaskPatch(res);
      const updated = await taskService.updateTask(id, patch);
      res.status(200).json({
        success: true,
        data: updated,
      });
    },

    async deleteTask(
      _req: Request,
      res: Response<ApiSuccessResponse<DeleteConfirmationPayload>>,
    ): Promise<void> {
      const id = getValidatedId(res);
      const result = await taskService.deleteTask(id);
      res.status(200).json({
        success: true,
        data: result,
        message: 'Task deleted successfully.',
      });
    },
  };
}
