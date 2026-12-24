import type {
  ApiSuccessResponse,
  CollectionMeta,
  DeleteConfirmationPayload,
  Project,
  ProjectFilterParams,
  ProjectSearchQueryParams,
  SanitizedProjectPatchPayload,
  SanitizedProjectPayload,
  SanitizedTransferOwnershipPayload,
} from '@ransora/shared';
import type { Request, RequestHandler, Response } from 'express';

import { getAuthenticatedUser } from '../middleware/authenticate.ts';
import {
  getValidatedBody,
  getValidatedParam,
  getValidatedQuery,
} from '../middleware/validateRequest.ts';
import type { ProjectOwnershipService } from '../services/projectOwnershipService.ts';
import type { ProjectService } from '../services/projectService.ts';

export interface ProjectControllerDependencies {
  readonly projectService: ProjectService;
  readonly projectOwnershipService: ProjectOwnershipService;
}

export interface ProjectController {
  readonly listProjects: RequestHandler;
  readonly searchProjects: RequestHandler;
  readonly getProjectById: RequestHandler;
  readonly createProject: RequestHandler;
  readonly replaceProject: RequestHandler;
  readonly updateProject: RequestHandler;
  readonly deleteProject: RequestHandler;
  readonly transferOwnership: RequestHandler;
}

/**
 * Thin HTTP controller for `/api/projects/*` delegating business rules,
 * ownership enforcement, and atomic transfers to `ProjectService` and
 * `ProjectOwnershipService`.
 */
export function createProjectController(
  deps: ProjectControllerDependencies,
): ProjectController {
  return {
    async listProjects(
      _req: Request,
      res: Response<ApiSuccessResponse<Project[], CollectionMeta>>,
    ): Promise<void> {
      const actor = getAuthenticatedUser(res);
      const filters = getValidatedQuery<ProjectFilterParams>(res);
      const projects = await deps.projectService.listProjects(actor, filters);

      res.status(200).json({
        success: true,
        data: projects,
        meta: { count: projects.length },
      });
    },

    async searchProjects(
      _req: Request,
      res: Response<ApiSuccessResponse<Project[], CollectionMeta>>,
    ): Promise<void> {
      const actor = getAuthenticatedUser(res);
      const query = getValidatedQuery<ProjectSearchQueryParams>(res);
      const projects = await deps.projectService.searchProjects(
        actor,
        query.query,
        query.status !== undefined ? { status: query.status } : {},
      );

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
      const actor = getAuthenticatedUser(res);
      const projectId = getValidatedParam(res, 'id');
      const project = await deps.projectService.getProjectById(actor, projectId);

      res.status(200).json({
        success: true,
        data: project,
      });
    },

    async createProject(
      _req: Request,
      res: Response<ApiSuccessResponse<Project>>,
    ): Promise<void> {
      const actor = getAuthenticatedUser(res);
      const payload = getValidatedBody<SanitizedProjectPayload>(res);
      const created = await deps.projectService.createProject(actor, payload);

      res.status(201).json({
        success: true,
        data: created,
      });
    },

    async replaceProject(
      _req: Request,
      res: Response<ApiSuccessResponse<Project>>,
    ): Promise<void> {
      const actor = getAuthenticatedUser(res);
      const projectId = getValidatedParam(res, 'id');
      const payload = getValidatedBody<SanitizedProjectPayload>(res);
      const updated = await deps.projectService.replaceProject(actor, projectId, payload);

      res.status(200).json({
        success: true,
        data: updated,
      });
    },

    async updateProject(
      _req: Request,
      res: Response<ApiSuccessResponse<Project>>,
    ): Promise<void> {
      const actor = getAuthenticatedUser(res);
      const projectId = getValidatedParam(res, 'id');
      const patch = getValidatedBody<SanitizedProjectPatchPayload>(res);
      const updated = await deps.projectService.updateProject(actor, projectId, patch);

      res.status(200).json({
        success: true,
        data: updated,
      });
    },

    async deleteProject(
      _req: Request,
      res: Response<ApiSuccessResponse<DeleteConfirmationPayload>>,
    ): Promise<void> {
      const actor = getAuthenticatedUser(res);
      const projectId = getValidatedParam(res, 'id');
      const result = await deps.projectService.deleteProject(actor, projectId);

      res.status(200).json({
        success: true,
        data: {
          id: result.projectId,
          deleted: result.deleted,
        },
        message: 'Project deleted successfully.',
      });
    },

    async transferOwnership(
      _req: Request,
      res: Response<ApiSuccessResponse<Project>>,
    ): Promise<void> {
      const actor = getAuthenticatedUser(res);
      const projectId = getValidatedParam(res, 'id');
      const payload = getValidatedBody<SanitizedTransferOwnershipPayload>(res);
      const transferred = await deps.projectOwnershipService.transferOwnership(
        actor,
        projectId,
        payload,
      );

      res.status(200).json({
        success: true,
        data: transferred,
        message: 'Project ownership transferred successfully.',
      });
    },
  };
}
