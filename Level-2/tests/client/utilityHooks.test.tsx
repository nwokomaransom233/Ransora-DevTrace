import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  DEFAULT_DEBOUNCE_DELAY_MS,
  useDebouncedValue,
} from '../../client/src/hooks/useDebouncedValue';
import { useLoadingCounter } from '../../client/src/hooks/useLoadingCounter';
import {
  AUTO_DISMISS_MS,
  MAX_NOTIFICATIONS,
  useNotifications,
} from '../../client/src/hooks/useNotifications';

describe('useDebouncedValue', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('delays updates using the default 220ms delay and coalesces rapid typing', () => {
    const { result, rerender } = renderHook(
      ({ value }) => useDebouncedValue(value),
      { initialProps: { value: '' } },
    );

    expect(DEFAULT_DEBOUNCE_DELAY_MS).toBe(220);
    expect(result.current).toBe('');

    rerender({ value: 'p' });
    act(() => {
      vi.advanceTimersByTime(100);
    });
    rerender({ value: 'po' });
    act(() => {
      vi.advanceTimersByTime(100);
    });
    rerender({ value: 'postgres' });

    expect(result.current).toBe('');

    act(() => {
      vi.advanceTimersByTime(219);
    });
    expect(result.current).toBe('');

    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(result.current).toBe('postgres');
  });

  it('supports custom delays, zero delay, and non-string generic value types', () => {
    const { result, rerender } = renderHook(
      ({ value, delay }: { value: { page: number }; delay: number }) =>
        useDebouncedValue(value, delay),
      { initialProps: { value: { page: 1 }, delay: 500 } },
    );

    rerender({ value: { page: 2 }, delay: 500 });
    act(() => {
      vi.advanceTimersByTime(400);
    });
    expect(result.current).toEqual({ page: 1 });

    act(() => {
      vi.advanceTimersByTime(100);
    });
    expect(result.current).toEqual({ page: 2 });

    rerender({ value: { page: 3 }, delay: 0 });
    expect(result.current).toEqual({ page: 3 });
  });

  it('clears pending timers cleanly on unmount', () => {
    const clearTimeoutSpy = vi.spyOn(globalThis, 'clearTimeout');
    const { rerender, unmount } = renderHook(
      ({ value }) => useDebouncedValue(value, 300),
      { initialProps: { value: 'initial' } },
    );

    rerender({ value: 'updated' });
    unmount();

    expect(clearTimeoutSpy).toHaveBeenCalled();
    clearTimeoutSpy.mockRestore();
  });
});

describe('useLoadingCounter', () => {
  it('tracks overlapping concurrent operations and never drops below zero', () => {
    const { result } = renderHook(() => useLoadingCounter());

    expect(result.current.isLoading).toBe(false);
    expect(result.current.activeCount).toBe(0);

    // Extra stop calls must not drive the counter negative
    act(() => {
      result.current.stopLoading();
      result.current.stopLoading();
    });
    expect(result.current.activeCount).toBe(0);
    expect(result.current.isLoading).toBe(false);

    // Two concurrent requests start
    act(() => {
      result.current.startLoading();
      result.current.startLoading();
    });
    expect(result.current.activeCount).toBe(2);
    expect(result.current.isLoading).toBe(true);

    // First completes; loading MUST stay true while second is active
    act(() => {
      result.current.stopLoading();
    });
    expect(result.current.activeCount).toBe(1);
    expect(result.current.isLoading).toBe(true);

    // Second completes; loading turns false
    act(() => {
      result.current.stopLoading();
    });
    expect(result.current.activeCount).toBe(0);
    expect(result.current.isLoading).toBe(false);

    act(() => {
      result.current.startLoading();
      result.current.startLoading();
      result.current.resetLoading();
    });
    expect(result.current.activeCount).toBe(0);
    expect(result.current.isLoading).toBe(false);
  });

  it('decrements counter inside runWithLoading even when the operation rejects', async () => {
    const { result } = renderHook(() => useLoadingCounter());

    let value: string | undefined;
    await act(async () => {
      value = await result.current.runWithLoading(async () => 'ok');
    });
    expect(value).toBe('ok');
    expect(result.current.isLoading).toBe(false);

    await act(async () => {
      await expect(
        result.current.runWithLoading(async () => {
          throw new Error('boom');
        }),
      ).rejects.toThrow('boom');
    });
    expect(result.current.activeCount).toBe(0);
    expect(result.current.isLoading).toBe(false);
  });
});

