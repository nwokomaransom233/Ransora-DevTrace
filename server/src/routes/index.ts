import { type RequestHandler, Router } from 'express';

import type { AdminController } from '../controllers/adminController.ts';
import type { AuthController } from '../controllers/authController.ts';
import type { HealthController } from '../controllers/healthController.ts';
import type { NotificationController } from '../controllers/notificationController.ts';
import type { ProjectController } from '../controllers/projectController.ts';
import type { ProjectMemberController } from '../controllers/projectMemberController.ts';
import type { TaskController } from '../controllers/taskController.ts';
import type { UserController } from '../controllers/userController.ts';
import type { AuditLogger } from '../logging/auditLogger.ts';
import { createAdminRouter } from './adminRoutes.ts';
import { createAuthRouter } from './authRoutes.ts';
import { createHealthRouter } from './healthRoutes.ts';
import { createNotificationRouter } from './notificationRoutes.ts';
import { createProjectRouter } from './projectRoutes.ts';
import { createTaskRouter } from './taskRoutes.ts';
import { createUserRouter } from './userRoutes.ts';

export interface ApiRouterDependencies {
  readonly controllers: {
    readonly healthController: HealthController;
    readonly authController: AuthController;
    readonly userController: UserController;
    readonly projectController: ProjectController;
    readonly projectMemberController: ProjectMemberController;
    readonly taskController: TaskController;
    readonly notificationController: NotificationController;
    readonly adminController: AdminController;
  };
  readonly requireAuth: RequestHandler;
  readonly authRateLimiter: RequestHandler;
  readonly apiRateLimiter: RequestHandler;
  readonly csrfOriginGuard: RequestHandler;
  readonly auditLogger: AuditLogger;
}

/**
 * Top-level `/api` router applying `Cache-Control: no-store` across all private
 * and operational endpoints and delegating to modular domain routers.
 */
export function createApiRouter(deps: ApiRouterDependencies): Router {
  const apiRouter = Router();

  apiRouter.use((_req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    next();
  });

  apiRouter.use(
    '/health',
    createHealthRouter({
      healthController: deps.controllers.healthController,
    }),
  );

  apiRouter.use(
    '/auth',
    createAuthRouter({
      authController: deps.controllers.authController,
      requireAuth: deps.requireAuth,
      authRateLimiter: deps.authRateLimiter,
      apiRateLimiter: deps.apiRateLimiter,
      csrfOriginGuard: deps.csrfOriginGuard,
    }),
  );

  apiRouter.use(
    '/users',
    createUserRouter({
      userController: deps.controllers.userController,
      requireAuth: deps.requireAuth,
      apiRateLimiter: deps.apiRateLimiter,
    }),
  );

  apiRouter.use(
    '/projects',
    createProjectRouter({
      projectController: deps.controllers.projectController,
      projectMemberController: deps.controllers.projectMemberController,
      requireAuth: deps.requireAuth,
      apiRateLimiter: deps.apiRateLimiter,
    }),
  );

  apiRouter.use(
    '/tasks',
    createTaskRouter({
      taskController: deps.controllers.taskController,
      requireAuth: deps.requireAuth,
      apiRateLimiter: deps.apiRateLimiter,
    }),
  );

  apiRouter.use(
    '/notifications',
    createNotificationRouter({
      notificationController: deps.controllers.notificationController,
      requireAuth: deps.requireAuth,
      apiRateLimiter: deps.apiRateLimiter,
    }),
  );

  apiRouter.use(
    '/admin',
    createAdminRouter({
      adminController: deps.controllers.adminController,
      requireAuth: deps.requireAuth,
      apiRateLimiter: deps.apiRateLimiter,
      auditLogger: deps.auditLogger,
    }),
  );

  return apiRouter;
}
