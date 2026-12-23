import { validateNotificationQuery } from '@ransora/shared';
import { type RequestHandler, Router } from 'express';

import type { NotificationController } from '../controllers/notificationController.ts';
import { validateIntParam, validateQuery } from '../middleware/validateRequest.ts';

export interface NotificationRouterDependencies {
  readonly notificationController: NotificationController;
  readonly requireAuth: RequestHandler;
  readonly apiRateLimiter: RequestHandler;
}

/**
 * Mounts recipient-isolated `/api/notifications/*` endpoints with static paths
 * (`/unread-count`, `/read-all`) ordered ahead of parameter routes.
 */
export function createNotificationRouter(deps: NotificationRouterDependencies): Router {
  const router = Router();

  router.use(deps.apiRateLimiter, deps.requireAuth);

  router.get('/unread-count', deps.notificationController.getUnreadCount);
  router.post('/read-all', deps.notificationController.markAllAsRead);

  router.get(
    '/',
    validateQuery(validateNotificationQuery, 'Notification query validation failed.'),
    deps.notificationController.listNotifications,
  );

  router.get(
    '/:id',
    validateIntParam('id'),
    deps.notificationController.getNotificationById,
  );

  router.patch(
    '/:id/read',
    validateIntParam('id'),
    deps.notificationController.markAsRead,
  );

  return router;
}
