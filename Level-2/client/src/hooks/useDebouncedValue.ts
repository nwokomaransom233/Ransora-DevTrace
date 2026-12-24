import { useEffect, useState } from 'react';

export const DEFAULT_DEBOUNCE_DELAY_MS = 220;

/**
 * Delays updating a reactive value until `delayMs` milliseconds have elapsed
 * without further changes. Defaults to 220ms and clears pending timers cleanly
 * on value changes and unmount.
 */
export function useDebouncedValue<T>(
  value: T,
  delayMs: number = DEFAULT_DEBOUNCE_DELAY_MS,
): T {
  const [debouncedValue, setDebouncedValue] = useState<T>(value);

  useEffect(() => {
    const safeDelay = Math.max(0, delayMs);

    if (safeDelay === 0) {
      setDebouncedValue(value);
      return;
    }

    const timerId = setTimeout(() => {
      setDebouncedValue(value);
    }, safeDelay);

    return () => {
      clearTimeout(timerId);
    };
  }, [value, delayMs]);

  return debouncedValue;
}
