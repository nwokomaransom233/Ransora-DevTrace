import type {
  DeleteConfirmationPayload,
  Project,
  ProjectFilterParams,
  SanitizedProjectPatchPayload,
  SanitizedProjectPayload,
} from '@ransora/shared';

import {
  AppError,
  isForeignKeyConstraintError,
  isUniqueConstraintError,
} from '../errors/AppError.ts';
import type { ProjectRepository } from '../repositories/projectRepository.ts';

export interface ProjectService {
  listProjects(filters?: ProjectFilterParams): Promise<Project[]>;
  getProjectById(id: number): Promise<Project>;
  createProject(input: SanitizedProjectPayload): Promise<Project>;
  replaceProject(id: number, input: SanitizedProjectPayload): Promise<Project>;
  updateProject(id: number, patch: SanitizedProjectPatchPayload): Promise<Project>;
  deleteProject(id: number): Promise<DeleteConfirmationPayload>;
}

export function createProjectService(
  projectRepository: ProjectRepository,
): ProjectService {
  return {
    async listProjects(filters: ProjectFilterParams = {}): Promise<Project[]> {
      return projectRepository.listProjects(filters);
    },

    async getProjectById(id: number): Promise<Project> {
      const project = await projectRepository.findProjectById(id);
      if (!project) {
        throw new AppError(
          404,
          'PROJECT_NOT_FOUND',
          `Project with id ${id} was not found.`,
        );
      }
      return project;
    },

    async createProject(input: SanitizedProjectPayload): Promise<Project> {
      try {
        return await projectRepository.createProject(input);
      } catch (error) {
        if (isUniqueConstraintError(error)) {
          throw new AppError(
            409,
            'PROJECT_NAME_CONFLICT',
            `A project named "${input.name}" already exists.`,
          );
        }
        throw error;
      }
    },

    async replaceProject(
      id: number,
      input: SanitizedProjectPayload,
    ): Promise<Project> {
      try {
        const updated = await projectRepository.replaceProject(id, input);
        if (!updated) {
          throw new AppError(
            404,
            'PROJECT_NOT_FOUND',
            `Project with id ${id} was not found.`,
          );
        }
        return updated;
      } catch (error) {
        if (isUniqueConstraintError(error)) {
          throw new AppError(
            409,
            'PROJECT_NAME_CONFLICT',
            `A project named "${input.name}" already exists.`,
          );
        }
        throw error;
      }
    },

    async updateProject(
      id: number,
      patch: SanitizedProjectPatchPayload,
    ): Promise<Project> {
      try {
        const updated = await projectRepository.updateProject(id, patch);
        if (!updated) {
          throw new AppError(
            404,
            'PROJECT_NOT_FOUND',
            `Project with id ${id} was not found.`,
          );
        }
        return updated;
      } catch (error) {
        if (isUniqueConstraintError(error)) {
          const attemptedName = patch.name ?? 'requested name';
          throw new AppError(
            409,
            'PROJECT_NAME_CONFLICT',
            `A project named "${attemptedName}" already exists.`,
          );
        }
        throw error;
      }
    },

    async deleteProject(id: number): Promise<DeleteConfirmationPayload> {
      const existing = await projectRepository.findProjectById(id);
      if (!existing) {
        throw new AppError(
          404,
          'PROJECT_NOT_FOUND',
          `Project with id ${id} was not found.`,
        );
      }

      if (existing.taskCount > 0) {
        throw new AppError(
          409,
          'PROJECT_HAS_TASKS',
          `Cannot delete project "${existing.name}" because it still has ${existing.taskCount} associated task(s). Reassign or delete its tasks first.`,
        );
      }

      try {
        const deleted = await projectRepository.deleteProject(id);
        if (!deleted) {
          throw new AppError(
            404,
            'PROJECT_NOT_FOUND',
            `Project with id ${id} was not found.`,
          );
        }
        return { id, deleted: true };
      } catch (error) {
        if (isForeignKeyConstraintError(error)) {
          throw new AppError(
            409,
            'PROJECT_HAS_TASKS',
            `Cannot delete project "${existing.name}" because tasks are still assigned to it.`,
          );
        }
        throw error;
      }
    },
  };
}
