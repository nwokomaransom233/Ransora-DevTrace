import type { GlobalRole, UserPublic } from '@ransora/shared';
import type { NextFunction, Request, RequestHandler, Response } from 'express';

import { AppError } from '../errors/AppError.ts';
import {
  type AuditLogger,
  buildActorAuditFields,
  extractRequestAuditContext,
} from '../logging/auditLogger.ts';

export interface AuthorizeGlobalRoleOptions {
  readonly auditLogger?: AuditLogger;
  readonly event?: string;
  readonly targetType?: string;
}

/**
 * Global role guard checking the live database-authoritative user attached by
 * `requireAuth`, optionally emitting structured Pino denial audit records.
 * Does NOT grant implicit project ownership or membership.
 */
export function createRequireGlobalRole(
  allowedRoles: readonly GlobalRole[],
  options: AuthorizeGlobalRoleOptions = {},
): RequestHandler {
  if (allowedRoles.length === 0) {
    throw new Error('requireGlobalRole requires at least one allowed GlobalRole.');
  }

  return (req: Request, res: Response, next: NextFunction): void => {
    const authUser = res.locals.authUser as UserPublic | undefined;

    if (!authUser) {
      next(new AppError(401, 'UNAUTHORIZED', 'Authentication is required.'));
      return;
    }

    if (!allowedRoles.includes(authUser.role)) {
      if (options.auditLogger) {
        const actorFields = buildActorAuditFields(authUser);
        const requestContext = extractRequestAuditContext(req);
        options.auditLogger.logAdminEvent({
          event: options.event ?? 'rbac.global_role.denied',
          ...actorFields,
          targetType: options.targetType ?? 'route',
          targetId: req.originalUrl || req.path || null,
          previousValues: { role: authUser.role },
          newValues: { requiredRoles: [...allowedRoles] },
          outcome: 'denied',
          message: 'Global role authorization denied.',
          ...requestContext,
        });
      }

      next(
        new AppError(
          403,
          'FORBIDDEN',
          'You do not have permission to perform this administrative action.',
        ),
      );
      return;
    }

    next();
  };
}

/**
 * Global role guard checking the live database-authoritative user attached by
 * `requireAuth`. Does NOT grant implicit project ownership or membership.
 */
export function requireGlobalRole(
  ...allowedRoles: readonly GlobalRole[]
): RequestHandler {
  return createRequireGlobalRole(allowedRoles);
}