describe('useNotifications', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('adds unique notifications, auto-dismisses info/success at 4500ms, and keeps errors persistent', () => {
    const { result } = renderHook(() => useNotifications());

    let infoId = '';
    let successId = '';
    let errorId = '';

    act(() => {
      infoId = result.current.notifyInfo('Refreshing tasks...');
      successId = result.current.notifySuccess('Task created');
      errorId = result.current.notifyError('Database unavailable');
    });

    expect(new Set([infoId, successId, errorId]).size).toBe(3);
    expect(result.current.notifications).toHaveLength(3);

    act(() => {
      vi.advanceTimersByTime(AUTO_DISMISS_MS - 1);
    });
    expect(result.current.notifications).toHaveLength(3);

    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(result.current.notifications).toHaveLength(1);
    expect(result.current.notifications[0]?.id).toBe(errorId);

    // Error persists well beyond auto-dismiss window until manually dismissed
    act(() => {
      vi.advanceTimersByTime(30_000);
    });
    expect(result.current.notifications).toHaveLength(1);

    act(() => {
      result.current.dismissNotification(errorId);
    });
    expect(result.current.notifications).toHaveLength(0);
  });

  it('caps visible notifications at 4 and clears evicted/dismissed timers cleanly', () => {
    const clearTimeoutSpy = vi.spyOn(globalThis, 'clearTimeout');
    const { result, unmount } = renderHook(() => useNotifications());

    expect(MAX_NOTIFICATIONS).toBe(4);

    let firstId = '';
    act(() => {
      firstId = result.current.notifyInfo('One');
      result.current.notifySuccess('Two');
      result.current.notifyInfo('Three');
      result.current.notifySuccess('Four');
      result.current.notifyInfo('Five');
    });

    expect(result.current.notifications).toHaveLength(4);
    expect(result.current.notifications.some((item) => item.id === firstId)).toBe(false);
    expect(result.current.notifications.map((item) => item.message)).toEqual([
      'Two',
      'Three',
      'Four',
      'Five',
    ]);
    // Timer for evicted "One" was cleared
    expect(clearTimeoutSpy).toHaveBeenCalledTimes(1);

    const callsBeforeManualDismiss = clearTimeoutSpy.mock.calls.length;
    const secondId = result.current.notifications[0]!.id;
    act(() => {
      result.current.dismissNotification(secondId);
    });
    expect(clearTimeoutSpy.mock.calls.length).toBeGreaterThan(callsBeforeManualDismiss);
    expect(result.current.notifications).toHaveLength(3);

    // Unmount clears remaining timers
    const callsBeforeUnmount = clearTimeoutSpy.mock.calls.length;
    unmount();
    expect(clearTimeoutSpy.mock.calls.length).toBeGreaterThanOrEqual(
      callsBeforeUnmount + 3,
    );
    clearTimeoutSpy.mockRestore();
  });

  it('prevents stale timers from removing newer notifications with distinct IDs', () => {
    const { result } = renderHook(() => useNotifications());

    let newerId = '';
    act(() => {
      result.current.notifySuccess('Older toast');
    });

    act(() => {
      vi.advanceTimersByTime(3000);
    });

    act(() => {
      newerId = result.current.notifySuccess('Newer toast');
    });

    // At 4500ms after first toast, only older toast expires; newer remains
    act(() => {
      vi.advanceTimersByTime(1500);
    });
    expect(result.current.notifications).toHaveLength(1);
    expect(result.current.notifications[0]?.id).toBe(newerId);

    act(() => {
      vi.advanceTimersByTime(3000);
    });
    expect(result.current.notifications).toHaveLength(0);
  });
});
