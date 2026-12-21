import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  buildPaginationMeta,
  DEFAULT_PAGE_LIMIT,
  isValidIsoDate,
  parseBooleanQueryParam,
  parseNonNegativeIntParam,
  parsePositiveIntParam,
  resolvePagination,
} from '@ransora/shared';

void describe('UTC date, parameter parsing, and pagination utilities', () => {
  void it('validates strict UTC calendar dates and rejects impossible dates', () => {
    assert.equal(isValidIsoDate('2026-12-21'), true);
    assert.equal(isValidIsoDate('2024-02-29'), true);
    assert.equal(isValidIsoDate('2025-02-29'), false);
    assert.equal(isValidIsoDate('2026-02-31'), false);
    assert.equal(isValidIsoDate('2026-13-01'), false);
  });

  void it('parses positive, non-negative, and boolean parameters strictly', () => {
    assert.equal(parsePositiveIntParam('42'), 42);
    assert.equal(parsePositiveIntParam('0'), null);
    assert.equal(parsePositiveIntParam('-5'), null);

    assert.equal(parseNonNegativeIntParam('0'), 0);
    assert.equal(parseNonNegativeIntParam(15), 15);
    assert.equal(parseNonNegativeIntParam('-1'), null);

    assert.equal(parseBooleanQueryParam('true'), true);
    assert.equal(parseBooleanQueryParam('false'), false);
    assert.equal(parseBooleanQueryParam('1'), true);
    assert.equal(parseBooleanQueryParam('0'), false);
    assert.equal(parseBooleanQueryParam('yes'), null);
  });

  void it('resolves pagination defaults, page offsets, and metadata cleanly', () => {
    assert.deepEqual(resolvePagination({}), {
      limit: DEFAULT_PAGE_LIMIT,
      offset: 0,
      page: 1,
    });

    assert.deepEqual(resolvePagination({ limit: 10, page: 3 }), {
      limit: 10,
      offset: 20,
      page: 3,
    });

    assert.deepEqual(buildPaginationMeta(10, 25, 10, 10), {
      count: 10,
      total: 25,
      limit: 10,
      offset: 10,
      page: 2,
      totalPages: 3,
      hasMore: true,
    });

    assert.deepEqual(buildPaginationMeta(5, 25, 10, 20), {
      count: 5,
      total: 25,
      limit: 10,
      offset: 20,
      page: 3,
      totalPages: 3,
      hasMore: false,
    });
  });
});
