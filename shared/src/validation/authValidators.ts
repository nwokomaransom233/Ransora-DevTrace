import type {
  SanitizedChangePasswordPayload,
  SanitizedLoginPayload,
  SanitizedRegisterPayload,
} from '../contracts/auth.js';
import {
  type AdminUsersQueryParams,
  APPOINTABLE_GLOBAL_ROLES,
  GLOBAL_ROLES,
  isAppointableGlobalRole,
  isGlobalRole,
  type SanitizedAdminUpdateUserPayload,
  type SanitizedUpdateProfileNamePayload,
  type SanitizedUpdateProfilePayload,
  type SanitizedUpdateUserRolePayload,
  type SanitizedUpdateUserStatusPayload,
  type UserSearchQueryParams,
} from '../contracts/user.js';
import {
  ALLOWED_ADMIN_USER_PATCH_FIELDS,
  ALLOWED_PROFILE_PATCH_FIELDS,
  isPlainObject,
  USER_EMAIL_MAX_LENGTH,
  USER_NAME_MAX_LENGTH,
  USER_NAME_MIN_LENGTH,
  USER_PASSWORD_MAX_LENGTH,
  USER_PASSWORD_MIN_LENGTH,
  USER_SEARCH_MAX_LENGTH,
  type ValidationResult,
} from './constants.js';
import { parseBooleanQueryParam, parsePositiveIntParam } from './dateUtils.js';
import { parsePaginationQueryParams } from './paginationValidators.js';

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function validateUserName(rawName: unknown, errors: string[]): string {
  if (typeof rawName !== 'string') {
    errors.push(
      `name must be between ${USER_NAME_MIN_LENGTH} and ${USER_NAME_MAX_LENGTH} characters.`,
    );
    return '';
  }

  const trimmed = rawName.trim();
  if (trimmed.length < USER_NAME_MIN_LENGTH || trimmed.length > USER_NAME_MAX_LENGTH) {
    errors.push(
      `name must be between ${USER_NAME_MIN_LENGTH} and ${USER_NAME_MAX_LENGTH} characters.`,
    );
  }

  return trimmed;
}

function validateUserEmail(rawEmail: unknown, errors: string[]): string {
  if (typeof rawEmail !== 'string') {
    errors.push('email must be a valid email address.');
    return '';
  }

  const normalized = rawEmail.trim().toLowerCase();
  if (
    normalized.length === 0 ||
    normalized.length > USER_EMAIL_MAX_LENGTH ||
    !EMAIL_PATTERN.test(normalized)
  ) {
    errors.push(
      `email must be a valid email address not exceeding ${USER_EMAIL_MAX_LENGTH} characters.`,
    );
  }

  return normalized;
}

function validatePasswordFormat(
  rawPassword: unknown,
  fieldName: string,
  errors: string[],
  options: { enforceMinLength: boolean },
): string {
  if (typeof rawPassword !== 'string') {
    errors.push(`${fieldName} must be a string.`);
    return '';
  }

  if (rawPassword.length === 0 || rawPassword.trim().length === 0) {
    errors.push(`${fieldName} is required.`);
    return '';
  }

  if (rawPassword.length > USER_PASSWORD_MAX_LENGTH) {
    errors.push(`${fieldName} must not exceed ${USER_PASSWORD_MAX_LENGTH} characters.`);
    return '';
  }

  if (options.enforceMinLength && rawPassword.length < USER_PASSWORD_MIN_LENGTH) {
    errors.push(
      `${fieldName} must be at least ${USER_PASSWORD_MIN_LENGTH} characters long.`,
    );
  }

  return rawPassword;
}

/**
 * Validates a single strong password using canonical registration/recovery constraints
 * without altering whitespace or logging input.
 */
export function validateStrongPassword(
  rawPassword: unknown,
  fieldName = 'password',
): ValidationResult<string> {
  const errors: string[] = [];
  const password = validatePasswordFormat(rawPassword, fieldName, errors, {
    enforceMinLength: true,
  });

  if (errors.length > 0) {
    return { valid: false, errors };
  }

  return {
    valid: true,
    value: password,
    errors: [],
  };
}

/**
 * Validates and sanitizes registration payloads (`POST /api/auth/register`).
 * Normalizes `name` (trimmed) and `email` (trimmed + lowercased) while preserving
 * raw password characters without silent whitespace mutation.
 */
export function validateRegisterInput(
  input: unknown,
): ValidationResult<SanitizedRegisterPayload> {
  if (!isPlainObject(input)) {
    return {
      valid: false,
      errors: ['Request payload must be a plain JSON object.'],
    };
  }

  const errors: string[] = [];
  if (Object.prototype.hasOwnProperty.call(input, 'role') && input.role !== undefined) {
    errors.push('Public registration does not allow specifying an account role.');
  }
  const name = validateUserName(input.name, errors);
  const email = validateUserEmail(input.email, errors);
  const password = validatePasswordFormat(input.password, 'password', errors, {
    enforceMinLength: true,
  });

  if (errors.length > 0) {
    return { valid: false, errors };
  }

  return {
    valid: true,
    value: { name, email, password },
    errors: [],
  };
}

