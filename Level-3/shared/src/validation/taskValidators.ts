import {
  isTaskPriority,
  isTaskStatus,
  type SanitizedAssignTaskPayload,
  type SanitizedTaskPatchPayload,
  type SanitizedTaskPayload,
  type SanitizedUpdateTaskStatusPayload,
  TASK_PRIORITIES,
  TASK_STATUSES,
  type TaskFilterParams,
  type TaskPriority,
  type TaskSearchQueryParams,
  type TaskStatus,
  type TaskSummaryQueryParams,
} from '../contracts/task.js';
import {
  ALLOWED_TASK_PATCH_FIELDS,
  DEFAULT_TASK_PRIORITY,
  DEFAULT_TASK_STATUS,
  isPlainObject,
  TASK_DESCRIPTION_MAX_LENGTH,
  TASK_SEARCH_MAX_LENGTH,
  TASK_TITLE_MAX_LENGTH,
  TASK_TITLE_MIN_LENGTH,
  type ValidationResult,
} from './constants.js';
import {
  isPositiveSafeInteger,
  isValidIsoDate,
  parsePositiveIntParam,
} from './dateUtils.js';
import { parsePaginationQueryParams } from './paginationValidators.js';

function validateProjectIdField(rawProjectId: unknown, errors: string[]): number {
  if (!isPositiveSafeInteger(rawProjectId)) {
    errors.push('projectId must be a positive integer.');
    return 0;
  }
  return rawProjectId;
}

function validateTitleField(rawTitle: unknown, errors: string[]): string {
  if (typeof rawTitle !== 'string') {
    errors.push(
      `title must be between ${TASK_TITLE_MIN_LENGTH} and ${TASK_TITLE_MAX_LENGTH} characters.`,
    );
    return '';
  }

  const trimmed = rawTitle.trim();
  if (trimmed.length < TASK_TITLE_MIN_LENGTH || trimmed.length > TASK_TITLE_MAX_LENGTH) {
    errors.push(
      `title must be between ${TASK_TITLE_MIN_LENGTH} and ${TASK_TITLE_MAX_LENGTH} characters.`,
    );
  }

  return trimmed;
}

function validateDescriptionField(rawDescription: unknown, errors: string[]): string {
  if (rawDescription === undefined || rawDescription === null) {
    return '';
  }

  if (typeof rawDescription !== 'string') {
    errors.push('description must be a string.');
    return '';
  }

  const trimmed = rawDescription.trim();
  if (trimmed.length > TASK_DESCRIPTION_MAX_LENGTH) {
    errors.push(`description must not exceed ${TASK_DESCRIPTION_MAX_LENGTH} characters.`);
  }

  return trimmed;
}

function validateStatusField(rawStatus: unknown, errors: string[]): TaskStatus {
  if (rawStatus === undefined) {
    return DEFAULT_TASK_STATUS;
  }

  if (!isTaskStatus(rawStatus)) {
    errors.push(`status must be one of: ${TASK_STATUSES.join(', ')}.`);
    return DEFAULT_TASK_STATUS;
  }

  return rawStatus;
}

function validatePriorityField(rawPriority: unknown, errors: string[]): TaskPriority {
  if (rawPriority === undefined) {
    return DEFAULT_TASK_PRIORITY;
  }

  if (!isTaskPriority(rawPriority)) {
    errors.push(`priority must be one of: ${TASK_PRIORITIES.join(', ')}.`);
    return DEFAULT_TASK_PRIORITY;
  }

  return rawPriority;
}

function validateAssigneeIdField(
  rawAssigneeId: unknown,
  errors: string[],
): number | null {
  if (rawAssigneeId === undefined || rawAssigneeId === null || rawAssigneeId === '') {
    return null;
  }

  if (!isPositiveSafeInteger(rawAssigneeId)) {
    errors.push('assigneeId must be a positive integer or null.');
    return null;
  }

  return rawAssigneeId;
}

function validateDueDateField(rawDueDate: unknown, errors: string[]): string | null {
  if (rawDueDate === undefined || rawDueDate === null) {
    return null;
  }

  if (typeof rawDueDate !== 'string') {
    errors.push('dueDate must be a valid calendar date in YYYY-MM-DD format.');
    return null;
  }

  const trimmed = rawDueDate.trim();
  if (trimmed === '') {
    return null;
  }

  if (!isValidIsoDate(trimmed)) {
    errors.push('dueDate must be a valid calendar date in YYYY-MM-DD format.');
    return null;
  }

  return trimmed;
}

/**
 * Validates and sanitizes payload for `POST /api/tasks`.
 */
