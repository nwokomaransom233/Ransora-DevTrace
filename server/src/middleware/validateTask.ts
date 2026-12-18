import {
  type SanitizedTaskPatchPayload,
  type SanitizedTaskPayload,
  type TaskFilterParams,
  type TaskSummaryQueryParams,
  validateCreateTask,
  validatePatchTask,
  validateReplaceTask,
  validateTaskQuery,
  validateTaskSummaryQuery,
} from '@ransora/shared';
import type { NextFunction, Request, Response } from 'express';

import { AppError } from '../errors/AppError.ts';

export function validateTaskQueryMiddleware(
  req: Request,
  res: Response,
  next: NextFunction,
): void {
  const result = validateTaskQuery(req.query);
  if (!result.valid) {
    next(
      new AppError(
        400,
        'VALIDATION_ERROR',
        'Invalid task query parameters.',
        result.errors,
      ),
    );
    return;
  }

  res.locals.validatedTaskQuery = result.value;
  next();
}

export function validateTaskSummaryQueryMiddleware(
  req: Request,
  res: Response,
  next: NextFunction,
): void {
  const result = validateTaskSummaryQuery(req.query);
  if (!result.valid) {
    next(
      new AppError(
        400,
        'VALIDATION_ERROR',
        'Invalid task summary query parameters.',
        result.errors,
      ),
    );
    return;
  }

  res.locals.validatedTaskSummaryQuery = result.value;
  next();
}

export function validateCreateTaskMiddleware(
  req: Request,
  res: Response,
  next: NextFunction,
): void {
  const result = validateCreateTask(req.body);
  if (!result.valid) {
    next(
      new AppError(
        400,
        'VALIDATION_ERROR',
        'Task validation failed.',
        result.errors,
      ),
    );
    return;
  }

  res.locals.validatedTaskPayload = result.value;
  next();
}

export function validateReplaceTaskMiddleware(
  req: Request,
  res: Response,
  next: NextFunction,
): void {
  const result = validateReplaceTask(req.body);
  if (!result.valid) {
    next(
      new AppError(
        400,
        'VALIDATION_ERROR',
        'Task validation failed.',
        result.errors,
      ),
    );
    return;
  }

  res.locals.validatedTaskPayload = result.value;
  next();
}

export function validatePatchTaskMiddleware(
  req: Request,
  res: Response,
  next: NextFunction,
): void {
  const result = validatePatchTask(req.body);
  if (!result.valid) {
    next(
      new AppError(
        400,
        'VALIDATION_ERROR',
        'Task validation failed.',
        result.errors,
      ),
    );
    return;
  }

  res.locals.validatedTaskPatch = result.value;
  next();
}

export function getValidatedTaskQuery(res: Response): TaskFilterParams {
  return (res.locals.validatedTaskQuery as TaskFilterParams | undefined) ?? {};
}

export function getValidatedTaskSummaryQuery(res: Response): TaskSummaryQueryParams {
  return (
    (res.locals.validatedTaskSummaryQuery as TaskSummaryQueryParams | undefined) ?? {}
  );
}

export function getValidatedTaskPayload(res: Response): SanitizedTaskPayload {
  const payload = res.locals.validatedTaskPayload as SanitizedTaskPayload | undefined;
  if (!payload) {
    throw new Error('Task validation middleware did not populate validatedTaskPayload.');
  }
  return payload;
}

export function getValidatedTaskPatch(res: Response): SanitizedTaskPatchPayload {
  const patch = res.locals.validatedTaskPatch as SanitizedTaskPatchPayload | undefined;
  if (!patch) {
    throw new Error('Task patch middleware did not populate validatedTaskPatch.');
  }
  return patch;
}
