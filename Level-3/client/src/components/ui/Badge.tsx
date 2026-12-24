import type {
  GlobalRole,
  ProjectRole,
  ProjectStatus,
  TaskPriority,
  TaskStatus,
} from '@ransora/shared';

import {
  formatGlobalRoleLabel,
  formatPriority,
  formatProjectRoleLabel,
  formatProjectStatusLabel,
  formatStatus,
} from '../../utils/formatters';

export type BadgeTone = 'neutral' | 'info' | 'warning' | 'success' | 'danger';

export function Badge({
  tone = 'neutral',
  children,
}: {
  readonly tone?: BadgeTone;
  readonly children: string;
}) {
  return <span className={`badge badge-${tone}`}>{children}</span>;
}

const TASK_STATUS_TONE: Readonly<Record<TaskStatus, BadgeTone>> = {
  todo: 'neutral',
  'in-progress': 'info',
  'in-review': 'warning',
  done: 'success',
};

const TASK_PRIORITY_TONE: Readonly<Record<TaskPriority, BadgeTone>> = {
  low: 'neutral',
  medium: 'info',
  high: 'danger',
};

const PROJECT_STATUS_TONE: Readonly<Record<ProjectStatus, BadgeTone>> = {
  active: 'info',
  completed: 'success',
  archived: 'neutral',
};

const PROJECT_ROLE_TONE: Readonly<Record<ProjectRole, BadgeTone>> = {
  owner: 'info',
  editor: 'success',
  viewer: 'neutral',
};

const GLOBAL_ROLE_TONE: Readonly<Record<GlobalRole, BadgeTone>> = {
  super_admin: 'warning',
  admin: 'info',
  member: 'neutral',
};

export function TaskStatusBadge({ status }: { readonly status: TaskStatus }) {
  return <Badge tone={TASK_STATUS_TONE[status]}>{formatStatus(status)}</Badge>;
}

export function TaskPriorityBadge({ priority }: { readonly priority: TaskPriority }) {
  return <Badge tone={TASK_PRIORITY_TONE[priority]}>{formatPriority(priority)}</Badge>;
}

export function ProjectStatusBadge({ status }: { readonly status: ProjectStatus }) {
  return (
    <Badge tone={PROJECT_STATUS_TONE[status]}>{formatProjectStatusLabel(status)}</Badge>
  );
}

export function ProjectRoleBadge({ role }: { readonly role: ProjectRole }) {
  return <Badge tone={PROJECT_ROLE_TONE[role]}>{formatProjectRoleLabel(role)}</Badge>;
}

export function GlobalRoleBadge({ role }: { readonly role: GlobalRole }) {
  return <Badge tone={GLOBAL_ROLE_TONE[role]}>{formatGlobalRoleLabel(role)}</Badge>;
}
