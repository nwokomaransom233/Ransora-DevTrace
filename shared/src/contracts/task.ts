import type { PaginationQueryParams } from './pagination.js';

/**
 * Relational Task domain entity, status/priority enums, display terminology
 * mappings, summary aggregates, and input/filter DTOs.
 *
 * Status Compatibility Contract (Level 1 -> Level 2 -> Level 3):
 * - Database & REST API canonical values: 'todo' | 'in-progress' | 'in-review' | 'done'.
 * - User-facing UI terminology maps 'done' -> 'Completed'.
 *
 * Assignment Contract (Level 3):
 * - Relational assigneeId referencing users(id) (nullable) plus derived assigneeName
 *   returned by API queries. No second free-text assignee source of truth exists.
 */

export const TASK_STATUSES = ['todo', 'in-progress', 'in-review', 'done'] as const;
export type TaskStatus = (typeof TASK_STATUSES)[number];

export const TASK_PRIORITIES = ['low', 'medium', 'high'] as const;
export type TaskPriority = (typeof TASK_PRIORITIES)[number];

export const TASK_STATUS_LABELS: Readonly<Record<TaskStatus, string>> = {
  todo: 'To Do',
  'in-progress': 'In Progress',
  'in-review': 'In Review',
  done: 'Completed',
};

export const TASK_PRIORITY_LABELS: Readonly<Record<TaskPriority, string>> = {
  low: 'Low',
  medium: 'Medium',
  high: 'High',
};

export interface TaskStatusOption {
  readonly value: TaskStatus;
  readonly label: string;
}

export interface TaskPriorityOption {
  readonly value: TaskPriority;
  readonly label: string;
}

export const TASK_STATUS_OPTIONS: readonly TaskStatusOption[] = TASK_STATUSES.map(
  (value) => ({
    value,
    label: TASK_STATUS_LABELS[value],
  }),
);

export const TASK_PRIORITY_OPTIONS: readonly TaskPriorityOption[] = TASK_PRIORITIES.map(
  (value) => ({
    value,
    label: TASK_PRIORITY_LABELS[value],
  }),
);

export function isTaskStatus(value: unknown): value is TaskStatus {
  return (
    typeof value === 'string' && (TASK_STATUSES as readonly string[]).includes(value)
  );
}

export function isTaskPriority(value: unknown): value is TaskPriority {
  return (
    typeof value === 'string' && (TASK_PRIORITIES as readonly string[]).includes(value)
  );
}

export function formatTaskStatus(status: string): string {
  if (isTaskStatus(status)) {
    return TASK_STATUS_LABELS[status];
  }
  return status;
}

export function formatTaskPriority(priority: string): string {
  if (isTaskPriority(priority)) {
    return TASK_PRIORITY_LABELS[priority];
  }
  return priority;
}

export interface Task {
  id: number;
  projectId: number;
  projectName: string;
  createdById: number;
  createdByName: string;
  assigneeId: number | null;
  assigneeName: string | null;
  title: string;
  description: string;
  status: TaskStatus;
  priority: TaskPriority;
  dueDate: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface TaskSummary {
  total: number;
  todo: number;
  inProgress: number;
  inReview: number;
  done: number;
}

export interface CreateTaskInput {
  projectId: number;
  title: string;
  description?: string | null;
  status?: TaskStatus;
  priority?: TaskPriority;
  assigneeId?: number | null;
  dueDate?: string | null;
}

export interface ReplaceTaskInput {
  projectId: number;
  title: string;
  description?: string | null;
  status?: TaskStatus;
  priority?: TaskPriority;
  assigneeId?: number | null;
  dueDate?: string | null;
}

export interface PatchTaskInput {
  projectId?: number;
  title?: string;
  description?: string | null;
  status?: TaskStatus;
  priority?: TaskPriority;
  assigneeId?: number | null;
  dueDate?: string | null;
}

export interface SanitizedTaskPayload {
  projectId: number;
  title: string;
  description: string;
  status: TaskStatus;
  priority: TaskPriority;
  assigneeId: number | null;
  dueDate: string | null;
}

export interface SanitizedTaskPatchPayload {
  projectId?: number;
  title?: string;
  description?: string;
  status?: TaskStatus;
  priority?: TaskPriority;
  assigneeId?: number | null;
  dueDate?: string | null;
}

export interface TaskFilterParams extends PaginationQueryParams {
  status?: TaskStatus;
  priority?: TaskPriority;
  projectId?: number;
  assigneeId?: number;
  search?: string;
}

export interface TaskSearchQueryParams extends Omit<TaskFilterParams, 'search'> {
  query: string;
}

export interface UpdateTaskStatusInput {
  status: TaskStatus;
}

export interface SanitizedUpdateTaskStatusPayload {
  status: TaskStatus;
}

export interface AssignTaskInput {
  assigneeId: number | null;
}

export interface SanitizedAssignTaskPayload {
  assigneeId: number | null;
}

export interface TaskSummaryQueryParams {
  projectId?: number;
}
