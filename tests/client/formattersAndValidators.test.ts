import { describe, expect, it } from 'vitest';

import {
  formatDate,
  formatPriority,
  formatProjectStatusLabel,
  formatStatus,
  formatTimestamp,
} from '../../client/src/utils/formatters';

describe('client formatters (UTC safety & Level 1 terminology)', () => {
  it('maps API "done" status to Level 1 UI "Completed" label and formats statuses/priorities', () => {
    expect(formatStatus('todo')).toBe('To Do');
    expect(formatStatus('in-progress')).toBe('In Progress');
    expect(formatStatus('in-review')).toBe('In Review');
    expect(formatStatus('done')).toBe('Completed');

    expect(formatPriority('low')).toBe('Low');
    expect(formatPriority('medium')).toBe('Medium');
    expect(formatPriority('high')).toBe('High');

    expect(formatProjectStatusLabel('active')).toBe('Active');
    expect(formatProjectStatusLabel('completed')).toBe('Completed');
    expect(formatProjectStatusLabel('archived')).toBe('Archived');
  });

  it('formats ISO calendar dates in UTC without timezone day-shifts and handles empty/invalid dates', () => {
    expect(formatDate('2026-12-15')).toBe('Dec 15, 2026');
    expect(formatDate('2024-02-29')).toBe('Feb 29, 2024');
    expect(formatDate(null)).toBe('No due date');
    expect(formatDate('')).toBe('No due date');
    expect(formatDate('2026-02-31')).toBe('No due date');
  });

  it('formats ISO timestamps in UTC and handles null/invalid timestamps gracefully', () => {
    expect(formatTimestamp('2026-12-15T10:30:00.000Z')).toContain('Dec 15, 2026');
    expect(formatTimestamp('2026-12-15T10:30:00.000Z')).toContain('UTC');
    expect(formatTimestamp(null)).toBe('—');
    expect(formatTimestamp('not-a-timestamp')).toBe('—');
  });
});
