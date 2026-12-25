import type { Server as HttpServer } from 'node:http';

import {
  type ApiErrorCode,
  type ClientToServerEvents,
  type RealtimeReadyPayload,
  SERVER_TO_CLIENT_EVENTS,
  type ServerToClientEvents,
  SOCKET_IO_PATH,
} from '@ransora/shared';
import { Server as SocketIOServer } from 'socket.io';

import type { AppLogger } from '../logging/logger.ts';
import type { UserRepository } from '../repositories/userRepository.ts';
import type { AccessTokenService } from '../security/jwt.ts';
import { createRealtimePublisher } from './realtimePublisher.ts';
import type {
  AuthenticatedSocketData,
  RealtimePublisher,
  SocketRateLimitSettings,
} from './realtimeTypes.ts';
import { createSocketAuthMiddleware } from './socketAuthMiddleware.ts';
import {
  type AuthenticatedRealtimeSocket,
  DEFAULT_MAX_EVENT_PAYLOAD_BYTES,
  registerSocketEventHandlers,
} from './socketEvents.ts';
import {
  buildAllowedOriginSet,
  validateSocketHandshakeOrigin,
} from './socketOriginGuard.ts';
import { createHandshakeRateLimiter } from './socketRateLimiter.ts';

export const DEFAULT_SOCKET_PING_INTERVAL_MS = 25_000;
export const DEFAULT_SOCKET_PING_TIMEOUT_MS = 20_000;
export const DEFAULT_SOCKET_CONNECT_TIMEOUT_MS = 15_000;
export const DEFAULT_SOCKET_MAX_HTTP_BUFFER_SIZE = 16 * 1024;
export const DEFAULT_SOCKET_REVALIDATION_INTERVAL_MS = 60_000;

const MAX_NODE_TIMEOUT_MS = 2_147_483_647;

export interface CreateSocketServerOptions {
  readonly httpServer: HttpServer;
  readonly allowedOrigins: readonly string[];
  readonly accessTokenService: AccessTokenService;
  readonly userRepository: Pick<UserRepository, 'findById'>;
  readonly logger: AppLogger;
  readonly trustProxy?: boolean;
  readonly trustProxyHops?: number;
  readonly pingIntervalMs?: number;
  readonly pingTimeoutMs?: number;
  readonly connectTimeoutMs?: number;
  readonly maxHttpBufferSize?: number;
  readonly maxEventPayloadBytes?: number;
  readonly revalidationIntervalMs?: number;
  readonly rateLimits?: SocketRateLimitSettings;
}

export interface ManagedSocketServer {
  readonly io: SocketIOServer<
    ClientToServerEvents,
    ServerToClientEvents,
    Record<string, never>,
    AuthenticatedSocketData
  >;
  readonly publisher: RealtimePublisher;
  getConnectedSocketCountForUser(userId: number): number;
  getTotalConnectedSockets(): number;
  revalidateActiveConnections(): Promise<void>;
  close(): Promise<void>;
}

/**
 * Attaches a hardened Socket.IO v4 server to the existing Node `http.Server`,
 * enforcing strict Origin validation, handshake/event rate limiting, HS256 JWT +
 * live PostgreSQL authentication, server-derived private user rooms (`user:<id>`),
 * JWT-expiration disconnects, periodic DB account revalidation, and clean teardown.
 *
 * Transport behavior & limits:
 * - Supports WebSocket transport with HTTP long-polling fallback (`['websocket', 'polling']`).
 * - Single-instance in-memory tracking (`socketsByUser` + local rate-limit buckets);
 *   horizontal multi-instance clusters require an external adapter and shared store.
 */
