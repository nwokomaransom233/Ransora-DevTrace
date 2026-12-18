import { Router } from 'express';

import type { ProjectController } from '../controllers/projectController.ts';
import { validateIdParam } from '../middleware/validateParams.ts';
import {
  validateCreateProjectMiddleware,
  validatePatchProjectMiddleware,
  validateProjectQueryMiddleware,
  validateReplaceProjectMiddleware,
} from '../middleware/validateProject.ts';

export function createProjectRouter(projectController: ProjectController): Router {
  const router = Router();

  router.get('/', validateProjectQueryMiddleware, projectController.listProjects);
  router.get('/:id', validateIdParam('id'), projectController.getProjectById);
  router.post('/', validateCreateProjectMiddleware, projectController.createProject);
  router.put(
    '/:id',
    validateIdParam('id'),
    validateReplaceProjectMiddleware,
    projectController.replaceProject,
  );
  router.patch(
    '/:id',
    validateIdParam('id'),
    validatePatchProjectMiddleware,
    projectController.updateProject,
  );
  router.delete('/:id', validateIdParam('id'), projectController.deleteProject);

  return router;
}
