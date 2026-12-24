import {
  DEFAULT_PAGE_LIMIT,
  MAX_PAGE_LIMIT,
  MIN_PAGE_LIMIT,
  type PaginationQueryParams,
} from '../contracts/pagination.js';
import { parseNonNegativeIntParam, parsePositiveIntParam } from './dateUtils.js';

export interface NormalizedPagination {
  readonly limit: number;
  readonly offset: number;
  readonly page: number;
}

/**
 * Extracts and validates pagination query parameters (`limit`, `offset`, `page`).
 * If both `page` and `offset` are omitted, defaults to `limit=20, offset=0, page=1`.
 * Rejects supplying conflicting `page` and `offset` simultaneously.
 */
export function parsePaginationQueryParams(
  query: Record<string, unknown>,
  errors: string[],
): PaginationQueryParams {
  const parsed: PaginationQueryParams = {};

  const rawLimit = query.limit;
  if (rawLimit !== undefined && rawLimit !== '') {
    const limit = parsePositiveIntParam(rawLimit);
    if (limit === null || limit < MIN_PAGE_LIMIT || limit > MAX_PAGE_LIMIT) {
      errors.push(
        `limit must be an integer between ${MIN_PAGE_LIMIT} and ${MAX_PAGE_LIMIT}.`,
      );
    } else {
      parsed.limit = limit;
    }
  }

  const rawOffset = query.offset;
  if (rawOffset !== undefined && rawOffset !== '') {
    const offset = parseNonNegativeIntParam(rawOffset);
    if (offset === null) {
      errors.push('offset must be a non-negative integer.');
    } else {
      parsed.offset = offset;
    }
  }

  const rawPage = query.page;
  if (rawPage !== undefined && rawPage !== '') {
    const page = parsePositiveIntParam(rawPage);
    if (page === null) {
      errors.push('page must be a positive integer.');
    } else {
      parsed.page = page;
    }
  }

  if (parsed.page !== undefined && parsed.offset !== undefined) {
    errors.push('Specify either page or offset, not both.');
  }

  return parsed;
}

/**
 * Resolves concrete `limit`, `offset`, and `page` values from validated query params.
 */
export function resolvePagination(params: PaginationQueryParams): NormalizedPagination {
  const limit = params.limit ?? DEFAULT_PAGE_LIMIT;
  const page =
    params.page !== undefined
      ? params.page
      : params.offset !== undefined
        ? Math.floor(params.offset / limit) + 1
        : 1;
  const offset =
    params.offset !== undefined
      ? params.offset
      : params.page !== undefined
        ? (params.page - 1) * limit
        : 0;

  return { limit, offset, page };
}
