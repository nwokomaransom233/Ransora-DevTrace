import type {
  ApiSuccessResponse,
  AuthSessionPayload,
  ChangePasswordConfirmationPayload,
  LogoutAllConfirmationPayload,
  LogoutConfirmationPayload,
  SanitizedChangePasswordPayload,
  SanitizedLoginPayload,
  SanitizedRegisterPayload,
  UserPublic,
} from '@ransora/shared';
import type { Request, RequestHandler, Response } from 'express';

import type { NodeEnvironment } from '../config/env.ts';
import { getAuthenticatedUser } from '../middleware/authenticate.ts';
import { getValidatedBody } from '../middleware/validateRequest.ts';
import {
  clearRefreshCookie,
  extractRefreshTokenFromRequest,
  setRefreshCookie,
} from '../security/refreshToken.ts';
import type { AuthService } from '../services/authService.ts';

export interface AuthControllerDependencies {
  readonly authService: AuthService;
  readonly nodeEnv: NodeEnvironment;
  readonly refreshExpiresDays: number;
}

export interface AuthController {
  readonly register: RequestHandler;
  readonly login: RequestHandler;
  readonly refresh: RequestHandler;
  readonly logout: RequestHandler;
  readonly logoutAll: RequestHandler;
  readonly getMe: RequestHandler;
  readonly changePassword: RequestHandler;
}

function setAuthNoStoreHeader(res: Response): void {
  res.setHeader('Cache-Control', 'no-store');
}

function extractUserAgent(req: Request): string | undefined {
  const raw = req.get('user-agent')?.trim();
  return raw && raw.length > 0 ? raw.slice(0, 255) : undefined;
}

/**
 * HTTP controller for `/api/auth/*` endpoints, mapping validated DTOs and cookie
 * transport (`ransora_rt` HttpOnly cookie) onto `AuthService` with strict no-store caching.
 */
export function createAuthController(deps: AuthControllerDependencies): AuthController {
  const cookieConfig = {
    nodeEnv: deps.nodeEnv,
    refreshExpiresDays: deps.refreshExpiresDays,
  };

  return {
    async register(
      req: Request,
      res: Response<ApiSuccessResponse<AuthSessionPayload>>,
    ): Promise<void> {
      setAuthNoStoreHeader(res);
      const body = getValidatedBody<SanitizedRegisterPayload>(res);
      const userAgent = extractUserAgent(req);
      const result = await deps.authService.register(body, {
        ...(userAgent ? { userAgent } : {}),
      });

      setRefreshCookie(res, result.refreshToken, cookieConfig);
      res.status(201).json({
        success: true,
        data: result.session,
      });
    },

    async login(
      req: Request,
      res: Response<ApiSuccessResponse<AuthSessionPayload>>,
    ): Promise<void> {
      setAuthNoStoreHeader(res);
      const body = getValidatedBody<SanitizedLoginPayload>(res);
      const userAgent = extractUserAgent(req);
      const result = await deps.authService.login(body, {
        ...(userAgent ? { userAgent } : {}),
      });

      setRefreshCookie(res, result.refreshToken, cookieConfig);
      res.status(200).json({
        success: true,
        data: result.session,
      });
    },

    async refresh(
      req: Request,
      res: Response<ApiSuccessResponse<AuthSessionPayload>>,
    ): Promise<void> {
      setAuthNoStoreHeader(res);
      const rawRefreshToken = extractRefreshTokenFromRequest(req);
      const userAgent = extractUserAgent(req);

      try {
        const result = await deps.authService.refreshSession(rawRefreshToken, {
          ...(userAgent ? { userAgent } : {}),
        });

        setRefreshCookie(res, result.refreshToken, cookieConfig);
        res.status(200).json({
          success: true,
          data: result.session,
        });
      } catch (error: unknown) {
        clearRefreshCookie(res, deps.nodeEnv);
        throw error;
      }
    },

    async logout(
      req: Request,
      res: Response<ApiSuccessResponse<LogoutConfirmationPayload>>,
    ): Promise<void> {
      setAuthNoStoreHeader(res);
      const rawRefreshToken = extractRefreshTokenFromRequest(req);
      const payload = await deps.authService.logout(rawRefreshToken);
      clearRefreshCookie(res, deps.nodeEnv);

      res.status(200).json({
        success: true,
        data: payload,
      });
    },

    async logoutAll(
      _req: Request,
      res: Response<ApiSuccessResponse<LogoutAllConfirmationPayload>>,
    ): Promise<void> {
      setAuthNoStoreHeader(res);
      const authUser = getAuthenticatedUser(res);
      const payload = await deps.authService.logoutAll(authUser.id);
      clearRefreshCookie(res, deps.nodeEnv);

      res.status(200).json({
        success: true,
        data: payload,
      });
    },

    async getMe(
      _req: Request,
      res: Response<ApiSuccessResponse<UserPublic>>,
    ): Promise<void> {
      setAuthNoStoreHeader(res);
      const authUser = getAuthenticatedUser(res);
      const user = await deps.authService.getCurrentUser(authUser.id);

      res.status(200).json({
        success: true,
        data: user,
      });
    },

    async changePassword(
      _req: Request,
      res: Response<ApiSuccessResponse<ChangePasswordConfirmationPayload>>,
    ): Promise<void> {
      setAuthNoStoreHeader(res);
      const authUser = getAuthenticatedUser(res);
      const body = getValidatedBody<SanitizedChangePasswordPayload>(res);
      const payload = await deps.authService.changePassword(authUser.id, body);
      clearRefreshCookie(res, deps.nodeEnv);

      res.status(200).json({
        success: true,
        data: payload,
      });
    },
  };
}
