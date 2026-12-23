import {
  type ApiErrorCode,
  type ClientToServerEvents,
  isPlainObject,
  type ServerToClientEvents,
} from '@ransora/shared';
import type { ExtendedError, Socket } from 'socket.io';

import { AppError } from '../errors/AppError.ts';
import type { AppLogger } from '../logging/logger.ts';
import type { UserRepository } from '../repositories/userRepository.ts';
import type { AccessTokenService } from '../security/jwt.ts';
import type { AuthenticatedSocketData } from './realtimeTypes.ts';
import { deriveAuthenticatedUserRoom } from './userRooms.ts';

const FORBIDDEN_QUERY_TOKEN_PARAMS = [
  'token',
  'access_token',
  'accesstoken',
  'jwt',
  'auth',
  'bearer',
] as const;

export interface SocketAuthMiddlewareDependencies {
  readonly accessTokenService: AccessTokenService;
  readonly userRepository: Pick<UserRepository, 'findById'>;
  readonly logger: AppLogger;
}

export interface HandshakeAuthError extends ExtendedError {
  data?: {
    readonly code: ApiErrorCode;
    readonly message: string;
  };
}

function createHandshakeAuthError(
  code: ApiErrorCode,
  message: string,
): HandshakeAuthError {
  const err = new Error(message) as HandshakeAuthError;
  err.data = { code, message };
  return err;
}

function hasForbiddenQueryToken(query: Record<string, unknown>): boolean {
  const loweredKeys = Object.keys(query).map((key) => key.trim().toLowerCase());
  return FORBIDDEN_QUERY_TOKEN_PARAMS.some((forbiddenKey) =>
    loweredKeys.includes(forbiddenKey),
  );
}

/**
 * Authenticates Socket.IO handshakes strictly from `socket.handshake.auth.token`:
 * - Rejects JWT tokens supplied in URL query parameters (`TOKEN_INVALID`)
 * - Verifies HS256 JWT signature, `type === 'access'`, `sub`, `jti`, and expiry
 * - Queries PostgreSQL `users` via `userRepository.findById()` so deleted/disabled
 *   accounts are rejected and live DB `role` supersedes stale JWT claims
 * - Derives `socket.data.room` exclusively server-side (`user:<id>`)
 * - Never logs raw JWTs, secrets, or sensitive headers
 */
export function createSocketAuthMiddleware(
  deps: SocketAuthMiddlewareDependencies,
): (
  socket: Socket<
    ClientToServerEvents,
    ServerToClientEvents,
    Record<string, never>,
    AuthenticatedSocketData
  >,
  next: (err?: ExtendedError) => void,
) => void {
  return (socket, next) => {
    void (async () => {
      if (hasForbiddenQueryToken(socket.handshake.query)) {
        deps.logger.warn(
          { securityEvent: 'socket.auth.query_token_rejected', socketId: socket.id },
          'Rejected Socket.IO connection attempting URL query authentication.',
        );
        next(
          createHandshakeAuthError(
            'TOKEN_INVALID',
            'Access tokens must be provided in handshake auth, not URL query parameters.',
          ),
        );
        return;
      }

      const rawAuth: unknown = socket.handshake.auth;
      const rawToken =
        isPlainObject(rawAuth) && typeof rawAuth.token === 'string'
          ? rawAuth.token.trim()
          : '';

      if (rawToken.length === 0) {
        next(createHandshakeAuthError('UNAUTHORIZED', 'Access token is required.'));
        return;
      }

      let claims: ReturnType<AccessTokenService['verifyAccessToken']>;
      try {
        claims = deps.accessTokenService.verifyAccessToken(rawToken);
      } catch (error: unknown) {
        const code: ApiErrorCode =
          error instanceof AppError ? error.code : 'TOKEN_INVALID';
        const message =
          error instanceof AppError ? error.message : 'Invalid authentication token.';
        deps.logger.warn(
          { securityEvent: 'socket.auth.token_rejected', code, socketId: socket.id },
          'Rejected Socket.IO handshake with invalid or expired access token.',
        );
        next(createHandshakeAuthError(code, message));
        return;
      }

      const dbUser = await deps.userRepository.findById(claims.userId);
      if (!dbUser) {
        deps.logger.warn(
          {
            securityEvent: 'socket.auth.user_missing',
            userId: claims.userId,
            socketId: socket.id,
          },
          'Rejected Socket.IO handshake for nonexistent user account.',
        );
        next(
          createHandshakeAuthError(
            'TOKEN_INVALID',
            'Authenticated user account no longer exists.',
          ),
        );
        return;
      }

      if (!dbUser.isActive) {
        deps.logger.warn(
          {
            securityEvent: 'socket.auth.account_disabled',
            userId: dbUser.id,
            socketId: socket.id,
          },
          'Rejected Socket.IO handshake for disabled user account.',
        );
        next(
          createHandshakeAuthError(
            'ACCOUNT_DISABLED',
            'This user account has been disabled.',
          ),
        );
        return;
      }

      socket.data.user = dbUser;
      socket.data.room = deriveAuthenticatedUserRoom(dbUser);
      socket.data.jwtId = claims.jwtId;
      socket.data.expiresAtMs = claims.expiresAt * 1000;

      next();
    })().catch((error: unknown) => {
      const errorName = error instanceof Error ? error.name : 'UnknownError';
      deps.logger.error(
        { securityEvent: 'socket.auth.internal_error', errorName, socketId: socket.id },
        'Unexpected error during Socket.IO authentication middleware.',
      );
      next(
        createHandshakeAuthError(
          'INTERNAL_SERVER_ERROR',
          'Authentication service unavailable.',
        ),
      );
    });
  };
}
