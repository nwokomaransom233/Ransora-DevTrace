import type { NotificationQueryParams } from '../contracts/notification.js';
import { isPlainObject, type ValidationResult } from './constants.js';
import { parseBooleanQueryParam } from './dateUtils.js';
import { parsePaginationQueryParams } from './paginationValidators.js';

/**
 * Validates query parameters for `GET /api/notifications`.
 */
export function validateNotificationQuery(
  query: unknown,
): ValidationResult<NotificationQueryParams> {
  if (!isPlainObject(query)) {
    return {
      valid: false,
      errors: ['Query parameters must be an object.'],
    };
  }

  const errors: string[] = [];
  const pagination = parsePaginationQueryParams(query, errors);
  const params: NotificationQueryParams = { ...pagination };

  const rawUnreadOnly = query.unreadOnly;
  if (rawUnreadOnly !== undefined && rawUnreadOnly !== '') {
    const parsed = parseBooleanQueryParam(rawUnreadOnly);
    if (parsed === null) {
      errors.push('unreadOnly must be a boolean (true or false).');
    } else {
      params.unreadOnly = parsed;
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
