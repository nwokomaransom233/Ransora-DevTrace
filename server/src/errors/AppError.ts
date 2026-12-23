import type { ApiErrorCode, ApiErrorResponse } from '@ransora/shared';

import { Prisma } from '../generated/prisma/client.ts';

const PG_UNAVAILABLE_CODES = new Set([
  'ECONNREFUSED',
  'ECONNRESET',
  'ENOTFOUND',
  'ETIMEDOUT',
  '57P01',
  '57P02',
  '57P03',
  '08001',
  '08006',
]);

const PRISMA_UNAVAILABLE_CODES = new Set([
  'P1000',
  'P1001',
  'P1002',
  'P1008',
  'P1011',
  'P1017',
]);

/**
 * Structured domain and HTTP error carrying an HTTP status code, canonical
 * ApiErrorCode, user-safe message, and optional validation details.
 */
export class AppError extends Error {
  public readonly statusCode: number;
  public readonly code: ApiErrorCode;
  public readonly details: readonly string[] | undefined;

  public constructor(
    statusCode: number,
    code: ApiErrorCode,
    message: string,
    details?: readonly string[],
  ) {
    super(message);
    this.name = 'AppError';
    this.statusCode = statusCode;
    this.code = code;
    this.details = details && details.length > 0 ? [...details] : undefined;
  }
}

export function isPostgresErrorWithCode(
  error: unknown,
  expectedCode?: string,
): error is Error & { code: string; constraint?: string } {
  if (typeof error !== 'object' || error === null || !('code' in error)) {
    return false;
  }
  const code = (error as { code?: unknown }).code;
  if (typeof code !== 'string') {
    return false;
  }
  return expectedCode === undefined ? true : code === expectedCode;
}

export function isPrismaKnownErrorWithCode(
  error: unknown,
  expectedCode?: string,
): error is Prisma.PrismaClientKnownRequestError {
  if (!(error instanceof Prisma.PrismaClientKnownRequestError)) {
    return false;
  }
  return expectedCode === undefined ? true : error.code === expectedCode;
}

export function getDriverAdapterOriginalCode(error: unknown): string | undefined {
  if (typeof error !== 'object' || error === null || !('meta' in error)) {
    return undefined;
  }
  const meta = (error as { meta?: unknown }).meta;
  if (typeof meta !== 'object' || meta === null || !('driverAdapterError' in meta)) {
    return undefined;
  }
  const adapterError = (meta as { driverAdapterError?: unknown }).driverAdapterError;
  if (
    typeof adapterError !== 'object' ||
    adapterError === null ||
    !('cause' in adapterError)
  ) {
    return undefined;
  }
  const cause = (adapterError as { cause?: unknown }).cause;
  if (
    typeof cause === 'object' &&
    cause !== null &&
    'originalCode' in cause &&
    typeof (cause as { originalCode?: unknown }).originalCode === 'string'
  ) {
    return (cause as { originalCode: string }).originalCode;
  }
  return undefined;
}

export function getPostgresErrorConstraint(error: unknown): string | undefined {
  if (typeof error === 'object' && error !== null && 'meta' in error) {
    const meta = (error as { meta?: Record<string, unknown> }).meta;
    const adapterCause = (
      meta?.driverAdapterError as { cause?: { constraint?: unknown } } | undefined
    )?.cause;
    const rawConstraint = adapterCause?.constraint;
    if (typeof rawConstraint === 'string') {
      return rawConstraint;
    }
    if (
      typeof rawConstraint === 'object' &&
      rawConstraint !== null &&
      'index' in rawConstraint &&
      typeof (rawConstraint as { index?: unknown }).index === 'string'
    ) {
      return (rawConstraint as { index: string }).index;
    }
  }

  if (isPostgresErrorWithCode(error) && typeof error.constraint === 'string') {
    return error.constraint;
  }

  return undefined;
}

function getEffectivePgCode(error: unknown): string | undefined {
  return (
    getDriverAdapterOriginalCode(error) ??
    (isPostgresErrorWithCode(error) ? error.code : undefined)
  );
}

