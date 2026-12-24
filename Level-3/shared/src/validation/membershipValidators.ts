import {
  ASSIGNABLE_PROJECT_ROLES,
  DEFAULT_ASSIGNABLE_PROJECT_ROLE,
  isAssignableProjectRole,
  type SanitizedAddProjectMemberPayload,
  type SanitizedUpdateProjectMemberRolePayload,
} from '../contracts/membership.js';
import { isPlainObject, type ValidationResult } from './constants.js';
import { isPositiveSafeInteger } from './dateUtils.js';

/**
 * Validates collaborator invite payload (`POST /api/projects/:id/members`).
 * Only `'editor'` and `'viewer'` are assignable; `'owner'` is owned by project creation.
 */
export function validateAddProjectMember(
  input: unknown,
): ValidationResult<SanitizedAddProjectMemberPayload> {
  if (!isPlainObject(input)) {
    return {
      valid: false,
      errors: ['Request payload must be a plain JSON object.'],
    };
  }

  const errors: string[] = [];

  if (!isPositiveSafeInteger(input.userId)) {
    errors.push('userId must be a positive integer.');
  }

  let role = DEFAULT_ASSIGNABLE_PROJECT_ROLE;
  if (input.role !== undefined) {
    if (!isAssignableProjectRole(input.role)) {
      errors.push(`role must be one of: ${ASSIGNABLE_PROJECT_ROLES.join(', ')}.`);
    } else {
      role = input.role;
    }
  }

  if (errors.length > 0) {
    return { valid: false, errors };
  }

  return {
    valid: true,
    value: {
      userId: input.userId as number,
      role,
    },
    errors: [],
  };
}

/**
 * Validates member role change payload (`PATCH /api/projects/:id/members/:userId`).
 */
export function validateUpdateProjectMemberRole(
  input: unknown,
): ValidationResult<SanitizedUpdateProjectMemberRolePayload> {
  if (!isPlainObject(input)) {
    return {
      valid: false,
      errors: ['Request payload must be a plain JSON object.'],
    };
  }

  if (!isAssignableProjectRole(input.role)) {
    return {
      valid: false,
      errors: [`role must be one of: ${ASSIGNABLE_PROJECT_ROLES.join(', ')}.`],
    };
  }

  return {
    valid: true,
    value: { role: input.role },
    errors: [],
  };
}
