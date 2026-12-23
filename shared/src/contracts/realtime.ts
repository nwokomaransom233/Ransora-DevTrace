import type { ApiErrorCode } from './api.js';
import type { Notification } from './notification.js';
import type { UserPublic } from './user.js';
import { isPlainObject, type ValidationResult } from '../validation/constants.js';

/**
 * Canonical Phase 4 Socket.IO event names and sanitized payload DTOs.
 *
 * Room naming is strictly server-derived (`user:<authenticated-user-id>`) from
 * the database-verified access token identity. Client-initiated arbitrary room
 * subscription events (`join`, `leave`, `subscribe`, etc.) are not exposed and
 * are rejected server-side.
 */

export const SOCKET_IO_PATH = '/socket.io' as const;

export const SERVER_TO_CLIENT_EVENTS = {
  READY: 'realtime:ready',
  ERROR: 'realtime:error',
  NOTIFICATION_CREATED: 'notification:created',
  NOTIFICATION_UPDATED: 'notification:updated',
  NOTIFICATIONS_READ_ALL: 'notification:read-all',
} as const;

export const CLIENT_TO_SERVER_EVENTS = {
  PING: 'realtime:ping',
} as const;

export const REALTIME_PING_MAX_CLIENT_TIME_LENGTH = 64;

export interface RealtimeReadyPayload {
  readonly user: UserPublic;
  readonly room: string;
  readonly connectedAt: string;
  readonly expiresAt: string;
}

export interface RealtimeErrorPayload {
  readonly code: ApiErrorCode;
  readonly message: string;
}

export interface RealtimeNotificationEventPayload {
  readonly notification: Notification;
}

export interface RealtimeNotificationsReadAllPayload {
  readonly recipientId: number;
  readonly updatedCount: number;
}

export interface RealtimePingPayload {
  readonly clientTime?: string;
}

export interface RealtimePingAckPayload {
  readonly ok: true;
  readonly serverTime: string;
  readonly userId: number;
}

export interface ServerToClientEvents {
  [SERVER_TO_CLIENT_EVENTS.READY]: (payload: RealtimeReadyPayload) => void;
  [SERVER_TO_CLIENT_EVENTS.ERROR]: (payload: RealtimeErrorPayload) => void;
  [SERVER_TO_CLIENT_EVENTS.NOTIFICATION_CREATED]: (
    payload: RealtimeNotificationEventPayload,
  ) => void;
  [SERVER_TO_CLIENT_EVENTS.NOTIFICATION_UPDATED]: (
    payload: RealtimeNotificationEventPayload,
  ) => void;
  [SERVER_TO_CLIENT_EVENTS.NOTIFICATIONS_READ_ALL]: (
    payload: RealtimeNotificationsReadAllPayload,
  ) => void;
}

export interface ClientToServerEvents {
  [CLIENT_TO_SERVER_EVENTS.PING]: (
    payload: RealtimePingPayload | undefined,
    ack?: (response: RealtimePingAckPayload) => void,
  ) => void;
}

/**
 * Derives the server-controlled private user room name from an authenticated
 * positive integer user ID.
 */
export function formatUserRoomName(userId: number): string {
  if (!Number.isSafeInteger(userId) || userId < 1) {
    throw new Error('User room identifier requires a positive integer user ID.');
  }
  return `user:${userId}`;
}

/**
 * Validates optional client `realtime:ping` payloads so malformed objects,
 * oversized fields, or unexpected extra properties are rejected safely.
 */
export function validateRealtimePingPayload(
  input: unknown,
): ValidationResult<RealtimePingPayload> {
  if (input === undefined) {
    return {
      valid: true,
      value: {},
      errors: [],
    };
  }

  if (!isPlainObject(input)) {
    return {
      valid: false,
      errors: ['realtime:ping payload must be omitted or a plain JSON object.'],
    };
  }

  const keys = Object.keys(input);
  const unknownKeys = keys.filter((key) => key !== 'clientTime');
  if (unknownKeys.length > 0) {
    return {
      valid: false,
      errors: [
        `Unexpected properties in realtime:ping payload: ${unknownKeys.join(', ')}.`,
      ],
    };
  }

  if (input.clientTime === undefined) {
    return {
      valid: true,
      value: {},
      errors: [],
    };
  }

  if (typeof input.clientTime !== 'string') {
    return {
      valid: false,
      errors: ['clientTime must be a string.'],
    };
  }

  const trimmed = input.clientTime.trim();
  if (trimmed.length === 0 || trimmed.length > REALTIME_PING_MAX_CLIENT_TIME_LENGTH) {
    return {
      valid: false,
      errors: [
        `clientTime must be between 1 and ${REALTIME_PING_MAX_CLIENT_TIME_LENGTH} characters.`,
      ],
    };
  }

  return {
    valid: true,
    value: { clientTime: trimmed },
    errors: [],
  };
}
