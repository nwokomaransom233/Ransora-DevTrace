import {
  validateAddProjectMember,
  validateUpdateProjectMemberRole,
} from '@ransora/shared';
import { Router } from 'express';

import type { ProjectMemberController } from '../controllers/projectMemberController.ts';
import { validateBody, validateIntParam } from '../middleware/validateRequest.ts';

export interface ProjectMemberRouterDependencies {
  readonly projectMemberController: ProjectMemberController;
}

/**
 * Nested Express 5 router for `/api/projects/:id/members/*`.
 * Relies on parent `projectRoutes` enforcing `apiRateLimiter`, `requireAuth`,
 * and `validateIntParam('id')`.
 */
export function createProjectMemberRouter(deps: ProjectMemberRouterDependencies): Router {
  const router = Router({ mergeParams: true });

  router.get('/', deps.projectMemberController.listMembers);
  router.get('/me', deps.projectMemberController.getMyMembership);

  router.post(
    '/',
    validateBody(validateAddProjectMember, 'Project member payload validation failed.'),
    deps.projectMemberController.addMember,
  );

  router.patch(
    '/:userId',
    validateIntParam('userId'),
    validateBody(
      validateUpdateProjectMemberRole,
      'Member role update payload validation failed.',
    ),
    deps.projectMemberController.updateMemberRole,
  );

  router.delete(
    '/:userId',
    validateIntParam('userId'),
    deps.projectMemberController.removeMember,
  );

  return router;
}
