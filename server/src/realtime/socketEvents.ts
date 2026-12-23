import {
  CLIENT_TO_SERVER_EVENTS,
  type ClientToServerEvents,
  type RealtimeErrorPayload,
  type RealtimePingAckPayload,
  SERVER_TO_CLIENT_EVENTS,
  type ServerToClientEvents,
  validateRealtimePingPayload,
} from '@ransora/shared';
import type { Socket } from 'socket.io';

import type { AppLogger } from '../logging/logger.ts';
import type { AuthenticatedSocketData } from './realtimeTypes.ts';
import { createSocketEventRateLimiter } from './socketRateLimiter.ts';

export const DEFAULT_MAX_EVENT_PAYLOAD_BYTES = 8 * 1024;

export type AuthenticatedRealtimeSocket = Socket<
  ClientToServerEvents,
  ServerToClientEvents,
  Record<string, never>,
  AuthenticatedSocketData
>;

export interface RegisterSocketEventsOptions {
  readonly socket: AuthenticatedRealtimeSocket;
  readonly logger: AppLogger;
  readonly eventWindowMs?: number;
  readonly eventMaxCount?: number;
  readonly maxEventPayloadBytes?: number;
}

function measureArgsByteLength(
  args: readonly unknown[],
  maxBytes: number,
): number | null {
  let totalBytes = 0;
  for (const arg of args) {
    if (typeof arg === 'function') {
      continue;
    }
    if (arg === undefined) {
      continue;
    }
    try {
      const serialized = JSON.stringify(arg);
      if (serialized === undefined) {
        continue;
      }
      totalBytes += Buffer.byteLength(serialized, 'utf8');
      if (totalBytes > maxBytes) {
        return totalBytes;
      }
    } catch {
      return null;
    }
  }
  return totalBytes;
}

function emitSocketError(
  socket: AuthenticatedRealtimeSocket,
  payload: RealtimeErrorPayload,
): void {
  socket.emit(SERVER_TO_CLIENT_EVENTS.ERROR, payload);
}

/**
 * Registers validated client-to-server handlers (`realtime:ping`), sliding-window
 * event flood limiting, per-event payload size enforcement, and explicit denial
 * of any unauthorized or arbitrary client room-subscription events (`join`, etc.).
 */
export function registerSocketEventHandlers(options: RegisterSocketEventsOptions): void {
  const { socket, logger } = options;
  const maxEventPayloadBytes =
    options.maxEventPayloadBytes ?? DEFAULT_MAX_EVENT_PAYLOAD_BYTES;

  const eventRateLimiter = createSocketEventRateLimiter({
    windowMs: options.eventWindowMs,
    maxEvents: options.eventMaxCount,
  });

  function guardIncomingEvent(eventName: string, args: readonly unknown[]): boolean {
    const rate = eventRateLimiter.consume();
    if (!rate.allowed) {
      logger.warn(
        {
          securityEvent: 'socket.event.rate_limited',
          userId: socket.data.user.id,
          socketId: socket.id,
          eventName: eventName.slice(0, 64),
        },
        'Disconnecting Socket.IO client after exceeding event rate limit.',
      );
      emitSocketError(socket, {
        code: 'RATE_LIMITED',
        message: 'Too many real-time events sent. Connection closed.',
      });
      socket.disconnect(true);
      return false;
    }

    const byteSize = measureArgsByteLength(args, maxEventPayloadBytes);
    if (byteSize === null) {
      emitSocketError(socket, {
        code: 'VALIDATION_ERROR',
        message: 'Malformed WebSocket event payload.',
      });
      return false;
    }

    if (byteSize > maxEventPayloadBytes) {
      logger.warn(
        {
          securityEvent: 'socket.event.payload_too_large',
          userId: socket.data.user.id,
          socketId: socket.id,
          byteSize,
        },
        'Rejected oversized incoming Socket.IO event payload.',
      );
      emitSocketError(socket, {
        code: 'PAYLOAD_TOO_LARGE',
        message: 'Incoming WebSocket payload exceeds allowed size limit.',
      });
      return false;
    }

    return true;
  }

  socket.on(CLIENT_TO_SERVER_EVENTS.PING, (...rawArgs: unknown[]) => {
    if (!guardIncomingEvent(CLIENT_TO_SERVER_EVENTS.PING, rawArgs)) {
      return;
    }

    let payloadArg: unknown;
    let ackCallback: unknown;

    if (rawArgs.length === 1 && typeof rawArgs[0] === 'function') {
      ackCallback = rawArgs[0];
    } else if (rawArgs.length <= 2) {
      payloadArg = rawArgs[0];
      ackCallback = rawArgs[1];
    } else {
      emitSocketError(socket, {
        code: 'VALIDATION_ERROR',
        message: 'Unexpected arguments supplied to realtime:ping.',
      });
      return;
    }

    const validation = validateRealtimePingPayload(payloadArg);
    if (!validation.valid) {
      emitSocketError(socket, {
        code: 'VALIDATION_ERROR',
        message: validation.errors[0] ?? 'Invalid realtime:ping payload.',
      });
      return;
    }

    if (typeof ackCallback === 'function') {
      const ackResponse: RealtimePingAckPayload = {
        ok: true,
        serverTime: new Date().toISOString(),
        userId: socket.data.user.id,
      };
      (ackCallback as (response: RealtimePingAckPayload) => void)(ackResponse);
    }
  });

  socket.onAny((eventName: string, ...args: unknown[]) => {
    if (eventName === CLIENT_TO_SERVER_EVENTS.PING) {
      return;
    }

    if (!guardIncomingEvent(eventName, args)) {
      return;
    }

    logger.warn(
      {
        securityEvent: 'socket.event.forbidden',
        userId: socket.data.user.id,
        socketId: socket.id,
        eventName: eventName.slice(0, 64),
      },
      'Rejected unsupported or unauthorized client WebSocket event.',
    );

    emitSocketError(socket, {
      code: 'FORBIDDEN',
      message: 'Unsupported event or unauthorized room subscription.',
    });
  });
}
