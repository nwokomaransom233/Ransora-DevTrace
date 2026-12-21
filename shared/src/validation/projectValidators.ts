import {
  isProjectStatus,
  PROJECT_STATUSES,
  type ProjectFilterParams,
  type ProjectStatus,
  type SanitizedProjectPatchPayload,
  type SanitizedProjectPayload,
} from '../contracts/project.js';
import {
  ALLOWED_PROJECT_PATCH_FIELDS,
  DEFAULT_PROJECT_STATUS,
  isPlainObject,
  PROJECT_DESCRIPTION_MAX_LENGTH,
  PROJECT_NAME_MAX_LENGTH,
  PROJECT_NAME_MIN_LENGTH,
  type ValidationResult,
} from './constants.js';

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

  if (errors.length > 0) {
    return { valid: false, errors };
  }

  return {
    valid: true,
    value: filters,
    errors: [],
  };
}
