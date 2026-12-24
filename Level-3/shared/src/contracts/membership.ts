/**
 * Project membership roles and collaborator DTOs for multi-user access control.
 */

export const PROJECT_ROLES = ['owner', 'editor', 'viewer'] as const;
export type ProjectRole = (typeof PROJECT_ROLES)[number];

export const ASSIGNABLE_PROJECT_ROLES = ['editor', 'viewer'] as const;
export type AssignableProjectRole = (typeof ASSIGNABLE_PROJECT_ROLES)[number];

export const DEFAULT_ASSIGNABLE_PROJECT_ROLE: AssignableProjectRole = 'editor';

export const PROJECT_ROLE_LABELS: Readonly<Record<ProjectRole, string>> = {
  owner: 'Owner',
  editor: 'Editor',
  viewer: 'Viewer',
};

export interface ProjectRoleOption {
  readonly value: ProjectRole;
  readonly label: string;
}

export const PROJECT_ROLE_OPTIONS: readonly ProjectRoleOption[] = PROJECT_ROLES.map(
  (value) => ({
    value,
    label: PROJECT_ROLE_LABELS[value],
  }),
);

export const ASSIGNABLE_PROJECT_ROLE_OPTIONS: readonly ProjectRoleOption[] =
  ASSIGNABLE_PROJECT_ROLES.map((value) => ({
    value,
    label: PROJECT_ROLE_LABELS[value],
  }));

export function isProjectRole(value: unknown): value is ProjectRole {
  return (
    typeof value === 'string' && (PROJECT_ROLES as readonly string[]).includes(value)
  );
}

export function isAssignableProjectRole(value: unknown): value is AssignableProjectRole {
  return (
    typeof value === 'string' &&
    (ASSIGNABLE_PROJECT_ROLES as readonly string[]).includes(value)
  );
}

export function formatProjectRole(role: string): string {
  if (isProjectRole(role)) {
    return PROJECT_ROLE_LABELS[role];
  }
  return role;
}

export interface ProjectMember {
  projectId: number;
  userId: number;
  userName: string;
  userEmail: string;
  role: ProjectRole;
  addedAt: string;
}

export interface AddProjectMemberInput {
  userId: number;
  role?: AssignableProjectRole;
}

export interface SanitizedAddProjectMemberPayload {
  userId: number;
  role: AssignableProjectRole;
}

export interface UpdateProjectMemberRoleInput {
  role: AssignableProjectRole;
}

export interface SanitizedUpdateProjectMemberRolePayload {
  role: AssignableProjectRole;
}

export interface ProjectPermissions {
  readonly canRead: true;
  readonly canEditTasks: boolean;
  readonly canManageProject: boolean;
  readonly canManageMembers: boolean;
  readonly canTransferOwnership: boolean;
}

export interface ProjectMembershipSummary {
  readonly projectId: number;
  readonly userId: number;
  readonly role: ProjectRole;
  readonly permissions: ProjectPermissions;
}

export interface RemoveProjectMemberConfirmationPayload {
  projectId: number;
  userId: number;
  removed: true;
}
