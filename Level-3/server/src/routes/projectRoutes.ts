import {
  validateCreateProject,
  validatePatchProject,
  validateProjectQuery,
  validateProjectSearchQuery,
  validateReplaceProject,
  validateTransferOwnership,
} from '@ransora/shared';
import { type RequestHandler, Router } from 'express';

import type { ProjectController } from '../controllers/projectController.ts';
import type { ProjectMemberController } from '../controllers/projectMemberController.ts';
import {
  validateBody,
  validateIntParam,
  validateQuery,
} from '../middleware/validateRequest.ts';
import { createProjectMemberRouter } from './projectMemberRoutes.ts';

export interface ProjectRouterDependencies {
  readonly projectController: ProjectController;
  readonly projectMemberController: ProjectMemberController;
  readonly requireAuth: RequestHandler;
  readonly apiRateLimiter: RequestHandler;
}

/**
 * Mounts `/api/projects/*`, nested `/api/projects/:id/members/*`, and
 * `/api/projects/:id/transfer-ownership` with uniform rate limiting,
 * database-authoritative authentication, and `@ransora/shared` validation.
 */
export function createProjectRouter(deps: ProjectRouterDependencies): Router {
  const router = Router();

  router.use(deps.apiRateLimiter, deps.requireAuth);

  router.get(
    '/',
    validateQuery(validateProjectQuery, 'Project query validation failed.'),
    deps.projectController.listProjects,
  );

  router.get(
    '/search',
    validateQuery(validateProjectSearchQuery, 'Project search query validation failed.'),
    deps.projectController.searchProjects,
  );

  router.post(
    '/',
    validateBody(validateCreateProject, 'Project creation payload validation failed.'),
    deps.projectController.createProject,
  );

  router.post(
    '/:id/transfer-ownership',
    validateIntParam('id'),
    validateBody(
      validateTransferOwnership,
      'Project ownership transfer payload validation failed.',
    ),
    deps.projectController.transferOwnership,
  );

  router.use(
    '/:id/members',
    validateIntParam('id'),
    createProjectMemberRouter({
      projectMemberController: deps.projectMemberController,
    }),
  );

  router.get('/:id', validateIntParam('id'), deps.projectController.getProjectById);

  router.put(
    '/:id',
    validateIntParam('id'),
    validateBody(
      validateReplaceProject,
      'Project replacement payload validation failed.',
    ),
    deps.projectController.replaceProject,
  );

  router.patch(
    '/:id',
    validateIntParam('id'),
    validateBody(validatePatchProject, 'Project update payload validation failed.'),
    deps.projectController.updateProject,
  );

  router.delete('/:id', validateIntParam('id'), deps.projectController.deleteProject);

  return router;
}
