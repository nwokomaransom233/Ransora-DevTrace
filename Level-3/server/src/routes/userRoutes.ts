import { validateUpdateProfileNameInput, validateUserSearchQuery } from '@ransora/shared';
import { type RequestHandler, Router } from 'express';

import type { UserController } from '../controllers/userController.ts';
import { validateBody, validateQuery } from '../middleware/validateRequest.ts';

export interface UserRouterDependencies {
  readonly userController: UserController;
  readonly requireAuth: RequestHandler;
  readonly apiRateLimiter: RequestHandler;
}

/**
 * Authenticated `/api/users/*` collaborator lookup and profile display-name router.
 */
export function createUserRouter(deps: UserRouterDependencies): Router {
  const router = Router();

  router.use(deps.apiRateLimiter, deps.requireAuth);

  router.get(
    '/search',
    validateQuery(validateUserSearchQuery, 'User search query validation failed.'),
    deps.userController.searchCollaborators,
  );

  router.patch(
    '/me',
    validateBody(
      validateUpdateProfileNameInput,
      'Profile update payload validation failed.',
    ),
    deps.userController.updateProfileName,
  );

  return router;
}
