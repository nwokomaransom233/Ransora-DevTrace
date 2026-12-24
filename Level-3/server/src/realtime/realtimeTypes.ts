import type { ApiErrorCode, Notification, UserPublic } from '@ransora/shared';

export interface AuthenticatedSocketData {
  user: UserPublic;
  room: string;
  jwtId: string;
  expiresAtMs: number;
}

export interface RealtimePublisher {
  publishNotificationCreated(notification: Notification): void;
  publishNotificationUpdated(notification: Notification): void;
  publishNotificationsReadAll(recipientId: number, updatedCount: number): void;
  disconnectUserSockets(
    userId: number,
    reason: { readonly code: ApiErrorCode; readonly message: string },
  ): Promise<number>;
}

export interface RealtimeRoomBroadcastTarget {
  to(room: string): {
    emit(event: string, payload: unknown): unknown;
  };
}

export interface SocketRateLimitSettings {
  readonly handshakeWindowMs?: number;
  readonly handshakeMaxAttempts?: number;
  readonly eventWindowMs?: number;
  readonly eventMaxCount?: number;
}