export function validateCreateTask(
  input: unknown,
): ValidationResult<SanitizedTaskPayload> {
  if (!isPlainObject(input)) {
    return {
      valid: false,
      errors: ['Request payload must be a plain JSON object.'],
    };
  }

  const errors: string[] = [];
  const projectId = validateProjectIdField(input.projectId, errors);
  const title = validateTitleField(input.title, errors);
  const description = validateDescriptionField(input.description, errors);
  const status = validateStatusField(input.status, errors);
  const priority = validatePriorityField(input.priority, errors);
  const assigneeId = validateAssigneeIdField(input.assigneeId, errors);
  const dueDate = validateDueDateField(input.dueDate, errors);

  if (errors.length > 0) {
    return { valid: false, errors };
  }

  return {
    valid: true,
    value: {
      projectId,
      title,
      description,
      status,
      priority,
      assigneeId,
      dueDate,
    },
    errors: [],
  };
}

/**
 * Validates and sanitizes full replacement payload for `PUT /api/tasks/:id`.
 */
export function validateReplaceTask(
  input: unknown,
): ValidationResult<SanitizedTaskPayload> {
  return validateCreateTask(input);
}

/**
 * Validates and sanitizes partial update payload for `PATCH /api/tasks/:id`.
 */
export function validatePatchTask(
  input: unknown,
): ValidationResult<SanitizedTaskPatchPayload> {
  if (!isPlainObject(input)) {
    return {
      valid: false,
      errors: ['Request payload must be a plain JSON object.'],
    };
  }

  const providedFields = ALLOWED_TASK_PATCH_FIELDS.filter(
    (field) => field in input && input[field] !== undefined,
  );

  if (providedFields.length === 0) {
    return {
      valid: false,
      errors: [
        `At least one updatable task field (${ALLOWED_TASK_PATCH_FIELDS.join(', ')}) must be provided.`,
      ],
    };
  }

  const errors: string[] = [];
  const sanitized: SanitizedTaskPatchPayload = {};

  if ('projectId' in input && input.projectId !== undefined) {
    sanitized.projectId = validateProjectIdField(input.projectId, errors);
  }

  if ('title' in input && input.title !== undefined) {
    sanitized.title = validateTitleField(input.title, errors);
  }

  if ('description' in input && input.description !== undefined) {
    sanitized.description = validateDescriptionField(input.description, errors);
  }

  if ('status' in input && input.status !== undefined) {
    if (!isTaskStatus(input.status)) {
      errors.push(`status must be one of: ${TASK_STATUSES.join(', ')}.`);
    } else {
      sanitized.status = input.status;
    }
  }

  if ('priority' in input && input.priority !== undefined) {
    if (!isTaskPriority(input.priority)) {
      errors.push(`priority must be one of: ${TASK_PRIORITIES.join(', ')}.`);
    } else {
      sanitized.priority = input.priority;
    }
  }

  if ('assigneeId' in input && input.assigneeId !== undefined) {
    sanitized.assigneeId = validateAssigneeIdField(input.assigneeId, errors);
  }

  if ('dueDate' in input && input.dueDate !== undefined) {
    sanitized.dueDate = validateDueDateField(input.dueDate, errors);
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

function parseCommonTaskFilters(
  query: Record<string, unknown>,
  errors: string[],
): Omit<TaskFilterParams, 'search'> {
  const pagination = parsePaginationQueryParams(query, errors);
  const filters: Omit<TaskFilterParams, 'search'> = { ...pagination };

  const rawStatus = query.status;
  if (rawStatus !== undefined && rawStatus !== '') {
    if (!isTaskStatus(rawStatus)) {
      errors.push(`status must be one of: ${TASK_STATUSES.join(', ')}.`);
    } else {
      filters.status = rawStatus;
    }
  }

  const rawPriority = query.priority;
  if (rawPriority !== undefined && rawPriority !== '') {
    if (!isTaskPriority(rawPriority)) {
      errors.push(`priority must be one of: ${TASK_PRIORITIES.join(', ')}.`);
    } else {
      filters.priority = rawPriority;
    }
  }

  const rawProjectId = query.projectId;
  if (rawProjectId !== undefined && rawProjectId !== '') {
    const parsedProjectId = parsePositiveIntParam(rawProjectId);
    if (parsedProjectId === null) {
      errors.push('projectId must be a positive integer.');
    } else {
      filters.projectId = parsedProjectId;
    }
  }

  const rawAssigneeId = query.assigneeId;
  if (rawAssigneeId !== undefined && rawAssigneeId !== '') {
    const parsedAssigneeId = parsePositiveIntParam(rawAssigneeId);
    if (parsedAssigneeId === null) {
      errors.push('assigneeId must be a positive integer.');
    } else {
      filters.assigneeId = parsedAssigneeId;
    }
  }

  return filters;
}

/**
 * Validates query string parameters for `GET /api/tasks`.
 */
export function validateTaskQuery(query: unknown): ValidationResult<TaskFilterParams> {
  if (!isPlainObject(query)) {
    return {
      valid: false,
      errors: ['Query parameters must be an object.'],
    };
  }

  const errors: string[] = [];
  const filters: TaskFilterParams = { ...parseCommonTaskFilters(query, errors) };

  const rawSearch = query.search;
  if (rawSearch !== undefined) {
    if (typeof rawSearch !== 'string') {
      errors.push('search must be a string.');
    } else {
      const trimmedSearch = rawSearch.trim();
      if (trimmedSearch.length > TASK_SEARCH_MAX_LENGTH) {
        errors.push(`search must not exceed ${TASK_SEARCH_MAX_LENGTH} characters.`);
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
 * Validates query string parameters for `GET /api/tasks/search`.
 */
export function validateTaskSearchQuery(
  query: unknown,
): ValidationResult<TaskSearchQueryParams> {
  if (!isPlainObject(query)) {
    return {
      valid: false,
      errors: ['Query parameters must be an object.'],
    };
  }

  const errors: string[] = [];
  const commonFilters = parseCommonTaskFilters(query, errors);

  const rawTerm = query.q !== undefined ? query.q : query.search;
  let searchText = '';
  if (typeof rawTerm !== 'string' || rawTerm.trim() === '') {
    errors.push('Search query (q or search) is required.');
  } else {
    const trimmed = rawTerm.trim();
    if (trimmed.length > TASK_SEARCH_MAX_LENGTH) {
      errors.push(`search must not exceed ${TASK_SEARCH_MAX_LENGTH} characters.`);
    } else {
      searchText = trimmed;
    }
  }

  if (errors.length > 0) {
    return { valid: false, errors };
  }

  return {
    valid: true,
    value: {
      ...commonFilters,
      query: searchText,
    },
    errors: [],
  };
}

/**
 * Validates payload for `PATCH /api/tasks/:id/status`.
 */
export function validateUpdateTaskStatus(
  input: unknown,
): ValidationResult<SanitizedUpdateTaskStatusPayload> {
  if (!isPlainObject(input)) {
    return {
      valid: false,
      errors: ['Request payload must be a plain JSON object.'],
    };
  }

  if (!isTaskStatus(input.status)) {
    return {
      valid: false,
      errors: [`status must be one of: ${TASK_STATUSES.join(', ')}.`],
    };
  }

  return {
    valid: true,
    value: { status: input.status },
    errors: [],
  };
}

/**
 * Validates payload for `PATCH /api/tasks/:id/assignee`.
 * Allows `assigneeId: null` to explicitly unassign a task.
 */
export function validateAssignTask(
  input: unknown,
): ValidationResult<SanitizedAssignTaskPayload> {
  if (!isPlainObject(input)) {
    return {
      valid: false,
      errors: ['Request payload must be a plain JSON object.'],
    };
  }

  if (!Object.prototype.hasOwnProperty.call(input, 'assigneeId')) {
    return {
      valid: false,
      errors: ['assigneeId field is required (positive integer or null).'],
    };
  }

  if (input.assigneeId === null) {
    return {
      valid: true,
      value: { assigneeId: null },
      errors: [],
    };
  }

  if (!isPositiveSafeInteger(input.assigneeId)) {
    return {
      valid: false,
      errors: ['assigneeId must be a positive integer or null.'],
    };
  }

  return {
    valid: true,
    value: { assigneeId: input.assigneeId },
    errors: [],
  };
}

/**
 * Validates optional query parameters for `GET /api/tasks/summary (?projectId=)`.
 */
export function validateTaskSummaryQuery(
  query: unknown,
): ValidationResult<TaskSummaryQueryParams> {
  if (!isPlainObject(query)) {
    return {
      valid: false,
      errors: ['Query parameters must be an object.'],
    };
  }

  const errors: string[] = [];
  const params: TaskSummaryQueryParams = {};

  const rawProjectId = query.projectId;
  if (rawProjectId !== undefined && rawProjectId !== '') {
    const parsedProjectId = parsePositiveIntParam(rawProjectId);
    if (parsedProjectId === null) {
      errors.push('projectId must be a positive integer.');
    } else {
      params.projectId = parsedProjectId;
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