export function isUniqueConstraintError(error: unknown): boolean {
  return (
    isPrismaKnownErrorWithCode(error, 'P2002') ||
    isPostgresErrorWithCode(error, '23505') ||
    getDriverAdapterOriginalCode(error) === '23505'
  );
}

export function isForeignKeyConstraintError(error: unknown): boolean {
  return (
    isPrismaKnownErrorWithCode(error, 'P2003') ||
    isPostgresErrorWithCode(error, '23503') ||
    getDriverAdapterOriginalCode(error) === '23503'
  );
}

export function isRecordNotFoundError(error: unknown): boolean {
  return isPrismaKnownErrorWithCode(error, 'P2025');
}

export function isCheckConstraintError(error: unknown): boolean {
  const effectivePgCode = getEffectivePgCode(error);
  return effectivePgCode === '23514' || isPrismaKnownErrorWithCode(error, 'P2004');
}

export function isInvalidInputSyntaxError(error: unknown): boolean {
  const effectivePgCode = getEffectivePgCode(error);
  return effectivePgCode === '22P02' || isPrismaKnownErrorWithCode(error, 'P2000');
}

export function isPgUnavailableError(error: unknown): boolean {
  const effectivePgCode = getEffectivePgCode(error);

  return (
    error instanceof Prisma.PrismaClientInitializationError ||
    (isPrismaKnownErrorWithCode(error) && PRISMA_UNAVAILABLE_CODES.has(error.code)) ||
    (effectivePgCode !== undefined && PG_UNAVAILABLE_CODES.has(effectivePgCode))
  );
}

function getPostgresErrorInternalMessage(error: unknown): string | undefined {
  if (typeof error === 'object' && error !== null && 'meta' in error) {
    const meta = (error as { meta?: Record<string, unknown> }).meta;
    const adapterCause = (
      meta?.driverAdapterError as { cause?: { originalMessage?: unknown } } | undefined
    )?.cause;
    if (typeof adapterCause?.originalMessage === 'string') {
      return adapterCause.originalMessage;
    }
  }

  if (error instanceof Error) {
    return error.message;
  }

  return undefined;
}

const USER_FOREIGN_KEY_CONSTRAINTS = new Set([
  'fk_projects_owner_id',
  'fk_project_members_user_id',
  'fk_tasks_created_by_id',
  'fk_refresh_tokens_user_id',
  'fk_notifications_recipient_id',
  'fk_notifications_actor_id',
]);

const PROJECT_FOREIGN_KEY_CONSTRAINTS = new Set([
  'fk_project_members_project_id',
  'fk_notifications_project_id',
]);

function mapUniqueErrorCode(error: unknown): ApiErrorCode {
  const constraint = getPostgresErrorConstraint(error);
  if (constraint === 'uq_users_email_lower') {
    return 'EMAIL_CONFLICT';
  }
  if (constraint === 'uq_users_single_super_admin') {
    return 'SUPER_ADMIN_ALREADY_EXISTS';
  }
  if (
    constraint === 'project_members_pkey' ||
    constraint === 'uq_project_members_single_owner'
  ) {
    return 'MEMBER_ALREADY_EXISTS';
  }
  if (constraint === 'uq_projects_owner_name_lower') {
    return 'PROJECT_NAME_CONFLICT';
  }
  return 'VALIDATION_ERROR';
}

function extractConstraintFromMessage(internalMsg: string): string | undefined {
  const match = /violates (?:foreign key|unique) constraint "([^"]+)"/i.exec(internalMsg);
  return match?.[1];
}

