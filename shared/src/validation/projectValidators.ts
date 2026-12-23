import {
  isProjectStatus,
  PROJECT_STATUSES,
  type ProjectFilterParams,
  type ProjectSearchQueryParams,
  type ProjectStatus,
  type SanitizedProjectPatchPayload,
  type SanitizedProjectPayload,
  type SanitizedTransferOwnershipPayload,
} from '../contracts/project.js';
import {
  ALLOWED_PROJECT_PATCH_FIELDS,
  DEFAULT_PROJECT_STATUS,
  isPlainObject,
  PROJECT_DESCRIPTION_MAX_LENGTH,
  PROJECT_NAME_MAX_LENGTH,
  PROJECT_NAME_MIN_LENGTH,
  PROJECT_SEARCH_MAX_LENGTH,
  type ValidationResult,
} from './constants.js';
import { isPositiveSafeInteger } from './dateUtils.js';

function validateProjectNameField(rawName: unknown, errors: string[]): string {
  if (typeof rawName !== 'string') {
    errors.push(
      `name must be between ${PROJECT_NAME_MIN_LENGTH} and ${PROJECT_NAME_MAX_LENGTH} characters.`,
    );
    return '';
  }

  const trimmed = rawName.trim();
  if (
    trimmed.length < PROJECT_NAME_MIN_LENGTH ||
    trimmed.length > PROJECT_NAME_MAX_LENGTH
  ) {
    errors.push(
      `name must be between ${PROJECT_NAME_MIN_LENGTH} and ${PROJECT_NAME_MAX_LENGTH} characters.`,
    );
  }

  return trimmed;
}

function validateProjectDescriptionField(
  rawDescription: unknown,
  errors: string[],
): string {
  if (rawDescription === undefined || rawDescription === null) {
    return '';
  }

  if (typeof rawDescription !== 'string') {
    errors.push('description must be a string.');
    return '';
  }

  const trimmed = rawDescription.trim();
  if (trimmed.length > PROJECT_DESCRIPTION_MAX_LENGTH) {
    errors.push(
      `description must not exceed ${PROJECT_DESCRIPTION_MAX_LENGTH} characters.`,
    );
  }

  return trimmed;
}

function validateProjectStatusField(rawStatus: unknown, errors: string[]): ProjectStatus {
  if (rawStatus === undefined) {
    return DEFAULT_PROJECT_STATUS;
  }

  if (!isProjectStatus(rawStatus)) {
    errors.push(`status must be one of: ${PROJECT_STATUSES.join(', ')}.`);
    return DEFAULT_PROJECT_STATUS;
  }

  return rawStatus;
}

/**
 * Validates and sanitizes payload for `POST /api/projects`.
 */
export function validateCreateProject(
  input: unknown,
): ValidationResult<SanitizedProjectPayload> {
  if (!isPlainObject(input)) {
    return {
      valid: false,
      errors: ['Request payload must be a plain JSON object.'],
    };
  }

  const errors: string[] = [];
  const name = validateProjectNameField(input.name, errors);
  const description = validateProjectDescriptionField(input.description, errors);
  const status = validateProjectStatusField(input.status, errors);

  if (errors.length > 0) {
    return { valid: false, errors };
  }

  return {
    valid: true,
    value: { name, description, status },
    errors: [],
  };
}

/**
 * Validates and sanitizes full replacement payload for `PUT /api/projects/:id`.
 */
export function validateReplaceProject(
  input: unknown,
): ValidationResult<SanitizedProjectPayload> {
  return validateCreateProject(input);
}

/**
 * Validates and sanitizes partial update payload for `PATCH /api/projects/:id`.
 */
