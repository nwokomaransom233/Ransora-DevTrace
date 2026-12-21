/**
 * Collection and pagination metadata contracts shared across list endpoints.
 */

export const DEFAULT_PAGE_LIMIT = 20;
export const MIN_PAGE_LIMIT = 1;
export const MAX_PAGE_LIMIT = 100;

export interface CollectionMeta {
  count: number;
}

export interface PaginationQueryParams {
  limit?: number;
  offset?: number;
  page?: number;
}

export interface PaginationMeta {
  count: number;
  total: number;
  limit: number;
  offset: number;
  page: number;
  totalPages: number;
  hasMore: boolean;
}

/**
 * Computes deterministic pagination metadata from count/total/limit/offset.
 */
export function buildPaginationMeta(
  count: number,
  total: number,
  limit: number,
  offset: number,
): PaginationMeta {
  const safeLimit = Math.max(MIN_PAGE_LIMIT, Math.min(MAX_PAGE_LIMIT, Math.floor(limit)));
  const safeOffset = Math.max(0, Math.floor(offset));
  const safeTotal = Math.max(0, Math.floor(total));
  const safeCount = Math.max(0, Math.floor(count));
  const totalPages = safeTotal === 0 ? 0 : Math.ceil(safeTotal / safeLimit);
  const page = Math.floor(safeOffset / safeLimit) + 1;
  const hasMore = safeOffset + safeCount < safeTotal;

  return {
    count: safeCount,
    total: safeTotal,
    limit: safeLimit,
    offset: safeOffset,
    page,
    totalPages,
    hasMore,
  };
}
