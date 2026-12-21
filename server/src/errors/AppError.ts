import type { ApiErrorCode, ApiErrorResponse } from '@ransora/shared';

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

export function isUniqueConstraintError(error: unknown): boolean {
  return isPostgresErrorWithCode(error, '23505');
}

export function isForeignKeyConstraintError(error: unknown): boolean {
  return isPostgresErrorWithCode(error, '23503');
}

export function isCheckConstraintError(error: unknown): boolean {
  return isPostgresErrorWithCode(error, '23514');
}

export function isInvalidInputSyntaxError(error: unknown): boolean {
  return isPostgresErrorWithCode(error, '22P02');
}

export function isPgUnavailableError(error: unknown): boolean {
  return isPostgresErrorWithCode(error) && PG_UNAVAILABLE_CODES.has(error.code);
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
          code: 'PROJECT_NAME_CONFLICT',
          message: 'A record with that unique value already exists.',
        },
      },
    };
  }

  if (isForeignKeyConstraintError(error)) {
    return {
      statusCode: 409,
      body: {
        success: false,
        error: {
          code: 'PROJECT_HAS_TASKS',
          message: 'Operation violates a relational foreign-key constraint.',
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
