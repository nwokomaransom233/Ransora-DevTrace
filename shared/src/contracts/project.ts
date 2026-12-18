/**
 * Relational Project domain entity, status enums, display labels, and DTOs.
 */

export const PROJECT_STATUSES = ['active', 'completed', 'archived'] as const;
export type ProjectStatus = (typeof PROJECT_STATUSES)[number];

export const PROJECT_STATUS_LABELS: Readonly<Record<ProjectStatus, string>> = {
  active: 'Active',
  completed: 'Completed',
  archived: 'Archived',
};

export interface ProjectStatusOption {
  readonly value: ProjectStatus;
  readonly label: string;
}

export const PROJECT_STATUS_OPTIONS: readonly ProjectStatusOption[] = PROJECT_STATUSES.map(
  (value) => ({
    value,
    label: PROJECT_STATUS_LABELS[value],
  }),
);

export function isProjectStatus(value: unknown): value is ProjectStatus {
  return typeof value === 'string' && (PROJECT_STATUSES as readonly string[]).includes(value);
}

export function formatProjectStatus(status: string): string {
  if (isProjectStatus(status)) {
    return PROJECT_STATUS_LABELS[status];
  }
  return status;
}

export interface Project {
  id: number;
  name: string;
  description: string;
  status: ProjectStatus;
  taskCount: number;
  completedTaskCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface CreateProjectInput {
  name: string;
  description?: string | null;
  status?: ProjectStatus;
}

export interface ReplaceProjectInput {
  name: string;
  description?: string | null;
  status?: ProjectStatus;
}

export interface PatchProjectInput {
  name?: string;
  description?: string | null;
  status?: ProjectStatus;
}

export interface SanitizedProjectPayload {
  name: string;
  description: string;
  status: ProjectStatus;
}

export interface SanitizedProjectPatchPayload {
  name?: string;
  description?: string;
  status?: ProjectStatus;
}

export interface ProjectFilterParams {
  status?: ProjectStatus;
}
