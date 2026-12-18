import type {
  DeleteConfirmationPayload,
  SanitizedTaskPatchPayload,
  SanitizedTaskPayload,
  Task,
  TaskFilterParams,
  TaskSummary,
  TaskSummaryQueryParams,
} from '@ransora/shared';

import { AppError, isPostgresErrorWithCode } from '../errors/AppError.ts';
import type { ProjectRepository } from '../repositories/projectRepository.ts';
import type { TaskRepository } from '../repositories/taskRepository.ts';

export interface TaskService {
  getTaskSummary(params?: TaskSummaryQueryParams): Promise<TaskSummary>;
  listTasks(filters?: TaskFilterParams): Promise<Task[]>;
  getTaskById(id: number): Promise<Task>;
  createTask(input: SanitizedTaskPayload): Promise<Task>;
  replaceTask(id: number, input: SanitizedTaskPayload): Promise<Task>;
  updateTask(id: number, patch: SanitizedTaskPatchPayload): Promise<Task>;
  deleteTask(id: number): Promise<DeleteConfirmationPayload>;
}

export function createTaskService(
  taskRepository: TaskRepository,
  projectRepository: ProjectRepository,
): TaskService {
  return {
    async getTaskSummary(params: TaskSummaryQueryParams = {}): Promise<TaskSummary> {
      return taskRepository.getTaskSummary(params);
    },

    async listTasks(filters: TaskFilterParams = {}): Promise<Task[]> {
      return taskRepository.listTasks(filters);
    },

    async getTaskById(id: number): Promise<Task> {
      const task = await taskRepository.findTaskById(id);
      if (!task) {
        throw new AppError(
          404,
          'TASK_NOT_FOUND',
          `Task with id ${id} was not found.`,
        );
      }
      return task;
    },

    async createTask(input: SanitizedTaskPayload): Promise<Task> {
      const projectExists = await projectRepository.existsById(input.projectId);
      if (!projectExists) {
        throw new AppError(
          404,
          'PROJECT_NOT_FOUND',
          `Project with id ${input.projectId} was not found.`,
        );
      }

      try {
        return await taskRepository.createTask(input);
      } catch (error) {
        if (isPostgresErrorWithCode(error, '23503')) {
          throw new AppError(
            404,
            'PROJECT_NOT_FOUND',
            `Project with id ${input.projectId} was not found.`,
          );
        }
        throw error;
      }
    },

    async replaceTask(id: number, input: SanitizedTaskPayload): Promise<Task> {
      const existingTask = await taskRepository.findTaskById(id);
      if (!existingTask) {
        throw new AppError(
          404,
          'TASK_NOT_FOUND',
          `Task with id ${id} was not found.`,
        );
      }

      const projectExists = await projectRepository.existsById(input.projectId);
      if (!projectExists) {
        throw new AppError(
          404,
          'PROJECT_NOT_FOUND',
          `Project with id ${input.projectId} was not found.`,
        );
      }

      try {
        const replaced = await taskRepository.replaceTask(id, input);
        if (!replaced) {
          throw new AppError(
            404,
            'TASK_NOT_FOUND',
            `Task with id ${id} was not found.`,
          );
        }
        return replaced;
      } catch (error) {
        if (isPostgresErrorWithCode(error, '23503')) {
          throw new AppError(
            404,
            'PROJECT_NOT_FOUND',
            `Project with id ${input.projectId} was not found.`,
          );
        }
        throw error;
      }
    },

    async updateTask(
      id: number,
      patch: SanitizedTaskPatchPayload,
    ): Promise<Task> {
      if (patch.projectId !== undefined) {
        const existingTask = await taskRepository.findTaskById(id);
        if (!existingTask) {
          throw new AppError(
            404,
            'TASK_NOT_FOUND',
            `Task with id ${id} was not found.`,
          );
        }

        const projectExists = await projectRepository.existsById(patch.projectId);
        if (!projectExists) {
          throw new AppError(
            404,
            'PROJECT_NOT_FOUND',
            `Project with id ${patch.projectId} was not found.`,
          );
        }
      }

      try {
        const updated = await taskRepository.updateTask(id, patch);
        if (!updated) {
          throw new AppError(
            404,
            'TASK_NOT_FOUND',
            `Task with id ${id} was not found.`,
          );
        }
        return updated;
      } catch (error) {
        if (isPostgresErrorWithCode(error, '23503') && patch.projectId !== undefined) {
          throw new AppError(
            404,
            'PROJECT_NOT_FOUND',
            `Project with id ${patch.projectId} was not found.`,
          );
        }
        throw error;
      }
    },

    async deleteTask(id: number): Promise<DeleteConfirmationPayload> {
      const deleted = await taskRepository.deleteTask(id);
      if (!deleted) {
        throw new AppError(
          404,
          'TASK_NOT_FOUND',
          `Task with id ${id} was not found.`,
        );
      }
      return { id, deleted: true };
    },
  };
}
