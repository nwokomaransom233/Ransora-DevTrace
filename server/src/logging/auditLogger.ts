import {
  isPlainObject,
  SENSITIVE_INTERNAL_USER_FIELDS,
  type UserPublic,
} from '@ransora/shared';
import type { Request } from 'express';

import type { AppLogger } from './logger.ts';

export type AuditOutcome = 'allowed' | 'denied';

export interface AuditEventInput {
  readonly event: string;
  readonly actorAdminId: number | null;
  readonly actorEmail: string | null;
  readonly targetType: string;
  readonly targetId: string | number | null;
  readonly previousValues?: Record<string, unknown> | null;
  readonly newValues?: Record<string, unknown> | null;
  readonly outcome: AuditOutcome;
  readonly requestId: string;
  readonly ipAddress: string;
  readonly userAgent: string;
  readonly message?: string;
}

export interface AuditLogPayload {
  readonly audit: true;
  readonly event: string;
  readonly actorAdminId: number | null;
  readonly actorEmail: string | null;
  readonly targetType: string;
  readonly targetId: string | number | null;
  readonly previousValues: Record<string, unknown> | null;
  readonly newValues: Record<string, unknown> | null;
  readonly outcome: AuditOutcome;
  readonly requestId: string;
  readonly ipAddress: string;
  readonly userAgent: string;
  readonly timestamp: string;
}

export interface RequestAuditContext {
  readonly requestId: string;
  readonly ipAddress: string;
  readonly userAgent: string;
}

export interface AuditLogger {
  logAdminEvent(input: AuditEventInput): AuditLogPayload;
}

const SENSITIVE_AUDIT_KEYS = new Set<string>([
  ...SENSITIVE_INTERNAL_USER_FIELDS,
  'authorization',
  'cookie',
  'set-cookie',
  'accessToken',
  'secret',
]);

function sanitizeAuditValueMap(
  record: Record<string, unknown> | null | undefined,
): Record<string, unknown> | null {
  if (!record || !isPlainObject(record)) {
    return null;
  }

  const sanitized: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(record)) {
    if (SENSITIVE_AUDIT_KEYS.has(key)) {
      sanitized[key] = '[REDACTED]';
    } else if (isPlainObject(value)) {
      sanitized[key] = sanitizeAuditValueMap(value);
    } else {
      sanitized[key] = value;
    }
  }
  return sanitized;
}

/**
 * Extracts safe request correlation and client metadata for audit logs without
 * reading raw authorization headers or cookie secrets.
 */
export function extractRequestAuditContext(req: Request): RequestAuditContext {
  const rawReqId: unknown = (req as { id?: unknown }).id;
  const headerReqId = req.get('x-request-id')?.trim();
  const requestId =
    typeof rawReqId === 'string' && rawReqId.length > 0
      ? rawReqId
      : typeof rawReqId === 'number'
        ? String(rawReqId)
        : headerReqId && headerReqId.length > 0
          ? headerReqId
          : 'unknown';

  return {
    requestId,
    ipAddress: req.ip ?? req.socket?.remoteAddress ?? 'unknown',
    userAgent: (req.get('user-agent') ?? '').slice(0, 255),
  };
}

/**
 * Structured Pino administrative audit emitter matching `docs/DATABASE.md` §9.3.
 *
 * Emits structured JSON operational audit records without claiming cryptographic
 * immutability on local disk/stdout streams; external append-only log shipping is
 * responsible for WORM retention in deployment.
 */
export function createAuditLogger(logger: AppLogger): AuditLogger {
  return {
    logAdminEvent(input: AuditEventInput): AuditLogPayload {
      const payload: AuditLogPayload = {
        audit: true,
        event: input.event,
        actorAdminId: input.actorAdminId,
        actorEmail: input.actorEmail,
        targetType: input.targetType,
        targetId: input.targetId,
        previousValues: sanitizeAuditValueMap(input.previousValues),
        newValues: sanitizeAuditValueMap(input.newValues),
        outcome: input.outcome,
        requestId: input.requestId,
        ipAddress: input.ipAddress,
        userAgent: input.userAgent.slice(0, 255),
        timestamp: new Date().toISOString(),
      };

      const logMessage = input.message ?? `Audit event: ${input.event}`;
      if (input.outcome === 'denied') {
        logger.warn(payload, logMessage);
      } else {
        logger.info(payload, logMessage);
      }

      return payload;
    },
  };
}

export function buildActorAuditFields(user: UserPublic | undefined): {
  actorAdminId: number | null;
  actorEmail: string | null;
} {
  return {
    actorAdminId: user?.id ?? null,
    actorEmail: user?.email ?? null,
  };
}
