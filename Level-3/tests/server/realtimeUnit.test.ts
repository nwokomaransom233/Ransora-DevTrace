import assert from 'node:assert/strict';
import http from 'node:http';
import { Writable } from 'node:stream';
import { describe, it } from 'node:test';

import {
  CLIENT_TO_SERVER_EVENTS,
  type ClientToServerEvents,
  type Notification,
  type RealtimeErrorPayload,
  type RealtimePingAckPayload,
  type RealtimeReadyPayload,
  SERVER_TO_CLIENT_EVENTS,
  type ServerToClientEvents,
  type UserPublic,
} from '@ransora/shared';
import { io as createSocketClient, type Socket as ClientSocket } from 'socket.io-client';

import { EnvConfigurationError } from '../../server/src/config/env.ts';
import { createAppLogger } from '../../server/src/logging/logger.ts';
import {
  createRealtimePublisher,
  sanitizeNotificationDto,
} from '../../server/src/realtime/realtimePublisher.ts';
import {
  buildAllowedOriginSet,
  validateSocketHandshakeOrigin,
} from '../../server/src/realtime/socketOriginGuard.ts';
import {
  createHandshakeRateLimiter,
  createSocketEventRateLimiter,
  extractHandshakeClientIp,
} from '../../server/src/realtime/socketRateLimiter.ts';
import {
  createSocketServer,
  type CreateSocketServerOptions,
} from '../../server/src/realtime/socketServer.ts';
import {
  deriveAuthenticatedUserRoom,
  isServerDerivedUserRoom,
} from '../../server/src/realtime/userRooms.ts';
import { createAccessTokenService } from '../../server/src/security/jwt.ts';

const UNIT_ACCESS_SECRET = 'phase4-unit-access-secret-min-32bytes!!';
const TRUSTED_ORIGIN = 'http://localhost:5173';

type TypedTestClient = ClientSocket<ServerToClientEvents, ClientToServerEvents>;

function makeUser(overrides: Partial<UserPublic> = {}): UserPublic {
  return {
    id: 1,
    name: 'Unit Socket User',
    email: 'unit.socket@devtrace.local',
    role: 'member',
    isActive: true,
    createdAt: '2026-12-23T00:00:00.000Z',
    updatedAt: '2026-12-23T00:00:00.000Z',
    ...overrides,
  };
}

function createMemoryLogSink(): {
  stream: Writable;
  getRawOutput: () => string;
} {
  const chunks: string[] = [];
  const stream = new Writable({
    write(chunk: Buffer | string, _encoding, callback) {
      chunks.push(typeof chunk === 'string' ? chunk : chunk.toString('utf8'));
      callback();
    },
  });
  return {
    stream,
    getRawOutput: () => chunks.join(''),
  };
}

async function withMockedSocketServer<T>(
  config: Omit<CreateSocketServerOptions, 'httpServer' | 'allowedOrigins' | 'logger'> & {
    readonly allowedOrigins?: readonly string[];
    readonly logger?: ReturnType<typeof createAppLogger>;
  },
  work: (args: {
    baseUrl: string;
    socketServer: ReturnType<typeof createSocketServer>;
  }) => Promise<T>,
): Promise<T> {
  const httpServer = http.createServer((_req, res) => {
    res.statusCode = 404;
    res.end();
  });

  const socketServer = createSocketServer({
    httpServer,
    allowedOrigins: config.allowedOrigins ?? [TRUSTED_ORIGIN],
    logger: config.logger ?? createAppLogger({ level: 'silent' }),
    accessTokenService: config.accessTokenService,
    userRepository: config.userRepository,
    maxHttpBufferSize: config.maxHttpBufferSize,
    maxEventPayloadBytes: config.maxEventPayloadBytes,
    revalidationIntervalMs: config.revalidationIntervalMs,
    rateLimits: config.rateLimits,
  });

  await new Promise<void>((resolve) => {
    httpServer.listen(0, '127.0.0.1', resolve);
  });

  const addr = httpServer.address();
  if (!addr || typeof addr === 'string') {
    await socketServer.close();
    throw new Error('Failed to resolve unit Socket.IO port.');
  }

  try {
    return await work({
      baseUrl: `http://127.0.0.1:${addr.port}`,
      socketServer,
    });
  } finally {
    await socketServer.close();
    if (httpServer.listening) {
      await new Promise<void>((resolve) => {
        httpServer.close(() => resolve());
      });
    }
  }
}

