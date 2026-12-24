import {
  type ApiErrorCode,
  type Notification,
  type RealtimeNotificationEventPayload,
  type RealtimeNotificationsReadAllPayload,
  SERVER_TO_CLIENT_EVENTS,
} from '@ransora/shared';

import type { AppLogger } from '../logging/logger.ts';
import type { RealtimePublisher, RealtimeRoomBroadcastTarget } from './realtimeTypes.ts';
import { deriveAuthenticatedUserRoom } from './userRooms.ts';

/**
 * Strips any unexpected fields from a Notification record so Socket.IO
 * payloads strictly serialize sanitized public Notification DTO fields.
 */
export function sanitizeNotificationDto(notification: Notification): Notification {
  return {
    id: notification.id,
    recipientId: notification.recipientId,
    actorId: notification.actorId,
    actorName: notification.actorName,
    projectId: notification.projectId,
    projectName: notification.projectName,
    taskId: notification.taskId,
    type: notification.type,
    message: notification.message,
    readAt: notification.readAt,
    createdAt: notification.createdAt,
  };
}

export interface CreateRealtimePublisherDependencies {
  readonly getBroadcastTarget: () => RealtimeRoomBroadcastTarget | null;
  readonly disconnectUser: (
    userId: number,
    reason: { readonly code: ApiErrorCode; readonly message: string },
  ) => Promise<number>;
  readonly logger?: AppLogger;
}

/**
 * No-op fallback publisher for pure service unit tests or HTTP-only runtimes
 * without an attached Socket.IO server.
 */
export function createNoopRealtimePublisher(): RealtimePublisher {
  return {
    publishNotificationCreated(): void {
      // Intentional no-op when real-time transport is not attached.
    },
    publishNotificationUpdated(): void {
      // Intentional no-op when real-time transport is not attached.
    },
    publishNotificationsReadAll(): void {
      // Intentional no-op when real-time transport is not attached.
    },
    disconnectUserSockets(): Promise<number> {
      return Promise.resolve(0);
    },
  };
}

/**
 * Mutable-binding publisher wrapping a lazily attached Socket.IO server so domain
 * services receive one stable reference without creating circular imports with
 * `http.Server` or `socketServer.ts`.
 *
 * Emits best-effort user-room events strictly AFTER database transactions commit.
 */
export function createRealtimePublisher(
  deps: CreateRealtimePublisherDependencies,
): RealtimePublisher {
  function emitToUserRoom(userId: number, eventName: string, payload: unknown): void {
    const target = deps.getBroadcastTarget();
    if (!target) {
      return;
    }

    try {
      const room = deriveAuthenticatedUserRoom({ id: userId });
      target.to(room).emit(eventName, payload);
    } catch (error: unknown) {
      const errorName = error instanceof Error ? error.name : 'UnknownError';
      deps.logger?.warn(
        {
          errorName,
          eventName,
          recipientId: userId,
        },
        'Best-effort Socket.IO room emission failed.',
      );
    }
  }

  return {
    publishNotificationCreated(notification: Notification): void {
      const sanitized = sanitizeNotificationDto(notification);
      const payload: RealtimeNotificationEventPayload = { notification: sanitized };
      emitToUserRoom(
        sanitized.recipientId,
        SERVER_TO_CLIENT_EVENTS.NOTIFICATION_CREATED,
        payload,
      );
    },

    publishNotificationUpdated(notification: Notification): void {
      const sanitized = sanitizeNotificationDto(notification);
      const payload: RealtimeNotificationEventPayload = { notification: sanitized };
      emitToUserRoom(
        sanitized.recipientId,
        SERVER_TO_CLIENT_EVENTS.NOTIFICATION_UPDATED,
        payload,
      );
    },

    publishNotificationsReadAll(recipientId: number, updatedCount: number): void {
      const payload: RealtimeNotificationsReadAllPayload = {
        recipientId,
        updatedCount,
      };
      emitToUserRoom(
        recipientId,
        SERVER_TO_CLIENT_EVENTS.NOTIFICATIONS_READ_ALL,
        payload,
      );
    },

    disconnectUserSockets(
      userId: number,
      reason: { readonly code: ApiErrorCode; readonly message: string },
    ): Promise<number> {
      return deps.disconnectUser(userId, reason);
    },
  };
}
