import { Router } from 'express';

import type { HealthController } from '../controllers/healthController.ts';
import type { ProjectController } from '../controllers/projectController.ts';
import type { TaskController } from '../controllers/taskController.ts';
import { createProjectRouter } from './projectRoutes.ts';
import { createTaskRouter } from './taskRoutes.ts';

export interface ApiRouterControllers {
  healthController: HealthController;
  projectController: ProjectController;
  taskController: TaskController;
}

export function createApiRouter(controllers: ApiRouterControllers): Router {
  const apiRouter = Router();

  apiRouter.get('/health', controllers.healthController.getHealth);
  apiRouter.use('/projects', createProjectRouter(controllers.projectController));
  apiRouter.use('/tasks', createTaskRouter(controllers.taskController));

  return apiRouter;
}
