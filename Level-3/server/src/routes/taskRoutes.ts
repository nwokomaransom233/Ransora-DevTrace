import {
  validateAssignTask,
  validateCreateTask,
  validatePatchTask,
  validateReplaceTask,
  validateTaskQuery,
  validateTaskSearchQuery,
  validateTaskSummaryQuery,
  validateUpdateTaskStatus,
} from '@ransora/shared';
import { type RequestHandler, Router } from 'express';

import type { TaskController } from '../controllers/taskController.ts';
import {
  validateBody,
  validateIntParam,
  validateQuery,
} from '../middleware/validateRequest.ts';

export interface TaskRouterDependencies {
  readonly taskController: TaskController;
  readonly requireAuth: RequestHandler;
  readonly apiRateLimiter: RequestHandler;
}

/**
 * Mounts `/api/tasks/*` endpoints with static `/summary` and `/search` routes
 * placed before `/:id`, uniform auth/rate-limiting, and shared DTO validation.
 */
export function createTaskRouter(deps: TaskRouterDependencies): Router {
  const router = Router();

  router.use(deps.apiRateLimiter, deps.requireAuth);

  router.get(
    '/summary',
    validateQuery(validateTaskSummaryQuery, 'Task summary query validation failed.'),
    deps.taskController.getTaskSummary,
  );

  router.get(
    '/search',
    validateQuery(validateTaskSearchQuery, 'Task search query validation failed.'),
    deps.taskController.searchTasks,
  );

  router.get(
    '/',
    validateQuery(validateTaskQuery, 'Task query validation failed.'),
    deps.taskController.listTasks,
  );

  router.post(
    '/',
    validateBody(validateCreateTask, 'Task creation payload validation failed.'),
    deps.taskController.createTask,
  );

  router.get('/:id', validateIntParam('id'), deps.taskController.getTaskById);

  router.put(
    '/:id',
    validateIntParam('id'),
    validateBody(validateReplaceTask, 'Task replacement payload validation failed.'),
    deps.taskController.replaceTask,
  );

  router.patch(
    '/:id',
    validateIntParam('id'),
    validateBody(validatePatchTask, 'Task update payload validation failed.'),
    deps.taskController.updateTask,
  );

  router.patch(
    '/:id/status',
    validateIntParam('id'),
    validateBody(validateUpdateTaskStatus, 'Task status payload validation failed.'),
    deps.taskController.changeTaskStatus,
  );

  router.patch(
    '/:id/assignee',
    validateIntParam('id'),
    validateBody(validateAssignTask, 'Task assignee payload validation failed.'),
    deps.taskController.assignTask,
  );

  router.delete('/:id', validateIntParam('id'), deps.taskController.deleteTask);

  return router;
}
