import type { UserPublic } from '@ransora/shared';
import type { NextFunction, Request, RequestHandler, Response } from 'express';

import { AppError } from '../errors/AppError.ts';
import type { UserRepository } from '../repositories/userRepository.ts';
import type { AccessTokenService } from '../security/jwt.ts';

export interface RequireAuthDependencies {
  readonly accessTokenService: AccessTokenService;
  readonly userRepository: Pick<UserRepository, 'findById'>;
}

function extractBearerToken(authorizationHeader: string | undefined): string | null {
  if (typeof authorizationHeader !== 'string') {
    return null;
  }

  const trimmed = authorizationHeader.trim();
  if (trimmed.length === 0) {
    return null;
  }

  const match = /^Bearer\s+(\S+)$/.exec(trimmed);
  if (!match || !match[1]) {
    return null;
  }

  return match[1];
}

/**
 * Verifies the Bearer JWT access token, loads the live database user record so
 * DB `role` and `isActive` strictly supersede JWT claims, and attaches `UserPublic`
 * to `res.locals.authUser`.
 */
export function createRequireAuth(deps: RequireAuthDependencies): RequestHandler {
  return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    const rawHeader = req.get('authorization');
    const token = extractBearerToken(rawHeader);

    if (token === null) {
      throw new AppError(401, 'UNAUTHORIZED', 'Bearer access token is required.');
    }

    const claims = deps.accessTokenService.verifyAccessToken(token);
    const currentUser = await deps.userRepository.findById(claims.userId);

    if (!currentUser) {
      throw new AppError(
        401,
        'TOKEN_INVALID',
        'Authenticated user account no longer exists.',
      );
    }

    if (!currentUser.isActive) {
      throw new AppError(403, 'ACCOUNT_DISABLED', 'This user account has been disabled.');
    }

    res.locals.authUser = currentUser;
    next();
  };
}

export function getAuthenticatedUser(res: Response): UserPublic {
  const user: unknown = res.locals.authUser;
  if (
    typeof user !== 'object' ||
    user === null ||
    typeof (user as UserPublic).id !== 'number'
  ) {
    throw new AppError(401, 'UNAUTHORIZED', 'Authentication is required.');
  }
  return user as UserPublic;
}
