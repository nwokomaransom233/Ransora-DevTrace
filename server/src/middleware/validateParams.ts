import { parsePositiveIntParam } from '@ransora/shared';
import type { NextFunction, Request, RequestHandler, Response } from 'express';

import { AppError } from '../errors/AppError.ts';

export function validateIdParam(paramName = 'id'): RequestHandler {
  return (req: Request, res: Response, next: NextFunction): void => {
    const rawParam = req.params[paramName];
    const parsedId = parsePositiveIntParam(rawParam);

    if (parsedId === null) {
      next(
        new AppError(
          400,
          'VALIDATION_ERROR',
          `Invalid ${paramName} parameter.`,
          [`${paramName} must be a positive integer.`],
        ),
      );
      return;
    }

    res.locals.validatedId = parsedId;
    next();
  };
}

export function getValidatedId(res: Response): number {
  const id: unknown = res.locals.validatedId;
  if (typeof id !== 'number') {
    throw new Error('validateIdParam middleware was not executed before controller.');
  }
  return id;
}
