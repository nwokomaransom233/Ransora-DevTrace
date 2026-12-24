import type { ProjectStatus, TaskPriority, TaskStatus } from '@ransora/shared';

import {
  formatPriority,
  formatProjectStatusLabel,
  formatStatus,
} from '../../utils/formatters';

export interface StatusBadgeProps {
  readonly status: TaskStatus;
}

/**
 * Displays a task's semantic status badge. Maps API 'done' -> UI 'Completed'.
 */
export function StatusBadge({ status }: StatusBadgeProps) {
  return (
    <span className={`badge badge-status-${status}`}>
      {formatStatus(status)}
    </span>
  );
}

export interface PriorityBadgeProps {
  readonly priority: TaskPriority;
}

/**
 * Displays a task's semantic priority indicator.
 */
export function PriorityBadge({ priority }: PriorityBadgeProps) {
  return (
    <span className={`badge badge-priority-${priority}`}>
      {formatPriority(priority)}
    </span>
  );
}

export interface ProjectStatusBadgeProps {
  readonly status: ProjectStatus;
}

/**
 * Displays a project's lifecycle status badge.
 */
export function ProjectStatusBadge({ status }: ProjectStatusBadgeProps) {
  return (
    <span className={`badge badge-project-${status}`}>
      {formatProjectStatusLabel(status)}
    </span>
  );
}
