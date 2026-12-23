import {
  CLIENT_TO_SERVER_EVENTS,
  SERVER_TO_CLIENT_EVENTS,
  type Notification,
  type NotificationListMeta,
  type RealtimeErrorPayload,
  type RealtimeNotificationEventPayload,
  type RealtimeNotificationsReadAllPayload,
  type RealtimePingAckPayload,
  type RealtimeReadyPayload,
} from '@ransora/shared';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';

import { ToastStack, type ToastMessage } from '../components/ui/ToastStack';
import { isAbortError, normalizeError } from '../lib/errors';
import { notificationsApi } from '../services/notificationsApi';
import {
  createRealtimeSocket,
  type RealtimeSocketFactory,
  type TypedRealtimeSocket,
} from '../services/socketClient';
import { useAuth } from './AuthContext';

export type SocketConnectionStatus =
  'disconnected' | 'connecting' | 'connected' | 'reconnecting' | 'error';

interface NotificationsFeedState {
  readonly items: Notification[];
  readonly meta: NotificationListMeta | null;
  readonly unreadCount: number;
}

const EMPTY_FEED_STATE: NotificationsFeedState = {
  items: [],
  meta: null,
  unreadCount: 0,
};

function applyNotificationCreated(
  prev: NotificationsFeedState,
  notification: Notification,
): NotificationsFeedState {
  if (prev.items.some((item) => item.id === notification.id)) {
    return prev;
  }

  const nextUnread = prev.unreadCount + (notification.readAt === null ? 1 : 0);
  const nextItems = [notification, ...prev.items].slice(0, 50);

  return {
    items: nextItems,
    unreadCount: nextUnread,
    meta: prev.meta
      ? {
          ...prev.meta,
          count: Math.min(prev.meta.limit, prev.meta.count + 1),
          total: prev.meta.total + 1,
          unreadCount: nextUnread,
        }
      : null,
  };
}

function applyNotificationUpdated(
  prev: NotificationsFeedState,
  notification: Notification,
): NotificationsFeedState {
  let unreadDelta = 0;
  let found = false;

  const nextItems = prev.items.map((item) => {
    if (item.id !== notification.id) {
      return item;
    }
    found = true;
    if (item.readAt === null && notification.readAt !== null) {
      unreadDelta = -1;
    } else if (item.readAt !== null && notification.readAt === null) {
      unreadDelta = 1;
    }
    return notification;
  });

  if (!found) {
    return prev;
  }

  const nextUnread = Math.max(0, prev.unreadCount + unreadDelta);
  return {
    items: nextItems,
    unreadCount: nextUnread,
    meta: prev.meta ? { ...prev.meta, unreadCount: nextUnread } : null,
  };
}

function applyNotificationsReadAll(
  prev: NotificationsFeedState,
  readAtIso: string,
): NotificationsFeedState {
  return {
    items: prev.items.map((item) =>
      item.readAt === null ? { ...item, readAt: readAtIso } : item,
    ),
    unreadCount: 0,
    meta: prev.meta ? { ...prev.meta, unreadCount: 0 } : null,
  };
}

export interface RealtimeContextValue {
  readonly socketStatus: SocketConnectionStatus;
  readonly lastRealtimeError: string | null;
  readonly notifications: readonly Notification[];
  readonly notificationsMeta: NotificationListMeta | null;
  readonly unreadCount: number;
  readonly isNotificationsLoading: boolean;
  readonly notificationsError: string | null;
  readonly notificationRevision: number;
  readonly refreshNotifications: () => Promise<void>;
  readonly markNotificationRead: (notificationId: number) => Promise<void>;
  readonly markAllNotificationsRead: () => Promise<number>;
  readonly sendPing: () => Promise<RealtimePingAckPayload | null>;
  readonly pushToast: (toast: Omit<ToastMessage, 'id'>) => void;
}

const RealtimeContext = createContext<RealtimeContextValue | null>(null);

export interface RealtimeProviderProps {
  readonly children: ReactNode;
  readonly socketFactory?: RealtimeSocketFactory;
}

