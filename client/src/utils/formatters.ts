import {
  formatGlobalRole as formatSharedGlobalRole,
  formatProjectRole as formatSharedProjectRole,
  formatProjectStatus as formatSharedProjectStatus,
  formatTaskPriority as formatSharedTaskPriority,
  formatTaskStatus as formatSharedTaskStatus,
  isValidIsoDate,
} from '@ransora/shared';

const SHORT_UTC_DATE_FORMATTER = new Intl.DateTimeFormat('en-US', {
  month: 'short',
  day: 'numeric',
  year: 'numeric',
  timeZone: 'UTC',
});

const TIMESTAMP_FORMATTER = new Intl.DateTimeFormat('en-US', {
  month: 'short',
  day: 'numeric',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  timeZone: 'UTC',
  hour12: false,
});

export function formatStatus(status: string): string {
  return formatSharedTaskStatus(status);
}

export function formatPriority(priority: string): string {
  return formatSharedTaskPriority(priority);
}

export function formatProjectStatusLabel(status: string): string {
  return formatSharedProjectStatus(status);
}

export function formatGlobalRoleLabel(role: string): string {
  return formatSharedGlobalRole(role);
}

export function formatProjectRoleLabel(role: string): string {
  return formatSharedProjectRole(role);
}

/**
 * Formats an ISO YYYY-MM-DD calendar date pinned strictly to UTC so local
 * timezones never shift a date backward or forward by one day.
 */
export function formatDate(isoDate: string | null | undefined): string {
  if (!isoDate || !isValidIsoDate(isoDate)) {
    return 'No due date';
  }

  const parts = isoDate.split('-');
  const year = Number(parts[0]);
  const month = Number(parts[1]);
  const day = Number(parts[2]);

  const utcDate = new Date(Date.UTC(year, month - 1, day));
  return SHORT_UTC_DATE_FORMATTER.format(utcDate);
}

/**
 * Formats an ISO-8601 timestamp string in UTC for detail inspection views.
 */
export function formatTimestamp(isoTimestamp: string | null | undefined): string {
  if (!isoTimestamp) {
    return '—';
  }

  const parsed = new Date(isoTimestamp);
  if (Number.isNaN(parsed.getTime())) {
    return '—';
  }

  return `${TIMESTAMP_FORMATTER.format(parsed)} UTC`;
}
