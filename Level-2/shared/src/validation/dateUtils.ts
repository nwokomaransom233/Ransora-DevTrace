export const ISO_DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const POSITIVE_INTEGER_STRING_PATTERN = /^[1-9]\d*$/;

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
 * Parses a positive integer from a URL route parameter or query string value.
 * Accepts either a positive safe integer number or a base-10 string of digits (>= 1).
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
