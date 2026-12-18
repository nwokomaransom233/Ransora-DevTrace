import { Router } from 'express';

import type { TaskController } from '../controllers/taskController.ts';
import { validateIdParam } from '../middleware/validateParams.ts';
import {
  validateCreateTaskMiddleware,
  validatePatchTaskMiddleware,
  validateReplaceTaskMiddleware,
  validateTaskQueryMiddleware,
  validateTaskSummaryQueryMiddleware,
} from '../middleware/validateTask.ts';

export function createTaskRouter(taskController: TaskController): Router {
  const router = Router();

  // Mount /summary strictly before /:id so "summary" is never treated as an :id parameter
  router.get(
    '/summary',
    validateTaskSummaryQueryMiddleware,
    taskController.getTaskSummary,
  );
  router.get('/', validateTaskQueryMiddleware, taskController.listTasks);
  router.get('/:id', validateIdParam('id'), taskController.getTaskById);
  router.post('/', validateCreateTaskMiddleware, taskController.createTask);
  router.put(
    '/:id',
    validateIdParam('id'),
    validateReplaceTaskMiddleware,
    taskController.replaceTask,
  );
  router.patch(
    '/:id',
    validateIdParam('id'),
    validatePatchTaskMiddleware,
    taskController.updateTask,
  );
  router.delete('/:id', validateIdParam('id'), taskController.deleteTask);

  return router;
}
