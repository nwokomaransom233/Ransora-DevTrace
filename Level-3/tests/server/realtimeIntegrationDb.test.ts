import assert from 'node:assert/strict';
import { Writable } from 'node:stream';
import { after, before, beforeEach, describe, it } from 'node:test';

import {
  type ApiSuccessResponse,
  type AuthSessionPayload,
  type ClientToServerEvents,
  type Notification,
  type Project,
  type RealtimeErrorPayload,
  type RealtimeNotificationEventPayload,
  type RealtimeNotificationsReadAllPayload,
  type RealtimePingAckPayload,
  type RealtimeReadyPayload,
  SERVER_TO_CLIENT_EVENTS,
  CLIENT_TO_SERVER_EVENTS,
  SENSITIVE_INTERNAL_USER_FIELDS,
  type ServerToClientEvents,
  type Task,
} from '@ransora/shared';
import jwt from 'jsonwebtoken';
import { io as createSocketClient, type Socket as ClientSocket } from 'socket.io-client';

import { bootstrapSuperAdmin } from '../../server/db/bootstrapSuperAdmin.ts';
import { checkDatabaseHealth } from '../../server/src/config/db.ts';
import { createAppLogger } from '../../server/src/logging/logger.ts';
import {
  createNotificationRepository,
  createProjectMemberRepository,
  createProjectRepository,
  createTaskRepository,
  createUserRepository,
} from '../../server/src/repositories/index.ts';
import { REFRESH_COOKIE_NAME } from '../../server/src/security/refreshToken.ts';
import { type RunningServerHandle, startServer } from '../../server/src/server.ts';
import { createTaskService } from '../../server/src/services/taskService.ts';
import {
  type DevDatabaseSnapshot,
  readDevDatabaseSnapshot,
  resetVerifiedTestDatabaseTables,
  setupVerifiedTestDbContext,
  teardownTestDbContext,
  type TestDatabaseContext,
} from './helpers/testDbHarness.ts';

const TEST_ACCESS_SECRET = 'phase4-pg-access-secret-key-min-32b!';
const TEST_REFRESH_SECRET = 'phase4-pg-refresh-secret-key-min-32!';
const TRUSTED_ORIGIN = 'http://localhost:5173';

type TypedClient = ClientSocket<ServerToClientEvents, ClientToServerEvents>;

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

function extractCookieValue(headers: Headers): string | null {
  for (const header of headers.getSetCookie()) {
    if (header.startsWith(`${REFRESH_COOKIE_NAME}=`)) {
      const pair = header.split(';')[0] ?? '';
      const eq = pair.indexOf('=');
      return eq >= 0 ? pair.slice(eq + 1) : '';
    }
  }
  return null;
}

async function startRealtimeTestServer(ctx: TestDatabaseContext): Promise<{
  handle: RunningServerHandle;
  baseUrl: string;
  getRawLogs: () => string;
}> {
  const logSink = createMemoryLogSink();
  const logger = createAppLogger({ level: 'info', stream: logSink.stream });

  const handle = await startServer({
    envSource: {
      NODE_ENV: 'test',
      HOST: '127.0.0.1',
      PORT: '5000',
      CORS_ORIGIN: TRUSTED_ORIGIN,
      DATABASE_URL: ctx.devUrl,
      TEST_DATABASE_URL: ctx.testUrl,
      JWT_ACCESS_SECRET: TEST_ACCESS_SECRET,
      JWT_REFRESH_SECRET: TEST_REFRESH_SECRET,
      JWT_ACCESS_EXPIRES_IN: '15m',
      JWT_REFRESH_EXPIRES_DAYS: '7',
    },
    listenPort: 0,
    logger,
    resolvePrisma: () => ctx.prisma,
    checkDbHealth: () => checkDatabaseHealth(ctx.testPool),
    closeDatabase: () => Promise.resolve(),
    rateLimitOverrides: {
      auth: { windowMs: 60_000, limit: 200 },
      api: { windowMs: 60_000, limit: 500 },
    },
    socketOptions: {
      revalidationIntervalMs: 60_000,
      rateLimits: {
        handshakeWindowMs: 60_000,
        handshakeMaxAttempts: 100,
        eventWindowMs: 5_000,
        eventMaxCount: 40,
      },
    },
    cleanupIntervalMs: 60_000,
    registerSignalHandlers: false,
  });

  return {
    handle,
    baseUrl: `http://127.0.0.1:${handle.port}`,
    getRawLogs: logSink.getRawOutput,
  };
}

