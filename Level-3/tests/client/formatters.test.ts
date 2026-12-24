import { describe, expect, it } from 'vitest';

import {
  formatDate,
  formatGlobalRoleLabel,
  formatPriority,
  formatProjectRoleLabel,
  formatProjectStatusLabel,
  formatStatus,
  formatTimestamp,
} from '../../client/src/utils/formatters';

describe('Client formatters (UTC dates & Level 3 labels)', () => {
  it('maps API statuses and roles cleanly including done -> Completed', () => {
    expect(formatStatus('done')).toBe('Completed');
    expect(formatStatus('in-progress')).toBe('In Progress');
    expect(formatPriority('high')).toBe('High');
    expect(formatProjectStatusLabel('active')).toBe('Active');
    expect(formatGlobalRoleLabel('super_admin')).toBe('Super Admin');
    expect(formatGlobalRoleLabel('admin')).toBe('Admin');
    expect(formatProjectRoleLabel('viewer')).toBe('Viewer');
  });

  it('formats YYYY-MM-DD calendar dates pinned to UTC without day-shift', () => {
    expect(formatDate('2026-01-01')).toBe('Jan 1, 2026');
    expect(formatDate('2026-12-31')).toBe('Dec 31, 2026');
    expect(formatDate('2026-02-31')).toBe('No due date');
    expect(formatDate(null)).toBe('No due date');
  });

  it('formats ISO timestamps in UTC and handles invalid strings safely', () => {
    expect(formatTimestamp('2026-12-21T14:30:00.000Z')).toBe('Dec 21, 2026, 14:30 UTC');
    expect(formatTimestamp(null)).toBe('—');
    expect(formatTimestamp('not-a-date')).toBe('—');
  });
});
