import {
  validateChangePasswordInput,
  validateLoginInput,
  validateRegisterInput,
} from '@ransora/shared';
import { type RequestHandler, Router } from 'express';

import type { AuthController } from '../controllers/authController.ts';
import { validateBody } from '../middleware/validateRequest.ts';

export interface AuthRouterDependencies {
  readonly authController: AuthController;
  readonly requireAuth: RequestHandler;
  readonly authRateLimiter: RequestHandler;
  readonly apiRateLimiter: RequestHandler;
  readonly csrfOriginGuard: RequestHandler;
}

/**
 * Mounts `/api/auth/*` endpoints with targeted rate limiting, CSRF Origin/Referer
 * validation on cookie-authenticated endpoints, request DTO validation, and JWT auth.
 */
export function createAuthRouter(deps: AuthRouterDependencies): Router {
  const router = Router();

  router.post(
    '/register',
    deps.authRateLimiter,
    validateBody(validateRegisterInput, 'Registration payload validation failed.'),
    deps.authController.register,
  );

  router.post(
    '/login',
    deps.authRateLimiter,
    validateBody(validateLoginInput, 'Login payload validation failed.'),
    deps.authController.login,
  );

  router.post(
    '/refresh',
    deps.authRateLimiter,
    deps.csrfOriginGuard,
    deps.authController.refresh,
  );

  router.post(
    '/logout',
    deps.apiRateLimiter,
    deps.csrfOriginGuard,
    deps.authController.logout,
  );

  router.post(
    '/logout-all',
    deps.apiRateLimiter,
    deps.requireAuth,
    deps.authController.logoutAll,
  );

  router.get('/me', deps.apiRateLimiter, deps.requireAuth, deps.authController.getMe);

  router.post(
    '/change-password',
    deps.authRateLimiter,
    deps.requireAuth,
    validateBody(
      validateChangePasswordInput,
      'Change password payload validation failed.',
    ),
    deps.authController.changePassword,
  );

  return router;
}
