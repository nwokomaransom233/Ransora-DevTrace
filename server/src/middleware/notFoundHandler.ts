import type { ApiErrorResponse } from '@ransora/shared';
import type { Request, Response } from 'express';

/**
 * Fallback 404 responder returning standardized ApiErrorResponse JSON without
 * echoing arbitrary untrusted query strings.
 */
export function notFoundHandler(req: Request, res: Response<ApiErrorResponse>): void {
  const safePath = `${req.baseUrl ?? ''}${req.path ?? ''}` || '/';
  res.status(404).json({
    success: false,
    error: {
      code: 'NOT_FOUND',
      message: `Route ${req.method} ${safePath} was not found.`,
    },
  });
}