function mapForeignKeyErrorResponse(error: unknown): {
  statusCode: number;
  body: ApiErrorResponse;
} {
  const internalMsg = getPostgresErrorInternalMessage(error) ?? '';
  const constraint =
    getPostgresErrorConstraint(error) ?? extractConstraintFromMessage(internalMsg);

  if (constraint === 'fk_tasks_project_assignee') {
    return {
      statusCode: 400,
      body: {
        success: false,
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Task assignee must be a member of the target project.',
        },
      },
    };
  }

  if (constraint === 'fk_notifications_project_task') {
    return {
      statusCode: 400,
      body: {
        success: false,
        error: {
          code: 'VALIDATION_ERROR',
          message:
            'Notification task reference does not belong to the specified project.',
        },
      },
    };
  }

  if (constraint === 'fk_tasks_project_id') {
    const isProjectDeleteRestrict =
      /update or delete on table "projects"|still referenced from table "tasks"/i.test(
        internalMsg,
      );

    if (isProjectDeleteRestrict) {
      return {
        statusCode: 409,
        body: {
          success: false,
          error: {
            code: 'PROJECT_HAS_TASKS',
            message: 'Cannot delete project because tasks are still assigned to it.',
          },
        },
      };
    }

    return {
      statusCode: 404,
      body: {
        success: false,
        error: {
          code: 'PROJECT_NOT_FOUND',
          message: 'The referenced project does not exist.',
        },
      },
    };
  }

  if (constraint !== undefined && PROJECT_FOREIGN_KEY_CONSTRAINTS.has(constraint)) {
    return {
      statusCode: 404,
      body: {
        success: false,
        error: {
          code: 'PROJECT_NOT_FOUND',
          message: 'The referenced project does not exist.',
        },
      },
    };
  }

  if (constraint !== undefined && USER_FOREIGN_KEY_CONSTRAINTS.has(constraint)) {
    const isUserDeleteRestrict =
      /update or delete on table "users"|still referenced from table/i.test(internalMsg);

    if (isUserDeleteRestrict) {
      return {
        statusCode: 400,
        body: {
          success: false,
          error: {
            code: 'VALIDATION_ERROR',
            message: 'Cannot delete user while owned projects or authored tasks exist.',
          },
        },
      };
    }

    return {
      statusCode: 404,
      body: {
        success: false,
        error: {
          code: 'USER_NOT_FOUND',
          message: 'The referenced user does not exist.',
        },
      },
    };
  }

  return {
    statusCode: 400,
    body: {
      success: false,
      error: {
        code: 'VALIDATION_ERROR',
        message: 'Operation references a missing or incompatible related record.',
      },
    },
  };
}

/**
 * Maps an unknown error into a safe HTTP status code + standardized
 * ApiErrorResponse envelope without exposing SQL text, stack traces, or secrets.
 */
export function mapErrorToApiResponse(error: unknown): {
  statusCode: number;
  body: ApiErrorResponse;
} {
  if (error instanceof AppError) {
    return {
      statusCode: error.statusCode,
      body: {
        success: false,
        error: {
          code: error.code,
          message: error.message,
          ...(error.details ? { details: [...error.details] } : {}),
        },
      },
    };
  }

  if (isUniqueConstraintError(error)) {
    return {
      statusCode: 409,
      body: {
        success: false,
        error: {
          code: mapUniqueErrorCode(error),
          message: 'A record with that unique value already exists.',
        },
      },
    };
  }

  if (isForeignKeyConstraintError(error)) {
    return mapForeignKeyErrorResponse(error);
  }

  if (isRecordNotFoundError(error)) {
    return {
      statusCode: 404,
      body: {
        success: false,
        error: {
          code: 'NOT_FOUND',
          message: 'The requested record does not exist.',
        },
      },
    };
  }

  if (isCheckConstraintError(error) || isInvalidInputSyntaxError(error)) {
    return {
      statusCode: 400,
      body: {
        success: false,
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Request data violates database format or check constraints.',
        },
      },
    };
  }

  if (isPgUnavailableError(error)) {
    return {
      statusCode: 503,
      body: {
        success: false,
        error: {
          code: 'DATABASE_UNAVAILABLE',
          message: 'PostgreSQL database is currently unavailable.',
        },
      },
    };
  }

  return {
    statusCode: 500,
    body: {
      success: false,
      error: {
        code: 'INTERNAL_SERVER_ERROR',
        message: 'An unexpected internal server error occurred.',
      },
    },
  };
}
