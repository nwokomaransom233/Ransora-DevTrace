import type { ApiErrorResponse } from '@ransora/shared';
import type { NextFunction, Request, Response } from 'express';

import { AppError, isPostgresErrorWithCode } from '../errors/AppError.ts';

const PG_UNAVAILABLE_CODES = new Set([
  'ECONNREFUSED',
  'ETIMEDOUT',
  '57P01',
  '57P02',
  '57P03',
  '08001',
  '08006',
]);

function isMalformedJsonSyntaxError(error: unknown): boolean {
  return (
    error instanceof SyntaxError &&
    typeof error === 'object' &&
    error !== null &&
    'status' in error &&
    (error as { status?: unknown }).status === 400 &&
    'body' in error
  );
}

function isPayloadTooLargeError(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) {
    return false;
  }
  const candidate = error as { status?: unknown; type?: unknown };
  return candidate.type === 'entity.too.large' || candidate.status === 413;
}

/**
 * Centralized Express 5 JSON error handler.
 * Never leaks internal stack traces, raw SQL text, or connection credentials.
 */
export function errorHandler(
  error: unknown,
  _req: Request,
  res: Response<ApiErrorResponse>,
  next: NextFunction,
): void {
  if (res.headersSent) {
    next(error);
    return;
  }

  if (error instanceof AppError) {
    const payload: ApiErrorResponse = {
      success: false,
      error: {
        code: error.code,
        message: error.message,
        ...(error.details && error.details.length > 0
          ? { details: [...error.details] }
          : {}),
      },
    };
    res.status(error.statusCode).json(payload);
    return;
  }

  if (isMalformedJsonSyntaxError(error)) {
    res.status(400).json({
      success: false,
      error: {
        code: 'INVALID_JSON',
        message: 'Request body contains malformed JSON.',
      },
    });
    return;
  }

  if (isPayloadTooLargeError(error)) {
    res.status(413).json({
      success: false,
      error: {
        code: 'PAYLOAD_TOO_LARGE',
        message: 'Request payload exceeds the 100kb size limit.',
      },
    });
    return;
  }

  if (isPostgresErrorWithCode(error)) {
    if (error.code === '23505') {
      res.status(409).json({
        success: false,
        error: {
          code: 'PROJECT_NAME_CONFLICT',
          message: 'A record with that unique value already exists.',
        },
      });
      return;
    }

    if (error.code === '23503') {
      res.status(409).json({
        success: false,
        error: {
          code: 'PROJECT_HAS_TASKS',
          message: 'Operation violates a relational foreign-key constraint.',
        },
      });
      return;
    }

    if (error.code === '22P02' || error.code === '23514') {
      res.status(400).json({
        success: false,
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Request data violates database format or check constraints.',
        },
      });
      return;
    }

    if (PG_UNAVAILABLE_CODES.has(error.code)) {
      res.status(503).json({
        success: false,
        error: {
          code: 'DATABASE_UNAVAILABLE',
          message: 'PostgreSQL database is currently unavailable.',
        },
      });
      return;
    }
  }

  const safeErrorName = error instanceof Error ? error.name : 'UnknownError';
  console.error(`[api-error] Unhandled exception (${safeErrorName}).`);

  res.status(500).json({
    success: false,
    error: {
      code: 'INTERNAL_SERVER_ERROR',
      message: 'An unexpected internal server error occurred.',
    },
  });
}
