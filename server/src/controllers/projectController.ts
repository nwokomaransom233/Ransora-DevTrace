import type {
  ApiSuccessResponse,
  CollectionMeta,
  DeleteConfirmationPayload,
  Project,
} from '@ransora/shared';
import type { Request, Response } from 'express';

import { getValidatedId } from '../middleware/validateParams.ts';
import {
  getValidatedProjectPatch,
  getValidatedProjectPayload,
  getValidatedProjectQuery,
} from '../middleware/validateProject.ts';
import type { ProjectService } from '../services/projectService.ts';

export interface ProjectController {
  listProjects(
    req: Request,
    res: Response<ApiSuccessResponse<Project[], CollectionMeta>>,
  ): Promise<void>;
  getProjectById(
    req: Request,
    res: Response<ApiSuccessResponse<Project>>,
  ): Promise<void>;
  createProject(
    req: Request,
    res: Response<ApiSuccessResponse<Project>>,
  ): Promise<void>;
  replaceProject(
    req: Request,
    res: Response<ApiSuccessResponse<Project>>,
  ): Promise<void>;
  updateProject(
    req: Request,
    res: Response<ApiSuccessResponse<Project>>,
  ): Promise<void>;
  deleteProject(
    req: Request,
    res: Response<ApiSuccessResponse<DeleteConfirmationPayload>>,
  ): Promise<void>;
}

export function createProjectController(
  projectService: ProjectService,
): ProjectController {
  return {
    async listProjects(
      _req: Request,
      res: Response<ApiSuccessResponse<Project[], CollectionMeta>>,
    ): Promise<void> {
      const filters = getValidatedProjectQuery(res);
      const projects = await projectService.listProjects(filters);
      res.status(200).json({
        success: true,
        data: projects,
        meta: { count: projects.length },
      });
    },

    async getProjectById(
      _req: Request,
      res: Response<ApiSuccessResponse<Project>>,
    ): Promise<void> {
      const id = getValidatedId(res);
      const project = await projectService.getProjectById(id);
      res.status(200).json({
        success: true,
        data: project,
      });
    },

    async createProject(
      _req: Request,
      res: Response<ApiSuccessResponse<Project>>,
    ): Promise<void> {
      const payload = getValidatedProjectPayload(res);
      const created = await projectService.createProject(payload);
      res.status(201).json({
        success: true,
        data: created,
      });
    },

    async replaceProject(
      _req: Request,
      res: Response<ApiSuccessResponse<Project>>,
    ): Promise<void> {
      const id = getValidatedId(res);
      const payload = getValidatedProjectPayload(res);
      const updated = await projectService.replaceProject(id, payload);
      res.status(200).json({
        success: true,
        data: updated,
      });
    },

    async updateProject(
      _req: Request,
      res: Response<ApiSuccessResponse<Project>>,
    ): Promise<void> {
      const id = getValidatedId(res);
      const patch = getValidatedProjectPatch(res);
      const updated = await projectService.updateProject(id, patch);
      res.status(200).json({
        success: true,
        data: updated,
      });
    },

    async deleteProject(
      _req: Request,
      res: Response<ApiSuccessResponse<DeleteConfirmationPayload>>,
    ): Promise<void> {
      const id = getValidatedId(res);
      const result = await projectService.deleteProject(id);
      res.status(200).json({
        success: true,
        data: result,
        message: 'Project deleted successfully.',
      });
    },
  };
}
