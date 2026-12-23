import {
  validateAdminUsersQuery,
  validateUpdateUserRoleInput,
  validateUpdateUserStatusInput,
} from '@ransora/shared';
import { type RequestHandler, Router } from 'express';

import type { AdminController } from '../controllers/adminController.ts';
import type { AuditLogger } from '../logging/auditLogger.ts';
import { createRequireGlobalRole } from '../middleware/authorize.ts';
import {
  validateBody,
  validateIntParam,
  validateQuery,
} from '../middleware/validateRequest.ts';

export interface AdminRouterDependencies {
  readonly adminController: AdminController;
  readonly requireAuth: RequestHandler;
  readonly apiRateLimiter: RequestHandler;
  readonly auditLogger: AuditLogger;
}

/**
 * Mounts `/api/admin/*` governance endpoints strictly restricted to the single
 * active `super_admin` account, enforcing DB-authoritative role checks and
 * emitting structured Pino audit events on allowed and denied operations.
 */
export function createAdminRouter(deps: AdminRouterDependencies): Router {
  const router = Router();

  router.get(
    '/users',
    deps.apiRateLimiter,
    deps.requireAuth,
    createRequireGlobalRole(['super_admin'], {
      auditLogger: deps.auditLogger,
      event: 'admin.users.list',
      targetType: 'user_directory',
    }),
    validateQuery(validateAdminUsersQuery, 'Admin user query validation failed.'),
    deps.adminController.listUsers,
  );

  router.patch(
    '/users/:userId/role',
    deps.apiRateLimiter,
    deps.requireAuth,
    createRequireGlobalRole(['super_admin'], {
      auditLogger: deps.auditLogger,
      event: 'admin.user_role.update',
      targetType: 'user',
    }),
    validateIntParam('userId'),
    validateBody(
      validateUpdateUserRoleInput,
      'User role update payload validation failed.',
    ),
    deps.adminController.updateUserRole,
  );

  router.patch(
    '/users/:userId/status',
    deps.apiRateLimiter,
    deps.requireAuth,
    createRequireGlobalRole(['super_admin', 'admin'], {
      auditLogger: deps.auditLogger,
      event: 'admin.user_status.update',
      targetType: 'user',
    }),
    validateIntParam('userId'),
    validateBody(
      validateUpdateUserStatusInput,
      'User active status payload validation failed.',
    ),
    deps.adminController.updateUserStatus,
  );

  return router;
}
