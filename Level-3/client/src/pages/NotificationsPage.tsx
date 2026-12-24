import {
  DEFAULT_PAGE_LIMIT,
  type Notification,
  type NotificationListMeta,
  type PaginationMeta,
} from '@ransora/shared';
import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';

import { AlertBanner } from '../components/ui/AlertBanner';
import { Badge } from '../components/ui/Badge';
import { Button } from '../components/ui/Button';
import { Card } from '../components/ui/Card';
import { EmptyState } from '../components/ui/EmptyState';
import { LoadingState } from '../components/ui/LoadingState';
import { PaginationControls } from '../components/ui/PaginationControls';
import { useRealtime } from '../context/RealtimeContext';
import { isAbortError, normalizeError } from '../lib/errors';
import { notificationsApi } from '../services/notificationsApi';
import { formatTimestamp } from '../utils/formatters';

function formatNotificationTypeLabel(type: string): string {
  return type.replaceAll('_', ' ');
}

export function NotificationsPage() {
  const {
    socketStatus,
    lastRealtimeError,
    notifications: liveNotifications,
    notificationsMeta: liveMeta,
    unreadCount,
    isNotificationsLoading,
    notificationsError,
    refreshNotifications,
    markNotificationRead,
    markAllNotificationsRead,
    sendPing,
  } = useRealtime();

  const [filterMode, setFilterMode] = useState<'all' | 'unread'>('all');
  const [page, setPage] = useState(1);

  const [pagedItems, setPagedItems] = useState<Notification[]>([]);
  const [pagedMeta, setPagedMeta] = useState<NotificationListMeta | null>(null);
  const [isLoadingPage, setIsLoadingPage] = useState(false);
  const [pageError, setPageError] = useState<string | null>(null);
  const [isMarkingAll, setIsMarkingAll] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [pingResult, setPingResult] = useState<string | null>(null);

  const useLiveFirstPage = filterMode === 'all' && page === 1;

  const loadFilteredPage = useCallback(
    async (signal?: AbortSignal) => {
      if (useLiveFirstPage) {
        return;
      }

      setIsLoadingPage(true);
      setPageError(null);
      try {
        const response = await notificationsApi.listNotifications(
          {
            ...(filterMode === 'unread' ? { unreadOnly: true } : {}),
            page,
            limit: DEFAULT_PAGE_LIMIT,
          },
          signal,
        );
        setPagedItems(response.items);
        setPagedMeta(response.meta);
      } catch (error) {
        if (isAbortError(error)) {
          return;
        }
        setPageError(normalizeError(error, 'Failed to load notifications.').message);
      } finally {
        setIsLoadingPage(false);
      }
    },
    [filterMode, page, useLiveFirstPage],
  );

  useEffect(() => {
    if (useLiveFirstPage) {
      return;
    }
    const controller = new AbortController();
    void loadFilteredPage(controller.signal);
    return () => {
      controller.abort();
    };
  }, [loadFilteredPage, useLiveFirstPage]);

  const activeItems = useLiveFirstPage ? liveNotifications : pagedItems;
  const fallbackPagination: PaginationMeta = {
    count: activeItems.length,
    total: activeItems.length,
    limit: DEFAULT_PAGE_LIMIT,
    offset: 0,
    page: 1,
    totalPages: activeItems.length > 0 ? 1 : 0,
    hasMore: false,
  };
  const activeMeta = (useLiveFirstPage ? liveMeta : pagedMeta) ?? fallbackPagination;
  const activeLoading = useLiveFirstPage ? isNotificationsLoading : isLoadingPage;
  const activeError = useLiveFirstPage ? notificationsError : pageError;

  const handleMarkSingle = async (notificationId: number) => {
    setActionError(null);
    try {
      await markNotificationRead(notificationId);
      if (!useLiveFirstPage) {
        await loadFilteredPage();
      }
    } catch (error) {
      setActionError(
        normalizeError(error, 'Unable to mark notification as read.').message,
      );
    }
  };

  const handleMarkAll = async () => {
    setActionError(null);
    setIsMarkingAll(true);
    try {
      await markAllNotificationsRead();
      if (!useLiveFirstPage) {
        await loadFilteredPage();
      }
    } catch (error) {
      setActionError(
        normalizeError(error, 'Unable to mark all notifications read.').message,
      );
    } finally {
      setIsMarkingAll(false);
    }
  };

  const handleVerifySocket = async () => {
    setPingResult('Checking live connection...');
    const ack = await sendPing();
    if (ack) {
      setPingResult(
        `Verified via Socket.IO at ${formatTimestamp(ack.serverTime)} (User #${ack.userId})`,
      );
    } else {
      setPingResult('Socket is currently disconnected or timed out.');
    }
  };

  return (
    <div className="form-stack">
      <div className="page-header">
        <div>
          <h1 className="page-header-title">Notifications Inbox</h1>
          <p className="page-header-description">
            User-specific alerts persisted in PostgreSQL and streamed via authenticated
            Socket.IO rooms.
          </p>
        </div>

        <div className="page-header-actions">
          <Button
            variant="secondary"
            size="sm"
            onClick={() => {
              if (useLiveFirstPage) {
                void refreshNotifications();
              } else {
                void loadFilteredPage();
              }
            }}
          >
            Refresh
          </Button>
          <Button
            size="sm"
            disabled={unreadCount === 0 || isMarkingAll}
            onClick={() => {
              void handleMarkAll();
            }}
          >
            {isMarkingAll ? 'Marking Read...' : `Mark All Read (${unreadCount})`}
          </Button>
        </div>
      </div>

      <Card
        title="Real-Time Delivery Status"
        subtitle={`Current unread count: ${unreadCount}`}
        actions={
          <Button
            variant="secondary"
            size="sm"
            disabled={socketStatus !== 'connected'}
            onClick={() => {
              void handleVerifySocket();
            }}
          >
            Ping Live Socket
          </Button>
        }
      >
        <div className="meta-inline">
          <Badge tone={socketStatus === 'connected' ? 'success' : 'warning'}>
            {socketStatus === 'connected'
              ? 'Socket.IO Connected'
              : `Socket Status: ${socketStatus}`}
          </Badge>
          {pingResult ? <span className="form-hint">{pingResult}</span> : null}
        </div>
        {lastRealtimeError ? (
          <AlertBanner tone="warning" message={lastRealtimeError} />
        ) : null}
      </Card>

      <div className="page-header-actions">
        <Button
          variant={filterMode === 'all' ? 'primary' : 'secondary'}
          size="sm"
          onClick={() => {
            setFilterMode('all');
            setPage(1);
          }}
        >
          All Notifications
        </Button>
        <Button
          variant={filterMode === 'unread' ? 'primary' : 'secondary'}
          size="sm"
          onClick={() => {
            setFilterMode('unread');
            setPage(1);
          }}
        >
          Unread Only ({unreadCount})
        </Button>
      </div>

      {activeError ? (
        <AlertBanner
          tone="danger"
          message={activeError}
          onRetry={() => {
            if (useLiveFirstPage) {
              void refreshNotifications();
            } else {
              void loadFilteredPage();
            }
          }}
        />
      ) : null}

      {actionError ? (
        <AlertBanner
          tone="danger"
          message={actionError}
          onDismiss={() => setActionError(null)}
        />
      ) : null}

      <Card>
        {activeLoading ? (
          <LoadingState label="Loading notifications..." />
        ) : activeItems.length === 0 ? (
          <EmptyState
            title={
              filterMode === 'unread' ? 'No unread notifications' : 'No notifications yet'
            }
            description={
              filterMode === 'unread'
                ? 'You have read all incoming notifications.'
                : 'Task assignments, status updates, and project collaboration events will arrive here in real time.'
            }
          />
        ) : (
          <div className="item-list">
            {activeItems.map((notification) => {
              const isUnread = notification.readAt === null;
              return (
                <article
                  key={notification.id}
                  className={`list-row ${isUnread ? 'is-unread' : ''}`.trim()}
                >
                  <div className="form-stack" style={{ gap: '0.35rem', flex: 1 }}>
                    <div className="meta-inline">
                      <Badge tone={isUnread ? 'info' : 'neutral'}>
                        {isUnread ? 'Unread' : 'Read'}
                      </Badge>
                      <Badge tone="neutral">
                        {formatNotificationTypeLabel(notification.type)}
                      </Badge>
                      {notification.projectName ? (
                        <Link
                          to={
                            notification.projectId
                              ? `/projects/${notification.projectId}`
                              : '/projects'
                          }
                          className="form-hint"
                        >
                          {notification.projectName}
                        </Link>
                      ) : null}
                    </div>

                    <p className="alert-message">{notification.message}</p>

                    <div className="meta-inline">
                      {notification.actorName ? (
                        <span>By {notification.actorName}</span>
                      ) : null}
                      <span>{formatTimestamp(notification.createdAt)}</span>
                      {notification.readAt ? (
                        <span>Read {formatTimestamp(notification.readAt)}</span>
                      ) : null}
                    </div>
                  </div>

                  {isUnread ? (
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() => {
                        void handleMarkSingle(notification.id);
                      }}
                    >
                      Mark Read
                    </Button>
                  ) : null}
                </article>
              );
            })}

            <PaginationControls
              meta={activeMeta}
              isLoading={activeLoading}
              onPageChange={(nextPage) => setPage(nextPage)}
            />
          </div>
        )}
      </Card>
    </div>
  );
}
