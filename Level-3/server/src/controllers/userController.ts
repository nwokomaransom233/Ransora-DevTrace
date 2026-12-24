import type {
  ApiSuccessResponse,
  CollectionMeta,
  SanitizedUpdateProfileNamePayload,
  UserPublic,
  UserSearchQueryParams,
  UserSummary,
} from '@ransora/shared';
import type { Request, RequestHandler, Response } from 'express';

import { getAuthenticatedUser } from '../middleware/authenticate.ts';
import { getValidatedBody, getValidatedQuery } from '../middleware/validateRequest.ts';
import type { UserService } from '../services/userService.ts';

export interface UserControllerDependencies {
  readonly userService: UserService;
}

export interface UserController {
  readonly searchCollaborators: RequestHandler;
  readonly updateProfileName: RequestHandler;
}

/**
 * Thin HTTP controller for `/api/users/*` authenticated collaborator lookup and
 * self-service display-name updates.
 */
export function createUserController(deps: UserControllerDependencies): UserController {
  return {
    async searchCollaborators(
      _req: Request,
      res: Response<ApiSuccessResponse<UserSummary[], CollectionMeta>>,
    ): Promise<void> {
      const actor = getAuthenticatedUser(res);
      const query = getValidatedQuery<UserSearchQueryParams>(res);
      const users = await deps.userService.searchCollaborators(actor, query);

      res.status(200).json({
        success: true,
        data: users,
        meta: { count: users.length },
      });
    },

    async updateProfileName(
      _req: Request,
      res: Response<ApiSuccessResponse<UserPublic>>,
    ): Promise<void> {
      const actor = getAuthenticatedUser(res);
      const body = getValidatedBody<SanitizedUpdateProfileNamePayload>(res);
      const updated = await deps.userService.updateProfileName(actor, body.name);

      res.status(200).json({
        success: true,
        data: updated,
      });
    },
  };
}
