import { randomUUID } from 'node:crypto';

import {
  type GlobalRole,
  isGlobalRole,
  isPlainObject,
  parsePositiveIntParam,
} from '@ransora/shared';
import jwt from 'jsonwebtoken';

import { assertValidJwtSecret } from '../config/env.ts';
import { AppError } from '../errors/AppError.ts';

export const ACCESS_TOKEN_ALGORITHM = 'HS256' as const;
export const DEFAULT_ACCESS_TOKEN_TTL_SECONDS = 900;

export interface AccessTokenConfig {
  readonly accessSecret: string;
  readonly expiresInSeconds?: number;
}

export interface IssueAccessTokenInput {
  readonly userId: number;
  /** Informational only; DB remains authoritative on every protected request. */
  readonly role: GlobalRole;
}

export interface IssuedAccessToken {
  readonly token: string;
  readonly expiresInSeconds: number;
  readonly jwtId: string;
}

export interface VerifiedAccessTokenClaims {
  readonly userId: number;
  readonly jwtId: string;
  /** Informational claim only — NEVER trust blindly for RBAC without DB lookup. */
  readonly informationalRole?: GlobalRole;
  readonly issuedAt: number;
  readonly expiresAt: number;
}

export interface AccessTokenService {
  signAccessToken(input: IssueAccessTokenInput): IssuedAccessToken;
  verifyAccessToken(rawToken: string): VerifiedAccessTokenClaims;
}

/**
 * Creates a stateless HS256 JWT access-token service bound to an explicitly
 * validated >=32-character secret with zero silent fallback secrets.
 */
export function createAccessTokenService(config: AccessTokenConfig): AccessTokenService {
  const validatedSecret = assertValidJwtSecret(config.accessSecret, 'JWT_ACCESS_SECRET');
  const expiresInSeconds = config.expiresInSeconds ?? DEFAULT_ACCESS_TOKEN_TTL_SECONDS;

  if (!Number.isInteger(expiresInSeconds) || expiresInSeconds < 1) {
    throw new Error('Access token expiresInSeconds must be a positive integer.');
  }

  return {
    signAccessToken(input: IssueAccessTokenInput): IssuedAccessToken {
      if (!Number.isSafeInteger(input.userId) || input.userId < 1) {
        throw new Error('Cannot sign access token without a positive userId.');
      }

      const jwtId = randomUUID();
      const token = jwt.sign(
        {
          role: input.role,
          type: 'access',
        },
        validatedSecret,
        {
          algorithm: ACCESS_TOKEN_ALGORITHM,
          subject: String(input.userId),
          jwtid: jwtId,
          expiresIn: expiresInSeconds,
        },
      );

      return {
        token,
        expiresInSeconds,
        jwtId,
      };
    },

    verifyAccessToken(rawToken: string): VerifiedAccessTokenClaims {
      const trimmed = typeof rawToken === 'string' ? rawToken.trim() : '';
      if (trimmed.length === 0) {
        throw new AppError(401, 'TOKEN_INVALID', 'Invalid authentication token.');
      }

      let decoded: unknown;
      try {
        decoded = jwt.verify(trimmed, validatedSecret, {
          algorithms: [ACCESS_TOKEN_ALGORITHM],
          complete: false,
        });
      } catch (error: unknown) {
        if (error instanceof jwt.TokenExpiredError) {
          throw new AppError(401, 'TOKEN_EXPIRED', 'Access token has expired.');
        }
        throw new AppError(401, 'TOKEN_INVALID', 'Invalid authentication token.');
      }

      if (!isPlainObject(decoded)) {
        throw new AppError(401, 'TOKEN_INVALID', 'Invalid authentication token.');
      }

      if (decoded.type !== 'access') {
        throw new AppError(401, 'TOKEN_INVALID', 'Invalid authentication token.');
      }

      if (typeof decoded.sub !== 'string') {
        throw new AppError(401, 'TOKEN_INVALID', 'Invalid authentication token.');
      }

      const userId = parsePositiveIntParam(decoded.sub);
      if (userId === null) {
        throw new AppError(401, 'TOKEN_INVALID', 'Invalid authentication token.');
      }

      if (typeof decoded.jti !== 'string' || decoded.jti.trim().length === 0) {
        throw new AppError(401, 'TOKEN_INVALID', 'Invalid authentication token.');
      }

      if (typeof decoded.iat !== 'number' || typeof decoded.exp !== 'number') {
        throw new AppError(401, 'TOKEN_INVALID', 'Invalid authentication token.');
      }

      return {
        userId,
        jwtId: decoded.jti,
        ...(isGlobalRole(decoded.role) ? { informationalRole: decoded.role } : {}),
        issuedAt: decoded.iat,
        expiresAt: decoded.exp,
      };
    },
  };
}
