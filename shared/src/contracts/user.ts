/**
 * Public User DTOs and global role definitions.
 *
 * Strictly separated from internal database models: sensitive internal fields
 * such as password hashes or refresh-token hashes are never part of public DTOs.
 */

export const GLOBAL_ROLES = ['admin', 'member'] as const;
export type GlobalRole = (typeof GLOBAL_ROLES)[number];

export const DEFAULT_GLOBAL_ROLE: GlobalRole = 'member';

export const GLOBAL_ROLE_LABELS: Readonly<Record<GlobalRole, string>> = {
  admin: 'Admin',
  member: 'Member',
};

export interface GlobalRoleOption {
  readonly value: GlobalRole;
  readonly label: string;
}

export const GLOBAL_ROLE_OPTIONS: readonly GlobalRoleOption[] = GLOBAL_ROLES.map(
  (value) => ({
    value,
    label: GLOBAL_ROLE_LABELS[value],
  }),
);

export function isGlobalRole(value: unknown): value is GlobalRole {
  return typeof value === 'string' && (GLOBAL_ROLES as readonly string[]).includes(value);
}

export function formatGlobalRole(role: string): string {
  if (isGlobalRole(role)) {
    return GLOBAL_ROLE_LABELS[role];
  }
  return role;
}

/**
 * Public user representation safe for API responses and client state.
 */
export interface UserPublic {
  id: number;
  name: string;
  email: string;
  role: GlobalRole;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

/**
 * Minimal user reference returned in collaborator search & assignment pickers.
 */
export interface UserSummary {
  id: number;
  name: string;
  email: string;
}

export interface UpdateProfileInput {
  name?: string;
  currentPassword?: string;
  newPassword?: string;
}

export interface SanitizedUpdateProfilePayload {
  name?: string;
  currentPassword?: string;
  newPassword?: string;
}

export interface AdminUpdateUserInput {
  role?: GlobalRole;
  isActive?: boolean;
}

export interface SanitizedAdminUpdateUserPayload {
  role?: GlobalRole;
  isActive?: boolean;
}

export interface UserSearchQueryParams {
  q?: string;
  limit?: number;
}
