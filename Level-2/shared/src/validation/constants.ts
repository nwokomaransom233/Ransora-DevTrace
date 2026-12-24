import type { ProjectStatus } from '../contracts/project.js';
import type { TaskPriority, TaskStatus } from '../contracts/task.js';

export const PROJECT_NAME_MIN_LENGTH = 2;
export const PROJECT_NAME_MAX_LENGTH = 80;
export const PROJECT_DESCRIPTION_MAX_LENGTH = 500;
export const DEFAULT_PROJECT_STATUS: ProjectStatus = 'active';

export const TASK_TITLE_MIN_LENGTH = 3;
export const TASK_TITLE_MAX_LENGTH = 120;
export const TASK_DESCRIPTION_MAX_LENGTH = 500;
export const TASK_ASSIGNEE_MAX_LENGTH = 80;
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
  'assignee',
  'dueDate',
] as const;
export type AllowedTaskPatchField = (typeof ALLOWED_TASK_PATCH_FIELDS)[number];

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
