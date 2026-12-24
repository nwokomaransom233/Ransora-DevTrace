import {
  buildPaginationMeta,
  DEFAULT_PAGE_LIMIT,
  type MarkAllNotificationsReadPayload,
  type Notification,
  type NotificationListMeta,
  type NotificationQueryParams,
  type NotificationUnreadSummary,
} from '@ransora/shared';

import { httpClient } from './httpClient';

export const notificationsApi = {
  async listNotifications(
    params?: NotificationQueryParams,
    signal?: AbortSignal,
  ): Promise<{ items: Notification[]; meta: NotificationListMeta }> {
    const response = await httpClient.requestEnvelope<
      Notification[],
      NotificationListMeta
    >('/notifications', {
      query: params
        ? {
            unreadOnly: params.unreadOnly,
            limit: params.limit,
            offset: params.offset,
            page: params.page,
          }
        : undefined,
      ...(signal ? { signal } : {}),
    });

    const fallbackPagination = buildPaginationMeta(
      response.data.length,
      response.data.length,
      params?.limit ?? DEFAULT_PAGE_LIMIT,
      params?.offset ?? 0,
    );

    return {
      items: response.data,
      meta: response.meta ?? {
        ...fallbackPagination,
        unreadCount: response.data.filter((item) => item.readAt === null).length,
      },
    };
  },

  getUnreadCount(signal?: AbortSignal): Promise<NotificationUnreadSummary> {
    return httpClient.request<NotificationUnreadSummary>('/notifications/unread-count', {
      ...(signal ? { signal } : {}),
    });
  },

  getNotification(notificationId: number, signal?: AbortSignal): Promise<Notification> {
    return httpClient.request<Notification>(`/notifications/${notificationId}`, {
      ...(signal ? { signal } : {}),
    });
  },

  markAsRead(notificationId: number): Promise<Notification> {
    return httpClient.request<Notification>(`/notifications/${notificationId}/read`, {
      method: 'PATCH',
    });
  },

  markAllAsRead(): Promise<MarkAllNotificationsReadPayload> {
    return httpClient.request<MarkAllNotificationsReadPayload>(
      '/notifications/read-all',
      {
        method: 'POST',
      },
    );
  },
};
