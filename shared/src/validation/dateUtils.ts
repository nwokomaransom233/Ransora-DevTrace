export const ISO_DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const POSITIVE_INTEGER_STRING_PATTERN = /^[1-9]\d*$/;
const NON_NEGATIVE_INTEGER_STRING_PATTERN = /^(?:0|[1-9]\d*)$/;

/**
 * Validates that a string is a strict YYYY-MM-DD calendar date in UTC,
 * rejecting impossible calendar dates such as 2026-02-31 or non-leap 2025-02-29.
 */
export function isValidIsoDate(value: string): boolean {
  if (!ISO_DATE_PATTERN.test(value)) {
    return false;
  }

  const parts = value.split('-');
  const yearStr = parts[0];
  const monthStr = parts[1];
  const dayStr = parts[2];

  if (!yearStr || !monthStr || !dayStr) {
    return false;
  }

  const year = Number(yearStr);
  const month = Number(monthStr);
  const day = Number(dayStr);

  if (
    !Number.isInteger(year) ||
    !Number.isInteger(month) ||
    !Number.isInteger(day) ||
    month < 1 ||
    month > 12 ||
    day < 1 ||
    day > 31
  ) {
    return false;
  }

  const utcDate = new Date(Date.UTC(year, month - 1, day));

  return (
    !Number.isNaN(utcDate.getTime()) &&
    utcDate.getUTCFullYear() === year &&
    utcDate.getUTCMonth() === month - 1 &&
    utcDate.getUTCDate() === day
  );
}

/**
 * Validates that a value is a positive safe JS integer (>= 1).
 */
export function isPositiveSafeInteger(value: unknown): value is number {
  return (
    typeof value === 'number' &&
    Number.isInteger(value) &&
    Number.isSafeInteger(value) &&
    value >= 1
  );
}

/**
 * Validates that a value is a non-negative safe JS integer (>= 0).
 */
export function isNonNegativeSafeInteger(value: unknown): value is number {
  return (
    typeof value === 'number' &&
    Number.isInteger(value) &&
    Number.isSafeInteger(value) &&
    value >= 0
  );
}

/**
 * Parses a positive integer from a URL route parameter or query string value.
 */
export function parsePositiveIntParam(value: unknown): number | null {
  if (isPositiveSafeInteger(value)) {
    return value;
  }

  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!POSITIVE_INTEGER_STRING_PATTERN.test(trimmed)) {
      return null;
    }
    const parsed = Number(trimmed);
    if (Number.isSafeInteger(parsed) && parsed >= 1) {
      return parsed;
    }
  }

  return null;
}

/**
 * Parses a non-negative integer (>= 0) from query parameters such as offset.
 */
export function parseNonNegativeIntParam(value: unknown): number | null {
  if (isNonNegativeSafeInteger(value)) {
    return value;
  }

  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!NON_NEGATIVE_INTEGER_STRING_PATTERN.test(trimmed)) {
      return null;
    }
    const parsed = Number(trimmed);
    if (Number.isSafeInteger(parsed) && parsed >= 0) {
      return parsed;
    }
  }

  return null;
}

/**
 * Parses a boolean from either a JS boolean or query string ('true'/'false').
 */
export function parseBooleanQueryParam(value: unknown): boolean | null {
  if (typeof value === 'boolean') {
    return value;
  }

  if (typeof value === 'string') {
    const normalized = value.trim().toLowerCase();
    if (normalized === 'true' || normalized === '1') {
      return true;
    }
    if (normalized === 'false' || normalized === '0') {
      return false;
    }
  }

  return null;
}