/**
 * Validates and sanitizes login payloads (`POST /api/auth/login`).
 */
export function validateLoginInput(
  input: unknown,
): ValidationResult<SanitizedLoginPayload> {
  if (!isPlainObject(input)) {
    return {
      valid: false,
      errors: ['Request payload must be a plain JSON object.'],
    };
  }

  const errors: string[] = [];
  const email = validateUserEmail(input.email, errors);
  const password = validatePasswordFormat(input.password, 'password', errors, {
    enforceMinLength: false,
  });

  if (errors.length > 0) {
    return { valid: false, errors };
  }

  return {
    valid: true,
    value: { email, password },
    errors: [],
  };
}

/**
 * Validates self-service profile updates (`PATCH /api/auth/me`).
 * Changing password requires both `currentPassword` and `newPassword`.
 */
export function validateUpdateProfileInput(
  input: unknown,
): ValidationResult<SanitizedUpdateProfilePayload> {
  if (!isPlainObject(input)) {
    return {
      valid: false,
      errors: ['Request payload must be a plain JSON object.'],
    };
  }

  const providedFields = ALLOWED_PROFILE_PATCH_FIELDS.filter(
    (field) => field in input && input[field] !== undefined,
  );

  if (providedFields.length === 0) {
    return {
      valid: false,
      errors: [
        'At least one updatable profile field (name or password) must be provided.',
      ],
    };
  }

  const errors: string[] = [];
  const sanitized: SanitizedUpdateProfilePayload = {};

  if ('name' in input && input.name !== undefined) {
    sanitized.name = validateUserName(input.name, errors);
  }

  const hasCurrent = 'currentPassword' in input && input.currentPassword !== undefined;
  const hasNew = 'newPassword' in input && input.newPassword !== undefined;

  if (hasCurrent || hasNew) {
    if (!hasCurrent) {
      errors.push('currentPassword is required when setting a newPassword.');
    } else {
      sanitized.currentPassword = validatePasswordFormat(
        input.currentPassword,
        'currentPassword',
        errors,
        { enforceMinLength: false },
      );
    }

    if (!hasNew) {
      errors.push('newPassword is required when currentPassword is provided.');
    } else {
      sanitized.newPassword = validatePasswordFormat(
        input.newPassword,
        'newPassword',
        errors,
        { enforceMinLength: true },
      );
    }
  }

  if (errors.length > 0) {
    return { valid: false, errors };
  }

  return {
    valid: true,
    value: sanitized,
    errors: [],
  };
}

/**
 * Validates admin user role/status updates (`PATCH /api/admin/users/:id`).
 */
export function validateAdminUpdateUserInput(
  input: unknown,
): ValidationResult<SanitizedAdminUpdateUserPayload> {
  if (!isPlainObject(input)) {
    return {
      valid: false,
      errors: ['Request payload must be a plain JSON object.'],
    };
  }

  const providedFields = ALLOWED_ADMIN_USER_PATCH_FIELDS.filter(
    (field) => field in input && input[field] !== undefined,
  );

  if (providedFields.length === 0) {
    return {
      valid: false,
      errors: ['At least one updatable user field (role, isActive) must be provided.'],
    };
  }

  const errors: string[] = [];
  const sanitized: SanitizedAdminUpdateUserPayload = {};

  if ('role' in input && input.role !== undefined) {
    if (!isAppointableGlobalRole(input.role)) {
      errors.push(`role must be one of: ${APPOINTABLE_GLOBAL_ROLES.join(', ')}.`);
    } else {
      sanitized.role = input.role;
    }
  }

  if ('isActive' in input && input.isActive !== undefined) {
    const parsedActive = parseBooleanQueryParam(input.isActive);
    if (typeof input.isActive !== 'boolean' || parsedActive === null) {
      errors.push('isActive must be a boolean.');
    } else {
      sanitized.isActive = parsedActive;
    }
  }

  if (errors.length > 0) {
    return { valid: false, errors };
  }

  return {
    valid: true,
    value: sanitized,
    errors: [],
  };
}

/**
 * Validates query string parameters for `GET /api/users/search`.
 */