export function createSocketServer(
  options: CreateSocketServerOptions,
): ManagedSocketServer {
  const { logger, accessTokenService, userRepository } = options;
  const allowedOriginSet = buildAllowedOriginSet(options.allowedOrigins);
  const trustProxy = options.trustProxy ?? false;
  const trustProxyHops = options.trustProxyHops;
  const revalidationIntervalMs =
    options.revalidationIntervalMs ?? DEFAULT_SOCKET_REVALIDATION_INTERVAL_MS;

  const handshakeRateLimiter = createHandshakeRateLimiter({
    windowMs: options.rateLimits?.handshakeWindowMs,
    maxAttempts: options.rateLimits?.handshakeMaxAttempts,
    trustProxy,
    trustProxyHops,
  });

  const socketsByUser = new Map<number, Set<AuthenticatedRealtimeSocket>>();
  const expiryTimersBySocket = new Map<string, ReturnType<typeof setTimeout>>();

  let closing = false;
  let closePromise: Promise<void> | null = null;
  let activeRevalidationPromise: Promise<void> | null = null;

  const io = new SocketIOServer<
    ClientToServerEvents,
    ServerToClientEvents,
    Record<string, never>,
    AuthenticatedSocketData
  >(options.httpServer, {
    path: SOCKET_IO_PATH,
    transports: ['websocket', 'polling'],
    allowEIO3: false,
    pingInterval: options.pingIntervalMs ?? DEFAULT_SOCKET_PING_INTERVAL_MS,
    pingTimeout: options.pingTimeoutMs ?? DEFAULT_SOCKET_PING_TIMEOUT_MS,
    connectTimeout: options.connectTimeoutMs ?? DEFAULT_SOCKET_CONNECT_TIMEOUT_MS,
    maxHttpBufferSize: options.maxHttpBufferSize ?? DEFAULT_SOCKET_MAX_HTTP_BUFFER_SIZE,
    cors: {
      origin: (requestOrigin, callback) => {
        const originCheck = validateSocketHandshakeOrigin(
          requestOrigin,
          allowedOriginSet,
        );
        if (!originCheck.allowed) {
          callback(null, false);
          return;
        }
        callback(null, true);
      },
      credentials: true,
      methods: ['GET', 'POST'],
    },
    allowRequest: (req, callback) => {
      if (closing) {
        callback('Server is shutting down.', false);
        return;
      }

      const originCheck = validateSocketHandshakeOrigin(
        req.headers.origin,
        allowedOriginSet,
      );
      if (!originCheck.allowed) {
        logger.warn(
          {
            securityEvent: 'socket.origin.rejected',
            reason: originCheck.reason,
          },
          'Blocked Socket.IO handshake with missing or untrusted Origin.',
        );
        callback(originCheck.reason ?? 'Untrusted Origin.', false);
        return;
      }

      const handshakeRate = handshakeRateLimiter.consume(req);
      if (!handshakeRate.allowed) {
        logger.warn(
          {
            securityEvent: 'socket.handshake.rate_limited',
            retryAfterMs: handshakeRate.retryAfterMs,
          },
          'Blocked Socket.IO handshake exceeding connection rate limit.',
        );
        callback('Too many connection attempts.', false);
        return;
      }

      callback(null, true);
    },
  });

  io.use(
    createSocketAuthMiddleware({
      accessTokenService,
      userRepository,
      logger,
    }),
  );

  function cleanupSocketResources(socket: AuthenticatedRealtimeSocket): void {
    const existingTimer = expiryTimersBySocket.get(socket.id);
    if (existingTimer) {
      clearTimeout(existingTimer);
      expiryTimersBySocket.delete(socket.id);
    }

    const userId = socket.data.user?.id;
    if (userId !== undefined) {
      const userSockets = socketsByUser.get(userId);
      if (userSockets) {
        userSockets.delete(socket);
        if (userSockets.size === 0) {
          socketsByUser.delete(userId);
        }
      }
    }
  }

  function disconnectUserSockets(
    userId: number,
    reason: { readonly code: ApiErrorCode; readonly message: string },
  ): Promise<number> {
    const userSockets = socketsByUser.get(userId);
    if (!userSockets || userSockets.size === 0) {
      return Promise.resolve(0);
    }

    const snapshot = [...userSockets];
    for (const socket of snapshot) {
      socket.emit(SERVER_TO_CLIENT_EVENTS.ERROR, reason);
      socket.disconnect(true);
    }
    return Promise.resolve(snapshot.length);
  }

  const publisher = createRealtimePublisher({
    getBroadcastTarget: () => (closing ? null : io),
    disconnectUser: disconnectUserSockets,
    logger,
  });

  async function handleAuthenticatedConnection(
    socket: AuthenticatedRealtimeSocket,
  ): Promise<void> {
    if (closing) {
      socket.disconnect(true);
      return;
    }

    const authUser = socket.data.user;
    const roomName = socket.data.room;
    const remainingMs = socket.data.expiresAtMs - Date.now();

    if (remainingMs <= 0) {
      socket.emit(SERVER_TO_CLIENT_EVENTS.ERROR, {
        code: 'TOKEN_EXPIRED',
        message: 'Access token has expired.',
      });
      socket.disconnect(true);
      return;
    }

    await socket.join(roomName);

    if (closing || !socket.connected) {
      cleanupSocketResources(socket);
      return;
    }

    let userSockets = socketsByUser.get(authUser.id);
    if (!userSockets) {
      userSockets = new Set();
      socketsByUser.set(authUser.id, userSockets);
    }
    userSockets.add(socket);

    const boundedExpiryDelay = Math.max(1, Math.min(MAX_NODE_TIMEOUT_MS, remainingMs));
    const expiryTimer = setTimeout(() => {
      expiryTimersBySocket.delete(socket.id);
      if (socket.connected) {
        logger.info(
          {
            securityEvent: 'socket.token.expired',
            userId: authUser.id,
            socketId: socket.id,
          },
          'Disconnecting Socket.IO client because its access JWT expired.',
        );
        socket.emit(SERVER_TO_CLIENT_EVENTS.ERROR, {
          code: 'TOKEN_EXPIRED',
          message: 'Access token has expired. Re-authenticate to continue.',
        });
        socket.disconnect(true);
      }
    }, boundedExpiryDelay);
    expiryTimer.unref();
    expiryTimersBySocket.set(socket.id, expiryTimer);

    socket.once('disconnect', (reason: string) => {
      cleanupSocketResources(socket);
      logger.info(
        {
          event: 'socket.disconnected',
          userId: authUser.id,
          socketId: socket.id,
          reason,
        },
        'Authenticated Socket.IO client disconnected.',
      );
    });

    registerSocketEventHandlers({
      socket,
      logger,
      eventWindowMs: options.rateLimits?.eventWindowMs,
      eventMaxCount: options.rateLimits?.eventMaxCount,
      maxEventPayloadBytes:
        options.maxEventPayloadBytes ?? DEFAULT_MAX_EVENT_PAYLOAD_BYTES,
    });

    const readyPayload: RealtimeReadyPayload = {
      user: authUser,
      room: roomName,
      connectedAt: new Date().toISOString(),
      expiresAt: new Date(socket.data.expiresAtMs).toISOString(),
    };

    socket.emit(SERVER_TO_CLIENT_EVENTS.READY, readyPayload);

    logger.info(
      {
        event: 'socket.connected',
        userId: authUser.id,
        role: authUser.role,
        socketId: socket.id,
      },
      'Authenticated Socket.IO client connected to private user room.',
    );
  }

  io.on('connection', (socket) => {
    void handleAuthenticatedConnection(socket).catch((error: unknown) => {
      const errorName = error instanceof Error ? error.name : 'UnknownError';
      logger.error(
        { errorName, socketId: socket.id },
        'Error finalizing Socket.IO connection setup.',
      );
      cleanupSocketResources(socket);
      socket.disconnect(true);
    });
  });

  async function executeRevalidationSweep(): Promise<void> {
    if (closing || socketsByUser.size === 0) {
      return;
    }

    const connectedUserIds = [...socketsByUser.keys()];
    for (const userId of connectedUserIds) {
      if (closing) {
        return;
      }

      try {
        const liveUser = await userRepository.findById(userId);
        if (!liveUser) {
          await disconnectUserSockets(userId, {
            code: 'TOKEN_INVALID',
            message: 'Authenticated user account no longer exists.',
          });
          continue;
        }

        if (!liveUser.isActive) {
          await disconnectUserSockets(userId, {
            code: 'ACCOUNT_DISABLED',
            message: 'This user account has been disabled.',
          });
          continue;
        }

        const activeSockets = socketsByUser.get(userId);
        if (activeSockets) {
          for (const socket of activeSockets) {
            socket.data.user = liveUser;
          }
        }
      } catch (error: unknown) {
        const errorName = error instanceof Error ? error.name : 'UnknownError';
        logger.warn(
          {
            securityEvent: 'socket.revalidation.failed',
            userId,
            errorName,
          },
          'Periodic Socket.IO account revalidation query failed.',
        );
      }
    }
  }

  function revalidateActiveConnections(): Promise<void> {
    if (closing || activeRevalidationPromise !== null) {
      return activeRevalidationPromise ?? Promise.resolve();
    }

    const sweep = executeRevalidationSweep().finally(() => {
      if (activeRevalidationPromise === sweep) {
        activeRevalidationPromise = null;
      }
    });
    activeRevalidationPromise = sweep;
    return sweep;
  }

  let revalidationTimer: ReturnType<typeof setInterval> | null = null;
  if (revalidationIntervalMs >= 10) {
    revalidationTimer = setInterval(() => {
      void revalidateActiveConnections();
    }, revalidationIntervalMs);
    revalidationTimer.unref();
  }

  return {
    io,
    publisher,

    getConnectedSocketCountForUser(userId: number): number {
      return socketsByUser.get(userId)?.size ?? 0;
    },

    getTotalConnectedSockets(): number {
      let count = 0;
      for (const userSet of socketsByUser.values()) {
        count += userSet.size;
      }
      return count;
    },

    revalidateActiveConnections,

    close(): Promise<void> {
      if (closePromise !== null) {
        return closePromise;
      }

      closePromise = (async () => {
        closing = true;

        if (revalidationTimer !== null) {
          clearInterval(revalidationTimer);
          revalidationTimer = null;
        }

        if (activeRevalidationPromise !== null) {
          await activeRevalidationPromise;
        }

        for (const timer of expiryTimersBySocket.values()) {
          clearTimeout(timer);
        }
        expiryTimersBySocket.clear();

        io.disconnectSockets(true);
        socketsByUser.clear();
        handshakeRateLimiter.reset();

        await new Promise<void>((resolve) => {
          void io.close(() => {
            resolve();
          });
        });

        logger.info('Socket.IO server closed.');
      })();

      return closePromise;
    },
  };
}
