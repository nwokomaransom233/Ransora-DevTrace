import { useCallback, useEffect, useRef, useState } from 'react';

import type {
  NotificationItem,
  NotificationTone,
} from '../components/feedback/NotificationStack';

export type { NotificationItem, NotificationTone };

export const MAX_NOTIFICATIONS = 4;
export const AUTO_DISMISS_MS = 4500;

export interface UseNotificationsResult {
  readonly notifications: readonly NotificationItem[];
  readonly addNotification: (tone: NotificationTone, message: string) => string;
  readonly notifyInfo: (message: string) => string;
  readonly notifySuccess: (message: string) => string;
  readonly notifyError: (message: string) => string;
  readonly dismissNotification: (id: string) => void;
  readonly clearNotifications: () => void;
}

/**
 * Manages up to 4 visible notifications with unique monotonic IDs.
 * Info and success notifications auto-dismiss after 4500ms; error notifications
 * remain persistent until manually dismissed. All timers are cleaned up on
 * manual dismissal, eviction, and component unmount.
 */
export function useNotifications(): UseNotificationsResult {
  const [notifications, setNotifications] = useState<readonly NotificationItem[]>([]);
  const itemsRef = useRef<NotificationItem[]>([]);
  const timersRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());
  const idCounterRef = useRef(0);
  const mountedRef = useRef(true);

  const clearTimer = useCallback((id: string) => {
    const existingTimer = timersRef.current.get(id);
    if (existingTimer !== undefined) {
      clearTimeout(existingTimer);
      timersRef.current.delete(id);
    }
  }, []);

  const clearAllTimers = useCallback(() => {
    for (const timerId of timersRef.current.values()) {
      clearTimeout(timerId);
    }
    timersRef.current.clear();
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      clearAllTimers();
    };
  }, [clearAllTimers]);

  const dismissNotification = useCallback(
    (id: string) => {
      clearTimer(id);
      const nextItems = itemsRef.current.filter((item) => item.id !== id);
      if (nextItems.length !== itemsRef.current.length) {
        itemsRef.current = nextItems;
        if (mountedRef.current) {
          setNotifications(nextItems);
        }
      }
    },
    [clearTimer],
  );

  const addNotification = useCallback(
    (tone: NotificationTone, message: string): string => {
      idCounterRef.current += 1;
      const id = `notif-${Date.now()}-${idCounterRef.current}`;
      const nextItem: NotificationItem = { id, tone, message };

      const combined = [...itemsRef.current, nextItem];
      if (combined.length > MAX_NOTIFICATIONS) {
        const evicted = combined.slice(0, combined.length - MAX_NOTIFICATIONS);
        for (const item of evicted) {
          clearTimer(item.id);
        }
      }

      const capped = combined.slice(-MAX_NOTIFICATIONS);
      itemsRef.current = capped;

      if (mountedRef.current) {
        setNotifications(capped);
      }

      if (tone !== 'error') {
        const timerId = setTimeout(() => {
          dismissNotification(id);
        }, AUTO_DISMISS_MS);
        timersRef.current.set(id, timerId);
      }

      return id;
    },
    [clearTimer, dismissNotification],
  );

  const notifyInfo = useCallback(
    (message: string) => addNotification('info', message),
    [addNotification],
  );

  const notifySuccess = useCallback(
    (message: string) => addNotification('success', message),
    [addNotification],
  );

  const notifyError = useCallback(
    (message: string) => addNotification('error', message),
    [addNotification],
  );

  const clearNotifications = useCallback(() => {
    clearAllTimers();
    itemsRef.current = [];
    if (mountedRef.current) {
      setNotifications([]);
    }
  }, [clearAllTimers]);

  return {
    notifications,
    addNotification,
    notifyInfo,
    notifySuccess,
    notifyError,
    dismissNotification,
    clearNotifications,
  };
}
