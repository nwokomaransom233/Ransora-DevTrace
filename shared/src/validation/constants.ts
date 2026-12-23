import type { ProjectStatus } from '../contracts/project.js';
import type { TaskPriority, TaskStatus } from '../contracts/task.js';

export const USER_NAME_MIN_LENGTH = 2;
export const USER_NAME_MAX_LENGTH = 80;
export const USER_EMAIL_MAX_LENGTH = 255;
export const USER_PASSWORD_MIN_LENGTH = 8;
export const USER_PASSWORD_MAX_LENGTH = 128;
export const USER_SEARCH_MAX_LENGTH = 80;

export const PROJECT_NAME_MIN_LENGTH = 2;
export const PROJECT_NAME_MAX_LENGTH = 80;
export const PROJECT_DESCRIPTION_MAX_LENGTH = 500;
export const PROJECT_SEARCH_MAX_LENGTH = 80;
export const DEFAULT_PROJECT_STATUS: ProjectStatus = 'active';

export const TASK_TITLE_MIN_LENGTH = 3;
export const TASK_TITLE_MAX_LENGTH = 120;
export const TASK_DESCRIPTION_MAX_LENGTH = 500;
export const TASK_SEARCH_MAX_LENGTH = 120;
export const DEFAULT_TASK_STATUS: TaskStatus = 'todo';
export const DEFAULT_TASK_PRIORITY: TaskPriority = 'medium';

export const ALLOWED_PROJECT_PATCH_FIELDS = ['name', 'description', 'status'] as const;
export type AllowedProjectPatchField = (typeof ALLOWED_PROJECT_PATCH_FIELDS)[number];

export const ALLOWED_TASK_PATCH_FIELDS = [
  'projectId',
  'title',
  'description',
  'status',
  'priority',
  'assigneeId',
  'dueDate',
] as const;
export type AllowedTaskPatchField = (typeof ALLOWED_TASK_PATCH_FIELDS)[number];

export const ALLOWED_PROFILE_PATCH_FIELDS = [
  'name',
  'currentPassword',
  'newPassword',
] as const;

export const ALLOWED_ADMIN_USER_PATCH_FIELDS = ['role', 'isActive'] as const;

/**
 * Internal credential/token field names that must NEVER appear on public DTOs.
 */
export const SENSITIVE_INTERNAL_USER_FIELDS = [
  'password',
  'passwordHash',
  'password_hash',
  'refreshToken',
  'refresh_token',
  'tokenHash',
  'token_hash',
] as const;

export type ValidationResult<T> =
  | {
      readonly valid: true;
      readonly value: T;
      readonly errors: readonly [];
    }
  | {
      readonly valid: false;
      readonly errors: string[];
    };

export function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false;
  }
  const prototype: unknown = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}
