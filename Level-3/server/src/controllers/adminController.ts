import type {
  AdminUsersQueryParams,
  ApiSuccessResponse,
  PaginationMeta,
  SanitizedUpdateUserRolePayload,
  SanitizedUpdateUserStatusPayload,
  UserPublic,
} from '@ransora/shared';
import type { Request, RequestHandler, Response } from 'express';

import { extractRequestAuditContext } from '../logging/auditLogger.ts';
import { getAuthenticatedUser } from '../middleware/authenticate.ts';
import {
  getValidatedBody,
  getValidatedParam,
  getValidatedQuery,
} from '../middleware/validateRequest.ts';
import type { AdminGovernanceService } from '../services/adminGovernanceService.ts';

export interface AdminControllerDependencies {
  readonly adminGovernanceService: AdminGovernanceService;
}

export interface AdminController {
  readonly listUsers: RequestHandler;
  readonly updateUserRole: RequestHandler;
  readonly updateUserStatus: RequestHandler;
}

/**
 * HTTP controller for Super Administrator governance endpoints under `/api/admin/*`.
 */
export function createAdminController(
  deps: AdminControllerDependencies,
): AdminController {
  return {
    async listUsers(
      req: Request,
      res: Response<ApiSuccessResponse<UserPublic[], PaginationMeta>>,
    ): Promise<void> {
      res.setHeader('Cache-Control', 'no-store');
      const actor = getAuthenticatedUser(res);
      const query = getValidatedQuery<AdminUsersQueryParams>(res);
      const requestContext = extractRequestAuditContext(req);

      const result = await deps.adminGovernanceService.listUsers(
        actor,
        query,
        requestContext,
      );

      res.status(200).json({
        success: true,
        data: result.items,
        meta: result.meta,
      });
    },

    async updateUserRole(
      req: Request,
      res: Response<ApiSuccessResponse<UserPublic>>,
    ): Promise<void> {
      res.setHeader('Cache-Control', 'no-store');
      const actor = getAuthenticatedUser(res);
      const targetUserId = getValidatedParam(res, 'userId');
      const body = getValidatedBody<SanitizedUpdateUserRolePayload>(res);
      const requestContext = extractRequestAuditContext(req);

      const updatedUser = await deps.adminGovernanceService.updateUserRole(
        actor,
        targetUserId,
        body,
        requestContext,
      );

      res.status(200).json({
        success: true,
        data: updatedUser,
      });
    },

    async updateUserStatus(
      req: Request,
      res: Response<ApiSuccessResponse<UserPublic>>,
    ): Promise<void> {
      res.setHeader('Cache-Control', 'no-store');
      const actor = getAuthenticatedUser(res);
      const targetUserId = getValidatedParam(res, 'userId');
      const body = getValidatedBody<SanitizedUpdateUserStatusPayload>(res);
      const requestContext = extractRequestAuditContext(req);

      const updatedUser = await deps.adminGovernanceService.updateUserActiveStatus(
        actor,
        targetUserId,
        body.isActive,
        requestContext,
      );

      res.status(200).json({
        success: true,
        data: updatedUser,
      });
    },
  };
}
