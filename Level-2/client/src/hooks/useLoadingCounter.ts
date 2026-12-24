import { useCallback, useEffect, useRef, useState } from 'react';

export interface UseLoadingCounterResult {
  readonly isLoading: boolean;
  readonly activeCount: number;
  readonly startLoading: () => void;
  readonly stopLoading: () => void;
  readonly resetLoading: () => void;
  readonly runWithLoading: <T>(operation: () => Promise<T>) => Promise<T>;
}

/**
 * Reference-counted loading tracker for overlapping async operations.
 * Prevents one completing request from hiding the loading state while another
 * request is still in flight, and never allows the counter to drop below zero.
 */
export function useLoadingCounter(initialCount = 0): UseLoadingCounterResult {
  const safeInitial = Math.max(0, Math.floor(initialCount));
  const countRef = useRef(safeInitial);
  const mountedRef = useRef(true);
  const [activeCount, setActiveCount] = useState(safeInitial);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const syncCount = useCallback(() => {
    if (mountedRef.current) {
      setActiveCount(countRef.current);
    }
  }, []);

  const startLoading = useCallback(() => {
    countRef.current += 1;
    syncCount();
  }, [syncCount]);

  const stopLoading = useCallback(() => {
    countRef.current = Math.max(0, countRef.current - 1);
    syncCount();
  }, [syncCount]);

  const resetLoading = useCallback(() => {
    countRef.current = 0;
    syncCount();
  }, [syncCount]);

  const runWithLoading = useCallback(
    async <T,>(operation: () => Promise<T>): Promise<T> => {
      startLoading();
      try {
        return await operation();
      } finally {
        stopLoading();
      }
    },
    [startLoading, stopLoading],
  );

  return {
    isLoading: activeCount > 0,
    activeCount,
    startLoading,
    stopLoading,
    resetLoading,
    runWithLoading,
  };
}