export function validatePatchProject(
  input: unknown,
): ValidationResult<SanitizedProjectPatchPayload> {
  if (!isPlainObject(input)) {
    return {
      valid: false,
      errors: ['Request payload must be a plain JSON object.'],
    };
  }

  const providedFields = ALLOWED_PROJECT_PATCH_FIELDS.filter(
    (field) => field in input && input[field] !== undefined,
  );

  if (providedFields.length === 0) {
    return {
      valid: false,
      errors: [
        `At least one updatable project field (${ALLOWED_PROJECT_PATCH_FIELDS.join(', ')}) must be provided.`,
      ],
    };
  }

  const errors: string[] = [];
  const sanitized: SanitizedProjectPatchPayload = {};

  if ('name' in input && input.name !== undefined) {
    sanitized.name = validateProjectNameField(input.name, errors);
  }

  if ('description' in input && input.description !== undefined) {
    sanitized.description = validateProjectDescriptionField(input.description, errors);
  }

  if ('status' in input && input.status !== undefined) {
    if (!isProjectStatus(input.status)) {
      errors.push(`status must be one of: ${PROJECT_STATUSES.join(', ')}.`);
    } else {
      sanitized.status = input.status;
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
 * Validates query string parameters for `GET /api/projects`.
 */
export function validateProjectQuery(
  query: unknown,
): ValidationResult<ProjectFilterParams> {
  if (!isPlainObject(query)) {
    return {
      valid: false,
      errors: ['Query parameters must be an object.'],
    };
  }

  const errors: string[] = [];
  const filters: ProjectFilterParams = {};

  const rawStatus = query.status;
  if (rawStatus !== undefined && rawStatus !== '') {
    if (!isProjectStatus(rawStatus)) {
      errors.push(`status must be one of: ${PROJECT_STATUSES.join(', ')}.`);
    } else {
      filters.status = rawStatus;
    }
  }

  const rawSearch = query.search;
  if (rawSearch !== undefined) {
    if (typeof rawSearch !== 'string') {
      errors.push('search must be a string.');
    } else {
      const trimmedSearch = rawSearch.trim();
      if (trimmedSearch.length > PROJECT_SEARCH_MAX_LENGTH) {
        errors.push(`search must not exceed ${PROJECT_SEARCH_MAX_LENGTH} characters.`);
      } else if (trimmedSearch.length > 0) {
        filters.search = trimmedSearch;
      }
    }
  }

  if (errors.length > 0) {
    return { valid: false, errors };
  }

  return {
    valid: true,
    value: filters,
    errors: [],
  };
}

/**
 * Validates query string parameters for `GET /api/projects/search`.
 * Requires non-empty search text (`q` or `search`) up to `PROJECT_SEARCH_MAX_LENGTH`.
 */
export function validateProjectSearchQuery(
  query: unknown,
): ValidationResult<ProjectSearchQueryParams> {
  if (!isPlainObject(query)) {
    return {
      valid: false,
      errors: ['Query parameters must be an object.'],
    };
  }

  const errors: string[] = [];
  const rawTerm = query.q !== undefined ? query.q : query.search;
  let searchText = '';

  if (typeof rawTerm !== 'string' || rawTerm.trim() === '') {
    errors.push('Search query (q or search) is required.');
  } else {
    const trimmed = rawTerm.trim();
    if (trimmed.length > PROJECT_SEARCH_MAX_LENGTH) {
      errors.push(`search must not exceed ${PROJECT_SEARCH_MAX_LENGTH} characters.`);
    } else {
      searchText = trimmed;
    }
  }

  let status: ProjectStatus | undefined;
  const rawStatus = query.status;
  if (rawStatus !== undefined && rawStatus !== '') {
    if (!isProjectStatus(rawStatus)) {
      errors.push(`status must be one of: ${PROJECT_STATUSES.join(', ')}.`);
    } else {
      status = rawStatus;
    }
  }

  if (errors.length > 0) {
    return { valid: false, errors };
  }

  return {
    valid: true,
    value: {
      query: searchText,
      ...(status !== undefined ? { status } : {}),
    },
    errors: [],
  };
}

/**
 * Validates payload for `POST /api/projects/:id/transfer-ownership`.
 */
export function validateTransferOwnership(
  input: unknown,
): ValidationResult<SanitizedTransferOwnershipPayload> {
  if (!isPlainObject(input)) {
    return {
      valid: false,
      errors: ['Request payload must be a plain JSON object.'],
    };
  }

  if (!isPositiveSafeInteger(input.newOwnerId)) {
    return {
      valid: false,
      errors: ['newOwnerId must be a positive integer.'],
    };
  }

  return {
    valid: true,
    value: { newOwnerId: input.newOwnerId },
    errors: [],
  };
}
