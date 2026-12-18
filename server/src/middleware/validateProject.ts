import {
  type ProjectFilterParams,
  type SanitizedProjectPatchPayload,
  type SanitizedProjectPayload,
  validateCreateProject,
  validatePatchProject,
  validateProjectQuery,
  validateReplaceProject,
} from '@ransora/shared';
import type { NextFunction, Request, Response } from 'express';

import { AppError } from '../errors/AppError.ts';

export function validateProjectQueryMiddleware(
  req: Request,
  res: Response,
  next: NextFunction,
): void {
  const result = validateProjectQuery(req.query);
  if (!result.valid) {
    next(
      new AppError(
        400,
        'VALIDATION_ERROR',
        'Invalid project query parameters.',
        result.errors,
      ),
    );
    return;
  }

  res.locals.validatedProjectQuery = result.value;
  next();
}

export function validateCreateProjectMiddleware(
  req: Request,
  res: Response,
  next: NextFunction,
): void {
  const result = validateCreateProject(req.body);
  if (!result.valid) {
    next(
      new AppError(
        400,
        'VALIDATION_ERROR',
        'Project validation failed.',
        result.errors,
      ),
    );
    return;
  }

  res.locals.validatedProjectPayload = result.value;
  next();
}

export function validateReplaceProjectMiddleware(
  req: Request,
  res: Response,
  next: NextFunction,
): void {
  const result = validateReplaceProject(req.body);
  if (!result.valid) {
    next(
      new AppError(
        400,
        'VALIDATION_ERROR',
        'Project validation failed.',
        result.errors,
      ),
    );
    return;
  }

  res.locals.validatedProjectPayload = result.value;
  next();
}

export function validatePatchProjectMiddleware(
  req: Request,
  res: Response,
  next: NextFunction,
): void {
  const result = validatePatchProject(req.body);
  if (!result.valid) {
    next(
      new AppError(
        400,
        'VALIDATION_ERROR',
        'Project validation failed.',
        result.errors,
      ),
    );
    return;
  }

  res.locals.validatedProjectPatch = result.value;
  next();
}

export function getValidatedProjectQuery(res: Response): ProjectFilterParams {
  return (res.locals.validatedProjectQuery as ProjectFilterParams | undefined) ?? {};
}

export function getValidatedProjectPayload(res: Response): SanitizedProjectPayload {
  const payload = res.locals.validatedProjectPayload as SanitizedProjectPayload | undefined;
  if (!payload) {
    throw new Error('Project validation middleware did not populate validatedProjectPayload.');
  }
  return payload;
}

export function getValidatedProjectPatch(res: Response): SanitizedProjectPatchPayload {
  const patch = res.locals.validatedProjectPatch as SanitizedProjectPatchPayload | undefined;
  if (!patch) {
    throw new Error('Project patch middleware did not populate validatedProjectPatch.');
  }
  return patch;
}
