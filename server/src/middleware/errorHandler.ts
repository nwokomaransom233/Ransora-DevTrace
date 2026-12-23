import type { ApiErrorResponse } from '@ransora/shared';
import type { ErrorRequestHandler, NextFunction, Request, Response } from 'express';

import { mapErrorToApiResponse } from '../errors/AppError.ts';
import type { AppLogger } from '../logging/logger.ts';

export interface CreateErrorHandlerOptions {
  readonly logger?: AppLogger;
}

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
 * Handles body-parser JSON errors and delegates domain/Prisma/PostgreSQL errors
 * to `mapErrorToApiResponse()` in `AppError.ts`, never exposing stack traces,
 * internal SQL text, or credentials to API clients.
 */
export function createErrorHandler(
  options: CreateErrorHandlerOptions = {},
): ErrorRequestHandler {
  return (
    error: unknown,
    req: Request,
    res: Response<ApiErrorResponse>,
    next: NextFunction,
  ): void => {
    if (res.headersSent) {
      next(error);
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
          message: 'Request payload exceeds the allowed size limit.',
        },
      });
      return;
    }

    const mapped = mapErrorToApiResponse(error);
    if (mapped.statusCode >= 500) {
      const requestLogger = (req as { log?: AppLogger }).log ?? options.logger;
      const safeErrorName = error instanceof Error ? error.name : 'UnknownError';
      const requestId = (req as { id?: unknown }).id;

      if (requestLogger) {
        requestLogger.error(
          {
            errorName: safeErrorName,
            statusCode: mapped.statusCode,
            requestId: typeof requestId === 'string' ? requestId : undefined,
          },
          'Unhandled server error',
        );
      } else {
        console.error(`[api-error] Unhandled exception (${safeErrorName}).`);
      }
    }

    res.status(mapped.statusCode).json(mapped.body);
  };
}

export const errorHandler: ErrorRequestHandler = createErrorHandler();