function connectTestClient(
  baseUrl: string,
  options: {
    token?: string;
    origin?: string | null;
    query?: Record<string, string>;
  } = {},
): TypedTestClient {
  const extraHeaders: Record<string, string> = {};
  if (options.origin !== null) {
    extraHeaders.origin = options.origin ?? TRUSTED_ORIGIN;
  }

  return createSocketClient(baseUrl, {
    transports: ['websocket'],
    forceNew: true,
    reconnection: false,
    timeout: 4_000,
    ...(options.token !== undefined ? { auth: { token: options.token } } : {}),
    ...(options.query ? { query: options.query } : {}),
    ...(Object.keys(extraHeaders).length > 0 ? { extraHeaders } : {}),
  });
}

void describe('Phase 4 Mocked Unit Tests — Socket.IO Origin Guard, Room Isolation, Token Expiry & Abuse Limits', () => {
  void it('enforces strict Origin allowlists, server-derived user room naming, DTO sanitization, and local rate limiters', () => {
    assert.throws(() => buildAllowedOriginSet(['*']), EnvConfigurationError);
    assert.throws(
      () => buildAllowedOriginSet(['https://app.example.com/path']),
      EnvConfigurationError,
    );

    const allowedSet = buildAllowedOriginSet([TRUSTED_ORIGIN, 'https://app.ransora.dev']);
    assert.equal(validateSocketHandshakeOrigin(TRUSTED_ORIGIN, allowedSet).allowed, true);
    assert.equal(validateSocketHandshakeOrigin(undefined, allowedSet).allowed, false);
    assert.equal(
      validateSocketHandshakeOrigin([TRUSTED_ORIGIN], allowedSet).allowed,
      false,
    );
    assert.equal(validateSocketHandshakeOrigin('null', allowedSet).allowed, false);
    assert.equal(
      validateSocketHandshakeOrigin('https://app.ransora.dev.evil.example', allowedSet)
        .allowed,
      false,
    );

    const actor = makeUser({ id: 77 });
    assert.equal(deriveAuthenticatedUserRoom(actor), 'user:77');
    assert.equal(isServerDerivedUserRoom('user:77', 77), true);
    assert.equal(isServerDerivedUserRoom('user:78', 77), false);

    // Sanitizes notifications strictly and catches unexpected emit failures cleanly
    const emitted: Array<{ room: string; event: string; payload: unknown }> = [];
    const sink = createMemoryLogSink();
    const publisher = createRealtimePublisher({
      getBroadcastTarget: () => ({
        to: (room: string) => ({
          emit: (event: string, payload: unknown) => {
            emitted.push({ room, event, payload });
          },
        }),
      }),
      disconnectUser: () => Promise.resolve(0),
      logger: createAppLogger({ level: 'warn', stream: sink.stream }),
    });

    const dirtyNotif = {
      id: 1,
      recipientId: 42,
      actorId: 2,
      actorName: 'Alice',
      projectId: 5,
      projectName: 'Core',
      taskId: 9,
      type: 'task_assigned',
      message: 'Task assigned',
      readAt: null,
      createdAt: '2026-12-23T00:00:00.000Z',
      passwordHash: 'should_not_emit',
    } as Notification & { passwordHash: string };

    assert.equal('passwordHash' in sanitizeNotificationDto(dirtyNotif), false);
    publisher.publishNotificationCreated(dirtyNotif);
    assert.equal(emitted.length, 1);
    assert.equal(emitted[0]?.room, 'user:42');
    assert.equal(emitted[0]?.event, SERVER_TO_CLIENT_EVENTS.NOTIFICATION_CREATED);
    const notifJson = JSON.stringify(emitted[0]?.payload);
    assert.equal(notifJson.includes('should_not_emit'), false);

    // Limiter unit validation
    let nowMs = 1_000;
    const handshakeLimiter = createHandshakeRateLimiter({
      windowMs: 1_000,
      maxAttempts: 2,
      now: () => nowMs,
    });
    const fakeReq = {
      headers: {},
      socket: { remoteAddress: '::ffff:127.0.0.1' },
    } as http.IncomingMessage;
    assert.equal(handshakeLimiter.consume(fakeReq).allowed, true);
    assert.equal(handshakeLimiter.consume(fakeReq).allowed, true);
    assert.equal(handshakeLimiter.consume(fakeReq).allowed, false);
    nowMs = 2_100;
    assert.equal(handshakeLimiter.consume(fakeReq).allowed, true);

    // Trusted proxy IP extraction aligns with `trust proxy: 1` (rightmost proxy hop)
    const spoofedForwardedReq = {
      headers: {
        'x-forwarded-for': '198.51.100.1, 198.51.100.2, 203.0.113.50',
      },
      socket: { remoteAddress: '::ffff:10.0.0.5' },
    } as unknown as http.IncomingMessage;
    assert.equal(extractHandshakeClientIp(spoofedForwardedReq, false), '10.0.0.5');
    assert.equal(extractHandshakeClientIp(spoofedForwardedReq, true), '203.0.113.50');

    const arrayForwardedReq = {
      headers: {
        'x-forwarded-for': ['198.51.100.9', '203.0.113.50'],
      },
      socket: { remoteAddress: '10.0.0.5' },
    } as unknown as http.IncomingMessage;
    assert.equal(extractHandshakeClientIp(arrayForwardedReq, true), '203.0.113.50');

    const invalidForwardedReq = {
      headers: {
        'x-forwarded-for': '203.0.113.50, not-an-ip-address',
      },
      socket: { remoteAddress: '::ffff:10.0.0.8' },
    } as unknown as http.IncomingMessage;
    assert.equal(extractHandshakeClientIp(invalidForwardedReq, true), '10.0.0.8');

    // Spoofing leftmost IP must not bypass proxy handshake rate limits
    const proxyLimiter = createHandshakeRateLimiter({
      windowMs: 60_000,
      maxAttempts: 2,
      trustProxy: true,
      now: () => nowMs,
    });
    const reqWithFakeClientA = {
      headers: { 'x-forwarded-for': '198.51.100.11, 203.0.113.77' },
      socket: { remoteAddress: '10.0.0.5' },
    } as unknown as http.IncomingMessage;
    const reqWithFakeClientB = {
      headers: { 'x-forwarded-for': '198.51.100.99, 203.0.113.77' },
      socket: { remoteAddress: '10.0.0.5' },
    } as unknown as http.IncomingMessage;
    assert.equal(proxyLimiter.consume(reqWithFakeClientA).allowed, true);
    assert.equal(proxyLimiter.consume(reqWithFakeClientB).allowed, true);
    assert.equal(proxyLimiter.consume(reqWithFakeClientB).allowed, false);

    // Configurable multi-hop extraction (TRUST_PROXY_HOPS=2) matches Express `trust proxy: 2`
    const multiHopReq = {
      headers: {
        'x-forwarded-for': '198.51.100.1, 203.0.113.50, 172.71.0.10',
      },
      socket: { remoteAddress: '10.0.0.5' },
    } as unknown as http.IncomingMessage;
    assert.equal(extractHandshakeClientIp(multiHopReq, 2), '203.0.113.50');
    assert.equal(
      extractHandshakeClientIp(
        {
          headers: { 'x-forwarded-for': '203.0.113.50' },
          socket: { remoteAddress: '10.0.0.5' },
        } as unknown as http.IncomingMessage,
        2,
      ),
      '203.0.113.50',
    );
    assert.equal(
      extractHandshakeClientIp(
        {
          headers: { 'x-forwarded-for': '198.51.100.1, bad-ip, 172.71.0.10' },
          socket: { remoteAddress: '::ffff:10.0.0.9' },
        } as unknown as http.IncomingMessage,
        2,
      ),
      '10.0.0.9',
    );
    const twoHopLimiter = createHandshakeRateLimiter({
      windowMs: 60_000,
      maxAttempts: 1,
      trustProxy: true,
      trustProxyHops: 2,
      now: () => nowMs,
    });
    assert.equal(twoHopLimiter.consume(multiHopReq).allowed, true);
    assert.equal(twoHopLimiter.consume(multiHopReq).allowed, false);

    const eventLimiter = createSocketEventRateLimiter({
      windowMs: 500,
      maxEvents: 1,
      now: () => nowMs,
    });
    assert.equal(eventLimiter.consume().allowed, true);
    assert.equal(eventLimiter.consume().allowed, false);
  });

  void it('disconnects socket immediately when short-lived access JWT expires and blocks subsequent private events', async () => {
    const shortAccessTokenService = createAccessTokenService({
      accessSecret: UNIT_ACCESS_SECRET,
      expiresInSeconds: 2,
    });
    const user = makeUser({ id: 9 });

    await withMockedSocketServer(
      {
        accessTokenService: shortAccessTokenService,
        userRepository: {
          findById: (id) => Promise.resolve(id === user.id ? user : null),
        },
        revalidationIntervalMs: 60_000,
      },
      async ({ baseUrl, socketServer }) => {
        const token = shortAccessTokenService.signAccessToken({
          userId: user.id,
          role: user.role,
        }).token;

        const client = connectTestClient(baseUrl, { token });
        const errors: RealtimeErrorPayload[] = [];
        const receivedNotifications: Notification[] = [];

        const readyPayload = await new Promise<RealtimeReadyPayload>(
          (resolve, reject) => {
            client.once(SERVER_TO_CLIENT_EVENTS.READY, resolve);
            client.once('connect_error', reject);
          },
        );
        assert.equal(readyPayload.room, 'user:9');

        client.on(SERVER_TO_CLIENT_EVENTS.ERROR, (err) => {
          errors.push(err);
        });
        client.on(SERVER_TO_CLIENT_EVENTS.NOTIFICATION_CREATED, (payload) => {
          receivedNotifications.push(payload.notification);
        });

        await new Promise<void>((resolve) => {
          if (!client.connected) {
            resolve();
            return;
          }
          client.once('disconnect', () => resolve());
        });

        assert.equal(client.connected, false);
        assert.ok(errors.some((e) => e.code === 'TOKEN_EXPIRED'));

        // Emitting after expiration does not deliver to disconnected socket
        socketServer.publisher.publishNotificationCreated({
          id: 500,
          recipientId: user.id,
          actorId: 2,
          actorName: 'Manager',
          projectId: 1,
          projectName: 'Core',
          taskId: 1,
          type: 'task_assigned',
          message: 'Post-expiry event',
          readAt: null,
          createdAt: '2026-12-23T00:00:00.000Z',
        });
        await new Promise<void>((resolve) => {
          setTimeout(resolve, 60);
        });
        assert.equal(receivedNotifications.length, 0);
        client.close();
      },
    );
  });

  void it('enforces event rate limiting, oversized payload rejection, forbidden event denial, periodic revalidation, and active-socket shutdown', async () => {
    const tokenService = createAccessTokenService({
      accessSecret: UNIT_ACCESS_SECRET,
      expiresInSeconds: 300,
    });
    let currentUser: UserPublic | null = makeUser({ id: 15, isActive: true });

    await withMockedSocketServer(
      {
        accessTokenService: tokenService,
        userRepository: {
          findById: (id) => Promise.resolve(id === 15 ? currentUser : null),
        },
        maxHttpBufferSize: 2048,
        maxEventPayloadBytes: 256,
        revalidationIntervalMs: 60_000,
        rateLimits: {
          handshakeWindowMs: 10_000,
          handshakeMaxAttempts: 20,
          eventWindowMs: 10_000,
          eventMaxCount: 4,
        },
      },
      async ({ baseUrl, socketServer }) => {
        const token = tokenService.signAccessToken({
          userId: 15,
          role: 'member',
        }).token;

        const client1 = connectTestClient(baseUrl, { token });
        await new Promise<void>((resolve, reject) => {
          client1.once(SERVER_TO_CLIENT_EVENTS.READY, () => resolve());
          client1.once('connect_error', reject);
        });

        const clientErrors: RealtimeErrorPayload[] = [];
        client1.on(SERVER_TO_CLIENT_EVENTS.ERROR, (err) => {
          clientErrors.push(err);
        });

        // 1. Valid realtime:ping gets ack
        const pingAck = await new Promise<RealtimePingAckPayload>((resolve) => {
          client1.emit(
            CLIENT_TO_SERVER_EVENTS.PING,
            { clientTime: '2026-12-23T00:00:00Z' },
            resolve,
          );
        });
        assert.equal(pingAck.ok, true);
        assert.equal(pingAck.userId, 15);

        // 2. Client attempting unsupported room subscription receives FORBIDDEN
        (client1 as unknown as { emit: (e: string, p: unknown) => void }).emit('join', {
          room: 'user:1',
        });
        await new Promise<void>((resolve) => {
          setTimeout(resolve, 40);
        });
        assert.ok(clientErrors.some((e) => e.code === 'FORBIDDEN'));

        // 3. Oversized event argument (> maxEventPayloadBytes=256) rejected with PAYLOAD_TOO_LARGE
        (client1 as unknown as { emit: (e: string, p: unknown) => void }).emit(
          CLIENT_TO_SERVER_EVENTS.PING,
          { clientTime: 'x'.repeat(400) },
        );
        await new Promise<void>((resolve) => {
          setTimeout(resolve, 40);
        });
        assert.ok(clientErrors.some((e) => e.code === 'PAYLOAD_TOO_LARGE'));

        // 4. Exceeding event flood limit triggers RATE_LIMITED & disconnects socket cleanly
        for (let i = 0; i < 4; i += 1) {
          client1.emit(CLIENT_TO_SERVER_EVENTS.PING, undefined);
        }
        await new Promise<void>((resolve) => {
          if (!client1.connected) {
            resolve();
            return;
          }
          client1.once('disconnect', () => resolve());
        });
        assert.ok(clientErrors.some((e) => e.code === 'RATE_LIMITED'));
        client1.close();

        // 5. Periodic defense-in-depth revalidation disconnects when DB user is disabled out-of-band
        const client2 = connectTestClient(baseUrl, { token });
        await new Promise<void>((resolve, reject) => {
          client2.once(SERVER_TO_CLIENT_EVENTS.READY, () => resolve());
          client2.once('connect_error', reject);
        });
        const client2Errors: RealtimeErrorPayload[] = [];
        client2.on(SERVER_TO_CLIENT_EVENTS.ERROR, (err) => {
          client2Errors.push(err);
        });

        currentUser = makeUser({ id: 15, isActive: false });
        await socketServer.revalidateActiveConnections();
        await new Promise<void>((resolve) => {
          if (!client2.connected) {
            resolve();
            return;
          }
          client2.once('disconnect', () => resolve());
        });
        assert.ok(client2Errors.some((e) => e.code === 'ACCOUNT_DISABLED'));
        client2.close();

        // 6. Engine.IO transport maxHttpBufferSize (2048 bytes) drops oversized frame without crashing server
        currentUser = makeUser({ id: 15, isActive: true });
        const clientBuffer = connectTestClient(baseUrl, { token });
        await new Promise<void>((resolve, reject) => {
          clientBuffer.once(SERVER_TO_CLIENT_EVENTS.READY, () => resolve());
          clientBuffer.once('connect_error', reject);
        });
        (clientBuffer as unknown as { emit: (e: string, p: unknown) => void }).emit(
          CLIENT_TO_SERVER_EVENTS.PING,
          { clientTime: 'y'.repeat(3000) },
        );
        await new Promise<void>((resolve) => {
          if (!clientBuffer.connected) {
            resolve();
            return;
          }
          clientBuffer.once('disconnect', () => resolve());
        });
        assert.equal(clientBuffer.connected, false);
        clientBuffer.close();

        // 7. Active connection cleanly torn down on socketServer.close() without leaving open sockets
        const client3 = connectTestClient(baseUrl, { token });
        await new Promise<void>((resolve, reject) => {
          client3.once(SERVER_TO_CLIENT_EVENTS.READY, () => resolve());
          client3.once('connect_error', reject);
        });
        assert.equal(socketServer.getTotalConnectedSockets(), 1);
        await socketServer.close();
        assert.equal(socketServer.getTotalConnectedSockets(), 0);
        client3.close();
      },
    );
  });

  void it('enforces handshake rate limit per client IP across repeated connection floods', async () => {
    const tokenService = createAccessTokenService({
      accessSecret: UNIT_ACCESS_SECRET,
      expiresInSeconds: 300,
    });
    const user = makeUser({ id: 22 });

    await withMockedSocketServer(
      {
        accessTokenService: tokenService,
        userRepository: {
          findById: (id) => Promise.resolve(id === user.id ? user : null),
        },
        rateLimits: {
          handshakeWindowMs: 10_000,
          handshakeMaxAttempts: 2,
          eventWindowMs: 5_000,
          eventMaxCount: 20,
        },
      },
      async ({ baseUrl }) => {
        const token = tokenService.signAccessToken({
          userId: user.id,
          role: user.role,
        }).token;

        const c1 = connectTestClient(baseUrl, { token });
        await new Promise<void>((resolve, reject) => {
          c1.once(SERVER_TO_CLIENT_EVENTS.READY, () => resolve());
          c1.once('connect_error', reject);
        });

        const c2 = connectTestClient(baseUrl, { token });
        await new Promise<void>((resolve, reject) => {
          c2.once(SERVER_TO_CLIENT_EVENTS.READY, () => resolve());
          c2.once('connect_error', reject);
        });

        // 3rd handshake within window fails connection guard cleanly
        const c3 = connectTestClient(baseUrl, { token });
        const thirdError = await new Promise<Error>((resolve, reject) => {
          c3.once('connect_error', resolve);
          c3.once(SERVER_TO_CLIENT_EVENTS.READY, () =>
            reject(new Error('Expected 3rd handshake to be rate limited')),
          );
        });
        assert.ok(thirdError instanceof Error);

        c1.close();
        c2.close();
        c3.close();
      },
    );
  });
});
