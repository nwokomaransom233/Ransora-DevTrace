import { parsePositiveIntParam, type ValidationResult } from '@ransora/shared';
import type { NextFunction, Request, RequestHandler, Response } from 'express';

import { AppError } from '../errors/AppError.ts';

function readValidatedParamsMap(res: Response): Record<string, number> {
  const existing: unknown = res.locals.validatedParams;
  if (typeof existing === 'object' && existing !== null) {
    return existing as Record<string, number>;
  }
  const initialized: Record<string, number> = {};
  res.locals.validatedParams = initialized;
  return initialized;
}

/**
 * Validates `req.body` via a canonical `@ransora/shared` validator and stores
 * the sanitized payload on `res.locals.validatedBody`.
 */
export function validateBody<T>(
  validator: (input: unknown) => ValidationResult<T>,
  invalidMessage = 'Request payload validation failed.',
): RequestHandler {
  return (req: Request, res: Response, next: NextFunction): void => {
    const result = validator(req.body);
    if (!result.valid) {
      next(new AppError(400, 'VALIDATION_ERROR', invalidMessage, result.errors));
      return;
    }

    res.locals.validatedBody = result.value;
    next();
  };
}

/**
 * Validates `req.query` via a canonical `@ransora/shared` query validator and
 * stores the sanitized parameters on `res.locals.validatedQuery`.
 */
export function validateQuery<T>(
  validator: (query: unknown) => ValidationResult<T>,
  invalidMessage = 'Query parameter validation failed.',
): RequestHandler {
  return (req: Request, res: Response, next: NextFunction): void => {
    const result = validator(req.query);
    if (!result.valid) {
      next(new AppError(400, 'VALIDATION_ERROR', invalidMessage, result.errors));
      return;
    }

    res.locals.validatedQuery = result.value;
    next();
  };
}

/**
 * Validates a positive integer URL route parameter (supporting multi-param
 * routes such as `/projects/:id/members/:userId`) into `res.locals.validatedParams`.
 */
export function validateIntParam(paramName = 'id'): RequestHandler {
  return (req: Request, res: Response, next: NextFunction): void => {
    const rawParam = req.params[paramName];
    const parsedId = parsePositiveIntParam(rawParam);

    if (parsedId === null) {
      next(
        new AppError(400, 'VALIDATION_ERROR', `Invalid ${paramName} parameter.`, [
          `${paramName} must be a positive integer.`,
        ]),
      );
      return;
    }

    const paramsMap = readValidatedParamsMap(res);
    paramsMap[paramName] = parsedId;
    next();
  };
}

export function getValidatedBody<T>(res: Response): T {
  if (!('validatedBody' in res.locals) || res.locals.validatedBody === undefined) {
    throw new Error('validateBody middleware must run before reading validatedBody.');
  }
  return res.locals.validatedBody as T;
}

export function getValidatedQuery<T>(res: Response): T {
  if (!('validatedQuery' in res.locals) || res.locals.validatedQuery === undefined) {
    throw new Error('validateQuery middleware must run before reading validatedQuery.');
  }
  return res.locals.validatedQuery as T;
}

export function getValidatedParam(res: Response, paramName = 'id'): number {
  const paramsMap = res.locals.validatedParams as Record<string, unknown> | undefined;
  const value = paramsMap?.[paramName];
  if (typeof value !== 'number') {
    throw new Error(
      `validateIntParam('${paramName}') middleware must run before reading parameter.`,
    );
  }
  return value;
}
