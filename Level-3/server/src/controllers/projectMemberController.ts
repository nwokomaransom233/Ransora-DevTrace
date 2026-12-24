import type {
  ApiSuccessResponse,
  CollectionMeta,
  ProjectMember,
  ProjectMembershipSummary,
  RemoveProjectMemberConfirmationPayload,
  SanitizedAddProjectMemberPayload,
  SanitizedUpdateProjectMemberRolePayload,
} from '@ransora/shared';
import type { Request, RequestHandler, Response } from 'express';

import { getAuthenticatedUser } from '../middleware/authenticate.ts';
import { getValidatedBody, getValidatedParam } from '../middleware/validateRequest.ts';
import type { ProjectMembershipService } from '../services/projectMembershipService.ts';

export interface ProjectMemberControllerDependencies {
  readonly projectMembershipService: ProjectMembershipService;
}

export interface ProjectMemberController {
  readonly listMembers: RequestHandler;
  readonly getMyMembership: RequestHandler;
  readonly addMember: RequestHandler;
  readonly updateMemberRole: RequestHandler;
  readonly removeMember: RequestHandler;
}

/**
 * Thin HTTP controller for `/api/projects/:id/members/*` endpoints delegating
 * membership management and owner-only guards to `ProjectMembershipService`.
 */
export function createProjectMemberController(
  deps: ProjectMemberControllerDependencies,
): ProjectMemberController {
  return {
    async listMembers(
      _req: Request,
      res: Response<ApiSuccessResponse<ProjectMember[], CollectionMeta>>,
    ): Promise<void> {
      const actor = getAuthenticatedUser(res);
      const projectId = getValidatedParam(res, 'id');
      const members = await deps.projectMembershipService.listMembers(actor, projectId);

      res.status(200).json({
        success: true,
        data: members,
        meta: { count: members.length },
      });
    },

    async getMyMembership(
      _req: Request,
      res: Response<ApiSuccessResponse<ProjectMembershipSummary>>,
    ): Promise<void> {
      const actor = getAuthenticatedUser(res);
      const projectId = getValidatedParam(res, 'id');
      const membership = await deps.projectMembershipService.getMyMembership(
        actor,
        projectId,
      );

      res.status(200).json({
        success: true,
        data: membership,
      });
    },

    async addMember(
      _req: Request,
      res: Response<ApiSuccessResponse<ProjectMember>>,
    ): Promise<void> {
      const actor = getAuthenticatedUser(res);
      const projectId = getValidatedParam(res, 'id');
      const payload = getValidatedBody<SanitizedAddProjectMemberPayload>(res);
      const added = await deps.projectMembershipService.addMember(
        actor,
        projectId,
        payload,
      );

      res.status(201).json({
        success: true,
        data: added,
      });
    },

    async updateMemberRole(
      _req: Request,
      res: Response<ApiSuccessResponse<ProjectMember>>,
    ): Promise<void> {
      const actor = getAuthenticatedUser(res);
      const projectId = getValidatedParam(res, 'id');
      const targetUserId = getValidatedParam(res, 'userId');
      const payload = getValidatedBody<SanitizedUpdateProjectMemberRolePayload>(res);
      const updated = await deps.projectMembershipService.updateMemberRole(
        actor,
        projectId,
        targetUserId,
        payload,
      );

      res.status(200).json({
        success: true,
        data: updated,
      });
    },

    async removeMember(
      _req: Request,
      res: Response<ApiSuccessResponse<RemoveProjectMemberConfirmationPayload>>,
    ): Promise<void> {
      const actor = getAuthenticatedUser(res);
      const projectId = getValidatedParam(res, 'id');
      const targetUserId = getValidatedParam(res, 'userId');
      const confirmation = await deps.projectMembershipService.removeMember(
        actor,
        projectId,
        targetUserId,
      );

      res.status(200).json({
        success: true,
        data: confirmation,
        message: 'Project member removed successfully.',
      });
    },
  };
}
