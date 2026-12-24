import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  isPositiveSafeInteger,
  isValidIsoDate,
  parsePositiveIntParam,
} from '@ransora/shared';

describe('dateUtils — isValidIsoDate & integer helpers', () => {
  it('accepts valid YYYY-MM-DD calendar dates including leap years', () => {
    assert.equal(isValidIsoDate('2026-12-15'), true);
    assert.equal(isValidIsoDate('2026-01-01'), true);
    assert.equal(isValidIsoDate('2026-12-31'), true);
    assert.equal(isValidIsoDate('2024-02-29'), true);
  });

  it('rejects impossible calendar dates and non-leap February 29', () => {
    assert.equal(isValidIsoDate('2026-02-31'), false);
    assert.equal(isValidIsoDate('2025-02-29'), false);
    assert.equal(isValidIsoDate('2026-04-31'), false);
    assert.equal(isValidIsoDate('2026-06-31'), false);
    assert.equal(isValidIsoDate('2026-09-31'), false);
    assert.equal(isValidIsoDate('2026-11-31'), false);
    assert.equal(isValidIsoDate('2026-13-01'), false);
    assert.equal(isValidIsoDate('2026-00-10'), false);
    assert.equal(isValidIsoDate('2026-01-00'), false);
    assert.equal(isValidIsoDate('2026-01-32'), false);
  });

  it('rejects non-ISO formats and malformed date strings', () => {
    assert.equal(isValidIsoDate(''), false);
    assert.equal(isValidIsoDate('2026-4-5'), false);
    assert.equal(isValidIsoDate('15-12-2026'), false);
    assert.equal(isValidIsoDate('2026/12/15'), false);
    assert.equal(isValidIsoDate('2026-12-15T00:00:00.000Z'), false);
    assert.equal(isValidIsoDate('not-a-date'), false);
  });

  it('validates positive safe integers strictly', () => {
    assert.equal(isPositiveSafeInteger(1), true);
    assert.equal(isPositiveSafeInteger(42), true);
    assert.equal(isPositiveSafeInteger(Number.MAX_SAFE_INTEGER), true);

    assert.equal(isPositiveSafeInteger(0), false);
    assert.equal(isPositiveSafeInteger(-5), false);
    assert.equal(isPositiveSafeInteger(1.5), false);
    assert.equal(isPositiveSafeInteger(Number.NaN), false);
    assert.equal(isPositiveSafeInteger(Number.POSITIVE_INFINITY), false);
    assert.equal(isPositiveSafeInteger(Number.MAX_SAFE_INTEGER + 1), false);
    assert.equal(isPositiveSafeInteger('1'), false);
    assert.equal(isPositiveSafeInteger(null), false);
  });

  it('parses positive integer route/query params and rejects invalid tokens', () => {
    assert.equal(parsePositiveIntParam(7), 7);
    assert.equal(parsePositiveIntParam('1'), 1);
    assert.equal(parsePositiveIntParam('  25  '), 25);

    assert.equal(parsePositiveIntParam('0'), null);
    assert.equal(parsePositiveIntParam('01'), null);
    assert.equal(parsePositiveIntParam('-3'), null);
    assert.equal(parsePositiveIntParam('3.14'), null);
    assert.equal(parsePositiveIntParam('task-1'), null);
    assert.equal(parsePositiveIntParam(''), null);
    assert.equal(parsePositiveIntParam(undefined), null);
    assert.equal(parsePositiveIntParam(null), null);
  });
});