async function registerUser(
  baseUrl: string,
  name: string,
  email: string,
  password = 'SocketUserPass!2026',
): Promise<{ session: AuthSessionPayload; refreshToken: string }> {
  const res = await fetch(`${baseUrl}/api/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name, email, password }),
  });
  assert.equal(res.status, 201);
  const refreshToken = extractCookieValue(res.headers);
  assert.ok(refreshToken);
  const body = (await res.json()) as ApiSuccessResponse<AuthSessionPayload>;
  return { session: body.data, refreshToken };
}

function connectSocket(
  baseUrl: string,
  options: {
    auth?: Record<string, unknown>;
    origin?: string | null;
    query?: Record<string, string>;
    transports?: Array<'websocket' | 'polling'>;
  } = {},
): TypedClient {
  const extraHeaders: Record<string, string> = {};
  if (options.origin !== null) {
    extraHeaders.origin = options.origin ?? TRUSTED_ORIGIN;
  }

  return createSocketClient(baseUrl, {
    transports: options.transports ?? ['websocket'],
    forceNew: true,
    reconnection: false,
    timeout: 4_000,
    ...(options.auth !== undefined ? { auth: options.auth } : {}),
    ...(options.query ? { query: options.query } : {}),
    ...(Object.keys(extraHeaders).length > 0 ? { extraHeaders } : {}),
  });
}

async function connectAndExpectReady(
  baseUrl: string,
  token: string,
  transports: Array<'websocket' | 'polling'> = ['websocket'],
): Promise<{ client: TypedClient; ready: RealtimeReadyPayload }> {
  const client = connectSocket(baseUrl, { auth: { token }, transports });
  const ready = await new Promise<RealtimeReadyPayload>((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new Error('Timed out waiting for ready')),
      4000,
    );
    client.once(SERVER_TO_CLIENT_EVENTS.READY, (payload) => {
      clearTimeout(timer);
      resolve(payload);
    });
    client.once('connect_error', (err) => {
      clearTimeout(timer);
      reject(err);
    });
  });
  return { client, ready };
}

async function expectConnectRejected(
  baseUrl: string,
  options: Parameters<typeof connectSocket>[1],
): Promise<Error & { data?: { code?: string; message?: string } }> {
  const client = connectSocket(baseUrl, options);
  try {
    return await new Promise<Error & { data?: { code?: string; message?: string } }>(
      (resolve, reject) => {
        const timer = setTimeout(
          () => reject(new Error('Expected connect rejection timed out')),
          4000,
        );
        client.once('connect_error', (err) => {
          clearTimeout(timer);
          resolve(err);
        });
        client.once(SERVER_TO_CLIENT_EVENTS.READY, () => {
          clearTimeout(timer);
          reject(new Error('Connection unexpectedly succeeded.'));
        });
      },
    );
  } finally {
    client.close();
  }
}

void describe('Phase 4 PostgreSQL & Socket.IO Integration — Handshake Auth, Private Rooms, Post-Commit Notifications & Shutdown', () => {
  let ctx: TestDatabaseContext;
  let initialDevSnapshot: DevDatabaseSnapshot;

  before(async () => {
    ctx = await setupVerifiedTestDbContext();
    initialDevSnapshot = await readDevDatabaseSnapshot(ctx.devUrl);
  });

  beforeEach(async () => {
    await resetVerifiedTestDatabaseTables(ctx.testPool);
  });

  after(async () => {
    try {
      await resetVerifiedTestDatabaseTables(ctx.testPool);
      const afterDevSnapshot = await readDevDatabaseSnapshot(ctx.devUrl);
      assert.deepEqual(afterDevSnapshot, initialDevSnapshot);
    } finally {
      await teardownTestDbContext(ctx);
    }
  });

  void it('authenticates real WebSocket & polling handshakes from PostgreSQL, enforces live DB roles, and rejects invalid/query/disabled/deleted/untrusted handshakes', async () => {
    const serverCtx = await startRealtimeTestServer(ctx);
    const { handle, baseUrl, getRawLogs } = serverCtx;
    const userRepo = createUserRepository(() => ctx.prisma);

    try {
      const rootBoot = await bootstrapSuperAdmin({
        pool: ctx.testPool,
        allowTestDatabase: true,
        envSource: {
          SUPER_ADMIN_NAME: 'Root Socket Admin',
          SUPER_ADMIN_EMAIL: 'root.rt@devtrace.local',
          SUPER_ADMIN_PASSWORD: 'RootSocketPass!2026',
        },
      });
      const rootLoginRes = await fetch(`${baseUrl}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: rootBoot.user.email,
          password: 'RootSocketPass!2026',
        }),
      });
      const rootSession = (
        (await rootLoginRes.json()) as ApiSuccessResponse<AuthSessionPayload>
      ).data;

      const alice = await registerUser(baseUrl, 'Alice Live', 'alice.rt@dev.local');
      const bob = await registerUser(baseUrl, 'Bob Removed', 'bob.rt@dev.local');

      // 1. Valid WebSocket & HTTP long-polling handshakes succeed
      const wsConn = await connectAndExpectReady(baseUrl, alice.session.accessToken, [
        'websocket',
      ]);
      assert.equal(wsConn.ready.room, `user:${alice.session.user.id}`);
      assert.equal(wsConn.ready.user.role, 'member');
      for (const field of SENSITIVE_INTERNAL_USER_FIELDS) {
        assert.equal(field in wsConn.ready.user, false);
      }
      wsConn.client.close();

      const pollingConn = await connectAndExpectReady(
        baseUrl,
        alice.session.accessToken,
        ['polling'],
      );
      assert.equal(pollingConn.ready.room, `user:${alice.session.user.id}`);
      pollingConn.client.close();

      // 2. Promoting Alice in PostgreSQL immediately reflects live role `'admin'` on next handshake despite old JWT claim `'member'`!
      await fetch(`${baseUrl}/api/admin/users/${alice.session.user.id}/role`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${rootSession.accessToken}`,
        },
        body: JSON.stringify({ role: 'admin' }),
      });
      const promotedConn = await connectAndExpectReady(
        baseUrl,
        alice.session.accessToken,
      );
      assert.equal(promotedConn.ready.user.role, 'admin');
      promotedConn.client.close();

      // 3. Reject missing token, query-param token, wrong-signature JWT, expired JWT, refresh token, missing Origin, untrusted Origin
      const missingErr = await expectConnectRejected(baseUrl, { auth: {} });
      assert.equal(missingErr.data?.code, 'UNAUTHORIZED');

      const queryErr = await expectConnectRejected(baseUrl, {
        auth: { token: alice.session.accessToken },
        query: { token: alice.session.accessToken },
      });
      assert.equal(queryErr.data?.code, 'TOKEN_INVALID');

      const wrongSigToken = jwt.sign(
        { role: 'member', type: 'access' },
        'different-untrusted-jwt-secret-min-32bytes!',
        {
          algorithm: 'HS256',
          subject: String(alice.session.user.id),
          jwtid: 'j1',
          expiresIn: 60,
        },
      );
      assert.equal(
        (await expectConnectRejected(baseUrl, { auth: { token: wrongSigToken } })).data
          ?.code,
        'TOKEN_INVALID',
      );

      const expiredToken = jwt.sign(
        { role: 'member', type: 'access' },
        TEST_ACCESS_SECRET,
        {
          algorithm: 'HS256',
          subject: String(alice.session.user.id),
          jwtid: 'j2',
          expiresIn: -5,
        },
      );
      assert.equal(
        (await expectConnectRejected(baseUrl, { auth: { token: expiredToken } })).data
          ?.code,
        'TOKEN_EXPIRED',
      );

      assert.equal(
        (await expectConnectRejected(baseUrl, { auth: { token: alice.refreshToken } }))
          .data?.code,
        'TOKEN_INVALID',
      );

      await expectConnectRejected(baseUrl, {
        auth: { token: alice.session.accessToken },
        origin: null,
      });
      await expectConnectRejected(baseUrl, {
        auth: { token: alice.session.accessToken },
        origin: 'https://evil.example',
      });

      // 4. Disabled user & deleted user rejected cleanly
      await userRepo.updateAdminUserFields(bob.session.user.id, { isActive: false });
      assert.equal(
        (
          await expectConnectRejected(baseUrl, {
            auth: { token: bob.session.accessToken },
          })
        ).data?.code,
        'ACCOUNT_DISABLED',
      );

      await ctx.testPool.query('DELETE FROM users WHERE id = $1;', [bob.session.user.id]);
      assert.equal(
        (
          await expectConnectRejected(baseUrl, {
            auth: { token: bob.session.accessToken },
          })
        ).data?.code,
        'TOKEN_INVALID',
      );

      // Zero tokens/secrets leaked into logs
      const rawLogs = getRawLogs();
      assert.equal(rawLogs.includes(alice.session.accessToken), false);
      assert.equal(rawLogs.includes(alice.refreshToken), false);
      assert.equal(rawLogs.includes(rootSession.accessToken), false);
    } finally {
      await handle.shutdown('TEST_END');
    }
  });

  void it('delivers post-commit private user notifications, prevents cross-user/admin leakage, emits zero events on rollback, supports offline HTTP fallback, and disconnects deactivated users', async () => {
    const serverCtx = await startRealtimeTestServer(ctx);
    const { handle, baseUrl } = serverCtx;

    try {
      const rootBoot = await bootstrapSuperAdmin({
        pool: ctx.testPool,
        allowTestDatabase: true,
        envSource: {
          SUPER_ADMIN_NAME: 'Root Observer',
          SUPER_ADMIN_EMAIL: 'root.notif@devtrace.local',
          SUPER_ADMIN_PASSWORD: 'RootNotifPass!2026',
        },
      });
      const rootLogin = await fetch(`${baseUrl}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: rootBoot.user.email,
          password: 'RootNotifPass!2026',
        }),
      });
      const rootSession = (
        (await rootLogin.json()) as ApiSuccessResponse<AuthSessionPayload>
      ).data;

      const owner = await registerUser(baseUrl, 'Owner User', 'owner.rt@dev.local');
      const assignee = await registerUser(
        baseUrl,
        'Assignee User',
        'assignee.rt@dev.local',
      );
      const bystander = await registerUser(
        baseUrl,
        'Bystander User',
        'bystander.rt@dev.local',
      );

      const ownerConn = await connectAndExpectReady(baseUrl, owner.session.accessToken);
      const assigneeConn = await connectAndExpectReady(
        baseUrl,
        assignee.session.accessToken,
      );
      const bystanderConn = await connectAndExpectReady(
        baseUrl,
        bystander.session.accessToken,
      );
      const rootConn = await connectAndExpectReady(baseUrl, rootSession.accessToken);

      const ownerNotifs: Notification[] = [];
      const assigneeNotifs: Notification[] = [];
      const assigneeUpdates: Notification[] = [];
      const assigneeReadAll: RealtimeNotificationsReadAllPayload[] = [];
      const bystanderNotifs: Notification[] = [];
      const rootNotifs: Notification[] = [];

      ownerConn.client.on(SERVER_TO_CLIENT_EVENTS.NOTIFICATION_CREATED, (p) =>
        ownerNotifs.push(p.notification),
      );
      assigneeConn.client.on(SERVER_TO_CLIENT_EVENTS.NOTIFICATION_CREATED, (p) =>
        assigneeNotifs.push(p.notification),
      );
      assigneeConn.client.on(SERVER_TO_CLIENT_EVENTS.NOTIFICATION_UPDATED, (p) =>
        assigneeUpdates.push(p.notification),
      );
      assigneeConn.client.on(SERVER_TO_CLIENT_EVENTS.NOTIFICATIONS_READ_ALL, (p) =>
        assigneeReadAll.push(p),
      );
      bystanderConn.client.on(SERVER_TO_CLIENT_EVENTS.NOTIFICATION_CREATED, (p) =>
        bystanderNotifs.push(p.notification),
      );
      rootConn.client.on(SERVER_TO_CLIENT_EVENTS.NOTIFICATION_CREATED, (p) =>
        rootNotifs.push(p.notification),
      );

      // Bidirectional realtime:ping works and unauthorized room-subscription events fail
      const pingAck = await new Promise<RealtimePingAckPayload>((resolve) => {
        assigneeConn.client.emit(
          CLIENT_TO_SERVER_EVENTS.PING,
          { clientTime: '2026-12-23T12:00:00Z' },
          resolve,
        );
      });
      assert.equal(pingAck.ok, true);
      assert.equal(pingAck.userId, assignee.session.user.id);

      const rootErrors: RealtimeErrorPayload[] = [];
      rootConn.client.on(SERVER_TO_CLIENT_EVENTS.ERROR, (err) => rootErrors.push(err));
      (rootConn.client as unknown as { emit: (e: string, arg: unknown) => void }).emit(
        'subscribe',
        `user:${assignee.session.user.id}`,
      );
      await new Promise<void>((resolve) => {
        setTimeout(resolve, 40);
      });
      assert.ok(rootErrors.some((e) => e.code === 'FORBIDDEN'));

      // 1. Owner creates project & invites assignee -> only assignee receives private notification!
      const projectRes = await fetch(`${baseUrl}/api/projects`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${owner.session.accessToken}`,
        },
        body: JSON.stringify({ name: 'Realtime Alpha' }),
      });
      assert.equal(projectRes.status, 201);
      const project = ((await projectRes.json()) as ApiSuccessResponse<Project>).data;

      const nextNotifPromise = new Promise<RealtimeNotificationEventPayload>(
        (resolve) => {
          assigneeConn.client.once(SERVER_TO_CLIENT_EVENTS.NOTIFICATION_CREATED, resolve);
        },
      );
      const addMemberRes = await fetch(`${baseUrl}/api/projects/${project.id}/members`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${owner.session.accessToken}`,
        },
        body: JSON.stringify({ userId: assignee.session.user.id, role: 'editor' }),
      });
      assert.equal(addMemberRes.status, 201);
      const inviteEvent = await nextNotifPromise;
      assert.equal(inviteEvent.notification.recipientId, assignee.session.user.id);
      assert.equal(inviteEvent.notification.type, 'project_member_added');

      // 2. Owner creates task assigned to assignee -> assignee receives `task_assigned` live
      const taskNotifPromise = new Promise<RealtimeNotificationEventPayload>(
        (resolve) => {
          assigneeConn.client.once(SERVER_TO_CLIENT_EVENTS.NOTIFICATION_CREATED, resolve);
        },
      );
      const taskRes = await fetch(`${baseUrl}/api/tasks`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${owner.session.accessToken}`,
        },
        body: JSON.stringify({
          projectId: project.id,
          title: 'Verify Socket Delivery',
          assigneeId: assignee.session.user.id,
        }),
      });
      assert.equal(taskRes.status, 201);
      const createdTask = ((await taskRes.json()) as ApiSuccessResponse<Task>).data;
      const taskEvent = await taskNotifPromise;
      assert.equal(taskEvent.notification.type, 'task_assigned');
      assert.equal(taskEvent.notification.taskId, createdTask.id);

      // Zero leakage to owner (actor), bystander, or super_admin!
      await new Promise<void>((resolve) => {
        setTimeout(resolve, 60);
      });
      assert.equal(ownerNotifs.length, 0);
      assert.equal(bystanderNotifs.length, 0);
      assert.equal(rootNotifs.length, 0);

      // 3. Rolled-back transaction emits ZERO notification events even after createNotification ran inside tx!
      const rollbackPublished: Notification[] = [];
      const taskRepo = createTaskRepository(() => ctx.prisma);
      const projectRepo = createProjectRepository(() => ctx.prisma);
      const memberRepo = createProjectMemberRepository(() => ctx.prisma);
      const userRepo = createUserRepository(() => ctx.prisma);
      const notifRepo = createNotificationRepository(() => ctx.prisma);

      const failingTaskService = createTaskService({
        taskRepository: taskRepo,
        projectRepository: projectRepo,
        projectMemberRepository: memberRepo,
        userRepository: userRepo,
        notificationRepository: {
          ...notifRepo,
          createNotification: async (input, tx) => {
            await notifRepo.createNotification(input, tx);
            throw new Error('Simulated transaction rollback after notification insert');
          },
        },
        resolvePrisma: () => ctx.prisma,
        realtimePublisher: {
          publishNotificationCreated: (n) => rollbackPublished.push(n),
          publishNotificationUpdated: () => undefined,
          publishNotificationsReadAll: () => undefined,
          disconnectUserSockets: () => Promise.resolve(0),
        },
      });

      const countBeforeRollback = assigneeNotifs.length;
      await assert.rejects(
        () =>
          failingTaskService.createTask(owner.session.user, {
            projectId: project.id,
            title: 'Should roll back',
            description: '',
            status: 'todo',
            priority: 'medium',
            assigneeId: assignee.session.user.id,
            dueDate: null,
          }),
        /Simulated transaction rollback/,
      );
      assert.equal(rollbackPublished.length, 0);
      assert.equal(assigneeNotifs.length, countBeforeRollback);

      // 4. Mark notification read / read-all emits sync strictly to recipient; cross-user /read fails 403
      const markReadRes = await fetch(
        `${baseUrl}/api/notifications/${taskEvent.notification.id}/read`,
        {
          method: 'PATCH',
          headers: { Authorization: `Bearer ${assignee.session.accessToken}` },
        },
      );
      assert.equal(markReadRes.status, 200);
      await new Promise<void>((resolve) => {
        setTimeout(resolve, 40);
      });
      assert.equal(assigneeUpdates.length, 1);
      assert.equal(assigneeUpdates[0]?.id, taskEvent.notification.id);
      assert.ok(assigneeUpdates[0]?.readAt !== null);

      const crossReadRes = await fetch(
        `${baseUrl}/api/notifications/${inviteEvent.notification.id}/read`,
        {
          method: 'PATCH',
          headers: { Authorization: `Bearer ${rootSession.accessToken}` },
        },
      );
      assert.equal(crossReadRes.status, 403);

      const markAllRes = await fetch(`${baseUrl}/api/notifications/read-all`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${assignee.session.accessToken}` },
      });
      assert.equal(markAllRes.status, 200);
      await new Promise<void>((resolve) => {
        setTimeout(resolve, 40);
      });
      assert.equal(assigneeReadAll.length, 1);
      assert.equal(assigneeReadAll[0]?.recipientId, assignee.session.user.id);
      assert.equal(assigneeReadAll[0]?.updatedCount, 1);

      // 5. Offline user can still retrieve persisted notifications via HTTP API later
      bystanderConn.client.close();
      await fetch(`${baseUrl}/api/projects/${project.id}/members`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${owner.session.accessToken}`,
        },
        body: JSON.stringify({ userId: bystander.session.user.id, role: 'viewer' }),
      });
      const offlineListRes = await fetch(`${baseUrl}/api/notifications`, {
        headers: { Authorization: `Bearer ${bystander.session.accessToken}` },
      });
      assert.equal(offlineListRes.status, 200);
      const offlineNotifs = (
        (await offlineListRes.json()) as ApiSuccessResponse<Notification[]>
      ).data;
      assert.equal(offlineNotifs.length, 1);
      assert.equal(offlineNotifs[0]?.recipientId, bystander.session.user.id);

      // 6. Account deactivation immediately disconnects active Socket.IO client cleanly!
      const assigneeErrors: RealtimeErrorPayload[] = [];
      assigneeConn.client.on(SERVER_TO_CLIENT_EVENTS.ERROR, (err) =>
        assigneeErrors.push(err),
      );
      const deactivateRes = await fetch(
        `${baseUrl}/api/admin/users/${assignee.session.user.id}/status`,
        {
          method: 'PATCH',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${rootSession.accessToken}`,
          },
          body: JSON.stringify({ isActive: false }),
        },
      );
      assert.equal(deactivateRes.status, 200);

      await new Promise<void>((resolve) => {
        if (!assigneeConn.client.connected) {
          resolve();
          return;
        }
        assigneeConn.client.once('disconnect', () => resolve());
      });
      assert.equal(assigneeConn.client.connected, false);
      assert.ok(assigneeErrors.some((e) => e.code === 'ACCOUNT_DISABLED'));
      assert.equal(
        handle.socketServer.getConnectedSocketCountForUser(assignee.session.user.id),
        0,
      );

      // 7. Graceful shutdown cleanly disconnects remaining active clients (owner + root)
      assert.ok(handle.socketServer.getTotalConnectedSockets() >= 2);
      await handle.shutdown('SIGTERM');
      assert.equal(handle.socketServer.getTotalConnectedSockets(), 0);
      assert.equal(handle.server.listening, false);

      ownerConn.client.close();
      assigneeConn.client.close();
      rootConn.client.close();
    } finally {
      await handle.shutdown('CLEANUP');
    }
  });
});
