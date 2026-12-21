import type { ApiErrorCode } from '@ransora/shared';

import { Prisma } from '../generated/prisma/client.ts';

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

export function isPrismaKnownErrorWithCode(
  error: unknown,
  expectedCode?: string,
): error is Prisma.PrismaClientKnownRequestError {
  if (!(error instanceof Prisma.PrismaClientKnownRequestError)) {
    return false;
  }
  return expectedCode === undefined ? true : error.code === expectedCode;
}

export function isUniqueConstraintError(error: unknown): boolean {
  return (
    isPrismaKnownErrorWithCode(error, 'P2002') ||
    isPostgresErrorWithCode(error, '23505')
  );
}

export function isForeignKeyConstraintError(error: unknown): boolean {
  return (
    isPrismaKnownErrorWithCode(error, 'P2003') ||
    isPostgresErrorWithCode(error, '23503')
  );
}

export function isRecordNotFoundError(error: unknown): boolean {
  return isPrismaKnownErrorWithCode(error, 'P2025');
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