export function validateUserSearchQuery(
  query: unknown,
): ValidationResult<UserSearchQueryParams> {
  if (!isPlainObject(query)) {
    return {
      valid: false,
      errors: ['Query parameters must be an object.'],
    };
  }

  const errors: string[] = [];
  const params: UserSearchQueryParams = {};

  const rawQuery = query.q;
  if (rawQuery !== undefined) {
    if (typeof rawQuery !== 'string') {
      errors.push('q must be a string.');
    } else {
      const trimmed = rawQuery.trim();
      if (trimmed.length > USER_SEARCH_MAX_LENGTH) {
        errors.push(`q must not exceed ${USER_SEARCH_MAX_LENGTH} characters.`);
      } else if (trimmed.length > 0) {
        params.q = trimmed;
      }
    }
  }

  const rawLimit = query.limit;
  if (rawLimit !== undefined && rawLimit !== '') {
    const limit = parsePositiveIntParam(rawLimit);
    if (limit === null || limit > 25) {
      errors.push('limit must be an integer between 1 and 25.');
    } else {
      params.limit = limit;
    }
  }

  if (errors.length > 0) {
    return { valid: false, errors };
  }

  return {
    valid: true,
    value: params,
    errors: [],
  };
}

/**
 * Validates query string parameters for `GET /api/admin/users`.
 */
export function validateAdminUsersQuery(
  query: unknown,
): ValidationResult<AdminUsersQueryParams> {
  if (!isPlainObject(query)) {
    return {
      valid: false,
      errors: ['Query parameters must be an object.'],
    };
  }

  const errors: string[] = [];
  const pagination = parsePaginationQueryParams(query, errors);
  const params: AdminUsersQueryParams = { ...pagination };

  const rawRole = query.role;
  if (rawRole !== undefined && rawRole !== '') {
    if (!isGlobalRole(rawRole)) {
      errors.push(`role must be one of: ${GLOBAL_ROLES.join(', ')}.`);
    } else {
      params.role = rawRole;
    }
  }

  const rawIsActive = query.isActive;
  if (rawIsActive !== undefined && rawIsActive !== '') {
    const parsedIsActive = parseBooleanQueryParam(rawIsActive);
    if (parsedIsActive === null) {
      errors.push('isActive must be a boolean (true or false).');
    } else {
      params.isActive = parsedIsActive;
    }
  }

  if (errors.length > 0) {
    return { valid: false, errors };
  }

  return {
    valid: true,
    value: params,
    errors: [],
  };
}

/**
 * Validates payload for `POST /api/auth/change-password`.
 */
export function validateChangePasswordInput(
  input: unknown,
): ValidationResult<SanitizedChangePasswordPayload> {
  if (!isPlainObject(input)) {
    return {
      valid: false,
      errors: ['Request payload must be a plain JSON object.'],
    };
  }

  const errors: string[] = [];
  const currentPassword = validatePasswordFormat(
    input.currentPassword,
    'currentPassword',
    errors,
    { enforceMinLength: false },
  );
  const newPassword = validatePasswordFormat(input.newPassword, 'newPassword', errors, {
    enforceMinLength: true,
  });

  if (errors.length === 0 && currentPassword === newPassword) {
    errors.push('newPassword must be different from currentPassword.');
  }

  if (errors.length > 0) {
    return { valid: false, errors };
  }

  return {
    valid: true,
    value: { currentPassword, newPassword },
    errors: [],
  };
}

/**
 * Validates self-service profile display name updates (`PATCH /api/users/me`).
 */
export function validateUpdateProfileNameInput(
  input: unknown,
): ValidationResult<SanitizedUpdateProfileNamePayload> {
  if (!isPlainObject(input)) {
    return {
      valid: false,
      errors: ['Request payload must be a plain JSON object.'],
    };
  }

  const errors: string[] = [];
  const name = validateUserName(input.name, errors);

  if (errors.length > 0) {
    return { valid: false, errors };
  }

  return {
    valid: true,
    value: { name },
    errors: [],
  };
}

/**
 * Validates payload for `PATCH /api/admin/users/:userId/status`.
 */
export function validateUpdateUserStatusInput(
  input: unknown,
): ValidationResult<SanitizedUpdateUserStatusPayload> {
  if (!isPlainObject(input)) {
    return {
      valid: false,
      errors: ['Request payload must be a plain JSON object.'],
    };
  }

  if (typeof input.isActive !== 'boolean') {
    return {
      valid: false,
      errors: ['isActive must be a boolean.'],
    };
  }

  return {
    valid: true,
    value: { isActive: input.isActive },
    errors: [],
  };
}

/**
 * Validates payload for `PATCH /api/admin/users/:userId/role`.
 * Explicitly restricts assignable roles to `admin` or `member`;
 * `super_admin` is never assignable through the HTTP governance API.
 */
export function validateUpdateUserRoleInput(
  input: unknown,
): ValidationResult<SanitizedUpdateUserRolePayload> {
  if (!isPlainObject(input)) {
    return {
      valid: false,
      errors: ['Request payload must be a plain JSON object.'],
    };
  }

  if (!isAppointableGlobalRole(input.role)) {
    return {
      valid: false,
      errors: [`role must be one of: ${APPOINTABLE_GLOBAL_ROLES.join(', ')}.`],
    };
  }

  return {
    valid: true,
    value: { role: input.role },
    errors: [],
  };
}
