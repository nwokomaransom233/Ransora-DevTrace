import type { ApiErrorCode } from '@ransora/shared';

/**
 * Structured domain and HTTP error carrying an HTTP status code, canonical
 * ApiErrorCode, user-safe message, and optional field validation details.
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
    this.details = details;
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