export function RealtimeProvider({
  children,
  socketFactory = createRealtimeSocket,
}: RealtimeProviderProps) {
  const {
    isAuthenticated,
    user,
    accessToken,
    refreshSession,
    terminateSession,
    updateUserState,
  } = useAuth();

  const [socketStatus, setSocketStatus] =
    useState<SocketConnectionStatus>('disconnected');
  const [lastRealtimeError, setLastRealtimeError] = useState<string | null>(null);
  const [feedState, setFeedState] = useState<NotificationsFeedState>(EMPTY_FEED_STATE);
  const [isNotificationsLoading, setIsNotificationsLoading] = useState(false);
  const [notificationsError, setNotificationsError] = useState<string | null>(null);
  const [notificationRevision, setNotificationRevision] = useState(0);
  const [toasts, setToasts] = useState<ToastMessage[]>([]);

  const socketRef = useRef<TypedRealtimeSocket | null>(null);
  const connectedUserIdRef = useRef<number | null>(null);
  const accessTokenRef = useRef<string | null>(accessToken);
  const seenLiveNotificationIdsRef = useRef<Set<number>>(new Set());
  const toastTimerIdsRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());

  accessTokenRef.current = accessToken;

  const dismissToast = useCallback((id: string) => {
    const existingTimer = toastTimerIdsRef.current.get(id);
    if (existingTimer) {
      clearTimeout(existingTimer);
      toastTimerIdsRef.current.delete(id);
    }
    setToasts((prev) => prev.filter((item) => item.id !== id));
  }, []);

  const pushToast = useCallback((toast: Omit<ToastMessage, 'id'>) => {
    const id = `toast-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    setToasts((prev) => [...prev.slice(-3), { ...toast, id }]);
    const timer = setTimeout(() => {
      toastTimerIdsRef.current.delete(id);
      setToasts((prev) => prev.filter((item) => item.id !== id));
    }, 5000);
    toastTimerIdsRef.current.set(id, timer);
  }, []);

  useEffect(() => {
    const timers = toastTimerIdsRef.current;
    return () => {
      for (const timer of timers.values()) {
        clearTimeout(timer);
      }
      timers.clear();
    };
  }, []);

  const loadNotificationsBaseline = useCallback(async (signal?: AbortSignal) => {
    setIsNotificationsLoading(true);
    setNotificationsError(null);
    try {
      const result = await notificationsApi.listNotifications(
        { limit: 20, offset: 0 },
        signal,
      );
      for (const item of result.items) {
        seenLiveNotificationIdsRef.current.add(item.id);
      }
      setFeedState({
        items: result.items,
        meta: result.meta,
        unreadCount: result.meta.unreadCount,
      });
    } catch (error) {
      if (isAbortError(error)) {
        return;
      }
      setNotificationsError(
        normalizeError(error, 'Unable to load notifications.').message,
      );
    } finally {
      setIsNotificationsLoading(false);
    }
  }, []);

  const refreshNotifications = useCallback(async () => {
    if (!isAuthenticated) {
      return;
    }
    await loadNotificationsBaseline();
  }, [isAuthenticated, loadNotificationsBaseline]);

  const userId = user?.id ?? null;

  useEffect(() => {
    if (socketRef.current && accessToken) {
      socketRef.current.auth = { token: accessToken };
    }
  }, [accessToken]);

  useEffect(() => {
    const initialToken = accessTokenRef.current;
    if (!isAuthenticated || userId === null || !initialToken) {
      if (socketRef.current) {
        socketRef.current.removeAllListeners();
        socketRef.current.disconnect();
        socketRef.current = null;
      }
      connectedUserIdRef.current = null;
      seenLiveNotificationIdsRef.current.clear();
      setSocketStatus('disconnected');
      setLastRealtimeError(null);
      setFeedState(EMPTY_FEED_STATE);
      setNotificationsError(null);
      setIsNotificationsLoading(false);
      return;
    }

    if (socketRef.current) {
      socketRef.current.removeAllListeners();
      socketRef.current.disconnect();
      socketRef.current = null;
    }

    const abortController = new AbortController();
    void loadNotificationsBaseline(abortController.signal);

    const socket = socketFactory({ token: initialToken });
    socketRef.current = socket;
    connectedUserIdRef.current = userId;
    setSocketStatus('connecting');
    setLastRealtimeError(null);

    let disposed = false;

    const handleConnect = () => {
      if (!disposed) {
        setLastRealtimeError(null);
      }
    };

    const handleDisconnect = () => {
      if (!disposed) {
        setSocketStatus('disconnected');
      }
    };

    const handleConnectError = (err: Error) => {
      if (disposed) {
        return;
      }
      setSocketStatus('error');
      setLastRealtimeError(err.message || 'Real-time connection unavailable.');
    };

    const handleReconnectAttempt = () => {
      if (!disposed) {
        setSocketStatus('reconnecting');
        if (accessTokenRef.current) {
          socket.auth = { token: accessTokenRef.current };
        }
      }
    };

    const handleReconnect = () => {
      if (!disposed) {
        void loadNotificationsBaseline(abortController.signal);
      }
    };

    const handleReady = (payload: RealtimeReadyPayload) => {
      if (disposed) {
        return;
      }
      setSocketStatus('connected');
      setLastRealtimeError(null);
      updateUserState(payload.user);
    };

    const handleRealtimeError = (payload: RealtimeErrorPayload) => {
      if (disposed) {
        return;
      }

      if (payload.code === 'ACCOUNT_DISABLED') {
        terminateSession(payload.message);
        return;
      }

      if (payload.code === 'TOKEN_EXPIRED' || payload.code === 'UNAUTHORIZED') {
        setSocketStatus('reconnecting');
        void (async () => {
          const refreshed = await refreshSession();
          if (disposed) {
            return;
          }
          if (refreshed) {
            socket.auth = { token: refreshed };
            if (!socket.connected) {
              socket.connect();
            }
          } else {
            terminateSession('Your session expired. Please sign in again.');
          }
        })();
        return;
      }

      setSocketStatus('error');
      setLastRealtimeError(payload.message);
    };

    const handleNotificationCreated = (payload: RealtimeNotificationEventPayload) => {
      if (disposed) {
        return;
      }

      if (!seenLiveNotificationIdsRef.current.has(payload.notification.id)) {
        seenLiveNotificationIdsRef.current.add(payload.notification.id);
        pushToast({
          tone: 'info',
          title: payload.notification.projectName ?? 'Project update',
          description: payload.notification.message,
        });
      }

      setFeedState((prev) => applyNotificationCreated(prev, payload.notification));
      setNotificationRevision((rev) => rev + 1);
    };

    const handleNotificationUpdated = (payload: RealtimeNotificationEventPayload) => {
      if (disposed) {
        return;
      }

      setFeedState((prev) => applyNotificationUpdated(prev, payload.notification));
      setNotificationRevision((rev) => rev + 1);
    };

    const handleNotificationsReadAll = (
      _payload: RealtimeNotificationsReadAllPayload,
    ) => {
      if (disposed) {
        return;
      }

      setFeedState((prev) => applyNotificationsReadAll(prev, new Date().toISOString()));
      setNotificationRevision((rev) => rev + 1);
    };

    socket.on('connect', handleConnect);
    socket.on('disconnect', handleDisconnect);
    socket.on('connect_error', handleConnectError);
    socket.io.on('reconnect_attempt', handleReconnectAttempt);
    socket.io.on('reconnect', handleReconnect);
    socket.on(SERVER_TO_CLIENT_EVENTS.READY, handleReady);
    socket.on(SERVER_TO_CLIENT_EVENTS.ERROR, handleRealtimeError);
    socket.on(SERVER_TO_CLIENT_EVENTS.NOTIFICATION_CREATED, handleNotificationCreated);
    socket.on(SERVER_TO_CLIENT_EVENTS.NOTIFICATION_UPDATED, handleNotificationUpdated);
    socket.on(SERVER_TO_CLIENT_EVENTS.NOTIFICATIONS_READ_ALL, handleNotificationsReadAll);

    socket.connect();

    return () => {
      disposed = true;
      abortController.abort();
      socket.off('connect', handleConnect);
      socket.off('disconnect', handleDisconnect);
      socket.off('connect_error', handleConnectError);
      socket.io.off('reconnect_attempt', handleReconnectAttempt);
      socket.io.off('reconnect', handleReconnect);
      socket.off(SERVER_TO_CLIENT_EVENTS.READY, handleReady);
      socket.off(SERVER_TO_CLIENT_EVENTS.ERROR, handleRealtimeError);
      socket.off(SERVER_TO_CLIENT_EVENTS.NOTIFICATION_CREATED, handleNotificationCreated);
      socket.off(SERVER_TO_CLIENT_EVENTS.NOTIFICATION_UPDATED, handleNotificationUpdated);
      socket.off(
        SERVER_TO_CLIENT_EVENTS.NOTIFICATIONS_READ_ALL,
        handleNotificationsReadAll,
      );
      socket.disconnect();
      if (socketRef.current === socket) {
        socketRef.current = null;
        connectedUserIdRef.current = null;
      }
    };
  }, [
    isAuthenticated,
    loadNotificationsBaseline,
    pushToast,
    refreshSession,
    socketFactory,
    terminateSession,
    updateUserState,
    userId,
  ]);

  const markNotificationRead = useCallback(async (notificationId: number) => {
    const updated = await notificationsApi.markAsRead(notificationId);
    setFeedState((prev) => applyNotificationUpdated(prev, updated));
    setNotificationRevision((rev) => rev + 1);
  }, []);

  const markAllNotificationsRead = useCallback(async (): Promise<number> => {
    const result = await notificationsApi.markAllAsRead();
    setFeedState((prev) => applyNotificationsReadAll(prev, new Date().toISOString()));
    setNotificationRevision((rev) => rev + 1);
    return result.updatedCount;
  }, []);

  const sendPing = useCallback((): Promise<RealtimePingAckPayload | null> => {
    const socket = socketRef.current;
    if (!socket || !socket.connected) {
      return Promise.resolve(null);
    }

    return new Promise((resolve) => {
      const timer = setTimeout(() => resolve(null), 3000);
      socket.emit(
        CLIENT_TO_SERVER_EVENTS.PING,
        { clientTime: new Date().toISOString() },
        (ack) => {
          clearTimeout(timer);
          resolve(ack);
        },
      );
    });
  }, []);

  return (
    <RealtimeContext.Provider
      value={{
        socketStatus,
        lastRealtimeError,
        notifications: feedState.items,
        notificationsMeta: feedState.meta,
        unreadCount: feedState.unreadCount,
        isNotificationsLoading,
        notificationsError,
        notificationRevision,
        refreshNotifications,
        markNotificationRead,
        markAllNotificationsRead,
        sendPing,
        pushToast,
      }}
    >
      {children}
      <ToastStack toasts={toasts} onDismiss={dismissToast} />
    </RealtimeContext.Provider>
  );
}

export function useRealtime(): RealtimeContextValue {
  const ctx = useContext(RealtimeContext);
  if (!ctx) {
    throw new Error('useRealtime must be used inside RealtimeProvider.');
  }
  return ctx;
}
