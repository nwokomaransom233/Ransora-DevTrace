import assert from 'node:assert/strict';
import { Writable } from 'node:stream';
import { after, before, beforeEach, describe, it } from 'node:test';

import {
  type ApiErrorResponse,
  type ApiSuccessResponse,
  type AuthSessionPayload,
  type CollectionMeta,
  type DeleteConfirmationPayload,
  type LivenessStatusPayload,
  type MarkAllNotificationsReadPayload,
  type Notification,
  type NotificationListMeta,
  type NotificationUnreadSummary,
  type PaginationMeta,
  type Project,
  type ProjectMember,
  type ProjectMembershipSummary,
  type ReadinessStatusPayload,
  type RemoveProjectMemberConfirmationPayload,
  SENSITIVE_INTERNAL_USER_FIELDS,
  type Task,
  type TaskSummary,
  type UserPublic,
  type UserSummary,
} from '@ransora/shared';

import { bootstrapSuperAdmin } from '../../server/db/bootstrapSuperAdmin.ts';
import { checkDatabaseHealth } from '../../server/src/config/db.ts';
import { createAppLogger } from '../../server/src/logging/logger.ts';
import { REFRESH_COOKIE_NAME } from '../../server/src/security/refreshToken.ts';
import { startServer } from '../../server/src/server.ts';
import {
  type DevDatabaseSnapshot,
  readDevDatabaseSnapshot,
  resetVerifiedTestDatabaseTables,
  setupVerifiedTestDbContext,
  teardownTestDbContext,
  type TestDatabaseContext,
} from './helpers/testDbHarness.ts';

const TEST_ACCESS_SECRET = 'p36-e2e-access-secret-key-min-32bytes!';
const TEST_REFRESH_SECRET = 'p36-e2e-refresh-secret-key-min-32byte!';
const TRUSTED_ORIGIN = 'http://localhost:5173';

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

function extractRefreshCookieValue(headers: Headers): string | null {
  for (const header of headers.getSetCookie()) {
    if (header.startsWith(`${REFRESH_COOKIE_NAME}=`)) {
      const pair = header.split(';')[0] ?? '';
      const eqIndex = pair.indexOf('=');
      return eqIndex >= 0 ? pair.slice(eqIndex + 1) : '';
    }
  }
  return null;
}

function assertNoSensitiveUserFields(record: object): void {
  for (const field of SENSITIVE_INTERNAL_USER_FIELDS) {
    assert.equal(field in record, false, `Sensitive field "${field}" leaked in JSON`);
  }
}

async function withFullApiServer<T>(
  ctx: TestDatabaseContext,
  work: (args: { baseUrl: string; getRawLogs: () => string }) => Promise<T>,
): Promise<T> {
  const logSink = createMemoryLogSink();
  const logger = createAppLogger({ level: 'info', stream: logSink.stream });

  const handle = await startServer({
    envSource: {
      NODE_ENV: 'test',
      HOST: '127.0.0.1',
      PORT: '5000',
      CORS_ORIGIN: TRUSTED_ORIGIN,
      SERVE_CLIENT: 'false',
      TRUST_PROXY: 'false',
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
    cleanupIntervalMs: 60_000,
    registerSignalHandlers: false,
  });

  try {
    return await work({
      baseUrl: `http://127.0.0.1:${handle.port}`,
      getRawLogs: logSink.getRawOutput,
    });
  } finally {
    await handle.shutdown('TEST_TEARDOWN');
    assert.equal(handle.server.listening, false);
  }
}

async function registerHttpUser(
  baseUrl: string,
  name: string,
  email: string,
  password = 'StrongUserPass!2026',
): Promise<{
  session: AuthSessionPayload;
  refreshToken: string;
}> {
  const res = await fetch(`${baseUrl}/api/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name, email, password }),
  });
  assert.equal(res.status, 201);
  const cookieToken = extractRefreshCookieValue(res.headers);
  assert.ok(cookieToken);
  const body = (await res.json()) as ApiSuccessResponse<AuthSessionPayload>;
  assertNoSensitiveUserFields(body.data.user);
  return {
    session: body.data,
    refreshToken: cookieToken,
  };
}

void describe('Phase P3.6 PostgreSQL HTTP Integration — Full API App, Domain Routes, Auth, RBAC & Lifecycle', () => {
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

  void it('boots startServer against real PostgreSQL, exposes liveness/readiness probes, handles user search/profile updates, and shuts down gracefully', async () => {
    let closedServerHandle: Awaited<ReturnType<typeof startServer>> | null = null;

    await withFullApiServer(ctx, async ({ baseUrl, getRawLogs }) => {
      // Liveness and readiness probes succeed against live ransora_devtrace_l3_test
      const liveRes = await fetch(`${baseUrl}/api/health/live`);
      assert.equal(liveRes.status, 200);
      const liveBody =
        (await liveRes.json()) as ApiSuccessResponse<LivenessStatusPayload>;
      assert.equal(liveBody.data.status, 'ok');
      assert.equal(liveBody.data.check, 'liveness');

      const readyRes = await fetch(`${baseUrl}/api/health/ready`);
      assert.equal(readyRes.status, 200);
      const readyText = await readyRes.text();
      assert.equal(readyText.includes('ransora_devtrace_l3'), false);
      const readyBody = JSON.parse(
        readyText,
      ) as ApiSuccessResponse<ReadinessStatusPayload>;
      assert.equal(readyBody.data.status, 'ok');
      assert.equal(readyBody.data.database, 'connected');

      const healthAlias = await fetch(`${baseUrl}/api/health`);
      assert.equal(healthAlias.status, 200);

      // Register two users, exercise collaborator search & profile name update
      const alice = await registerHttpUser(baseUrl, 'Alice Rivera', 'alice@dev.local');
      const bob = await registerHttpUser(baseUrl, 'Bob Sterling', 'bob@dev.local');

      const searchRes = await fetch(`${baseUrl}/api/users/search?q=bob&limit=10`, {
        headers: { Authorization: `Bearer ${alice.session.accessToken}` },
      });
      assert.equal(searchRes.status, 200);
      const searchBody = (await searchRes.json()) as ApiSuccessResponse<
        UserSummary[],
        CollectionMeta
      >;
      assert.equal(searchBody.data.length, 1);
      assert.ok(searchBody.data[0]);
      assert.equal(searchBody.data[0].id, bob.session.user.id);
      assertNoSensitiveUserFields(searchBody.data[0]);

      // Missing/invalid token rejected
      assert.equal((await fetch(`${baseUrl}/api/users/search`)).status, 401);

      const patchNameRes = await fetch(`${baseUrl}/api/users/me`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${alice.session.accessToken}`,
        },
        body: JSON.stringify({ name: 'Alice Sterling' }),
      });
      assert.equal(patchNameRes.status, 200);
      const updatedMe = (await patchNameRes.json()) as ApiSuccessResponse<UserPublic>;
      assert.equal(updatedMe.data.name, 'Alice Sterling');

      // Bad credentials -> 401 INVALID_CREDENTIALS; CSRF check on /refresh -> 403; valid rotation + replay -> 401
      const badLoginRes = await fetch(`${baseUrl}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: 'alice@dev.local',
          password: 'WrongPassword!999',
        }),
      });
      assert.equal(badLoginRes.status, 401);

      const csrfMissingRefresh = await fetch(`${baseUrl}/api/auth/refresh`, {
        method: 'POST',
        headers: { Cookie: `${REFRESH_COOKIE_NAME}=${alice.refreshToken}` },
      });
      assert.equal(csrfMissingRefresh.status, 403);

      const rotatedRes = await fetch(`${baseUrl}/api/auth/refresh`, {
        method: 'POST',
        headers: {
          Origin: TRUSTED_ORIGIN,
          Cookie: `${REFRESH_COOKIE_NAME}=${alice.refreshToken}`,
        },
      });
      assert.equal(rotatedRes.status, 200);
      const rotatedCookie = extractRefreshCookieValue(rotatedRes.headers);
      assert.ok(rotatedCookie && rotatedCookie !== alice.refreshToken);

      const replayRes = await fetch(`${baseUrl}/api/auth/refresh`, {
        method: 'POST',
        headers: {
          Origin: TRUSTED_ORIGIN,
          Cookie: `${REFRESH_COOKIE_NAME}=${alice.refreshToken}`,
        },
      });
      assert.equal(replayRes.status, 401);

      // Logout revokes cookie; change-password + logout-all revoke active sessions
      const secondLoginRes = await fetch(`${baseUrl}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: 'bob@dev.local',
          password: 'StrongUserPass!2026',
        }),
      });
      assert.equal(secondLoginRes.status, 200);
      const secondCookie = extractRefreshCookieValue(secondLoginRes.headers);
      assert.ok(secondCookie);

      const logoutRes = await fetch(`${baseUrl}/api/auth/logout`, {
        method: 'POST',
        headers: {
          Origin: TRUSTED_ORIGIN,
          Cookie: `${REFRESH_COOKIE_NAME}=${secondCookie}`,
        },
      });
      assert.equal(logoutRes.status, 200);

      const changePwRes = await fetch(`${baseUrl}/api/auth/change-password`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${bob.session.accessToken}`,
        },
        body: JSON.stringify({
          currentPassword: 'StrongUserPass!2026',
          newPassword: 'UpdatedBobPass!2026',
        }),
      });
      assert.equal(changePwRes.status, 200);

      const logoutAllRes = await fetch(`${baseUrl}/api/auth/logout-all`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${alice.session.accessToken}` },
      });
      assert.equal(logoutAllRes.status, 200);

      assert.equal(getRawLogs().includes('StrongUserPass!2026'), false);
      assert.equal(getRawLogs().includes('UpdatedBobPass!2026'), false);
    });

    // Explicitly test dedicated startServer instance closes socket after shutdown('SIGTERM')
    const isolatedHandle = await startServer({
      envSource: {
        NODE_ENV: 'test',
        HOST: '127.0.0.1',
        PORT: '5000',
        CORS_ORIGIN: TRUSTED_ORIGIN,
        DATABASE_URL: ctx.devUrl,
        TEST_DATABASE_URL: ctx.testUrl,
        JWT_ACCESS_SECRET: TEST_ACCESS_SECRET,
        JWT_REFRESH_SECRET: TEST_REFRESH_SECRET,
      },
      listenPort: 0,
      logger: createAppLogger({ level: 'silent' }),
      resolvePrisma: () => ctx.prisma,
      checkDbHealth: () => checkDatabaseHealth(ctx.testPool),
      closeDatabase: () => Promise.resolve(),
      registerSignalHandlers: false,
    });
    closedServerHandle = isolatedHandle;
    assert.equal(closedServerHandle.server.listening, true);
    await closedServerHandle.shutdown('SIGTERM');
    assert.equal(closedServerHandle.server.listening, false);
  });

  void it('executes Project CRUD, search, membership governance, atomic ownership transfer, and DELETE task restrictions over HTTP', async () => {
    const rootRes = await bootstrapSuperAdmin({
      pool: ctx.testPool,
      allowTestDatabase: true,
      envSource: {
        SUPER_ADMIN_NAME: 'Root Operator',
        SUPER_ADMIN_EMAIL: 'root.http@devtrace.local',
        SUPER_ADMIN_PASSWORD: 'RootHttpPassword!2026',
      },
    });

    await withFullApiServer(ctx, async ({ baseUrl }) => {
      const rootLoginRes = await fetch(`${baseUrl}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: rootRes.user.email,
          password: 'RootHttpPassword!2026',
        }),
      });
      const rootToken = (
        (await rootLoginRes.json()) as ApiSuccessResponse<AuthSessionPayload>
      ).data.accessToken;

      const alice = await registerHttpUser(baseUrl, 'Alice Owner', 'alice.p@dev.local');
      const bob = await registerHttpUser(baseUrl, 'Bob Editor', 'bob.p@dev.local');
      const carol = await registerHttpUser(baseUrl, 'Carol Viewer', 'carol.p@dev.local');

      // Owner creates project -> 201
      const createRes = await fetch(`${baseUrl}/api/projects`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${alice.session.accessToken}`,
        },
        body: JSON.stringify({
          name: 'DevTrace Core API',
          description: 'Primary L3 workspace',
          status: 'active',
        }),
      });
      assert.equal(createRes.status, 201);
      const createdProject = ((await createRes.json()) as ApiSuccessResponse<Project>)
        .data;
      assert.equal(createdProject.ownerId, alice.session.user.id);
      assert.equal(createdProject.currentUserRole, 'owner');

      // Non-member AND super_admin both receive 403 FORBIDDEN on foreign project!
      const bobDenied = await fetch(`${baseUrl}/api/projects/${createdProject.id}`, {
        headers: { Authorization: `Bearer ${bob.session.accessToken}` },
      });
      assert.equal(bobDenied.status, 403);

      const rootDenied = await fetch(`${baseUrl}/api/projects/${createdProject.id}`, {
        headers: { Authorization: `Bearer ${rootToken}` },
      });
      assert.equal(rootDenied.status, 403);
      assert.equal(
        ((await rootDenied.json()) as ApiErrorResponse).error.code,
        'FORBIDDEN',
      );

      // Missing project -> 404 PROJECT_NOT_FOUND; invalid id -> 400 VALIDATION_ERROR
      assert.equal(
        (
          await fetch(`${baseUrl}/api/projects/999999`, {
            headers: { Authorization: `Bearer ${alice.session.accessToken}` },
          })
        ).status,
        404,
      );
      assert.equal(
        (
          await fetch(`${baseUrl}/api/projects/not-an-id`, {
            headers: { Authorization: `Bearer ${alice.session.accessToken}` },
          })
        ).status,
        400,
      );

      // Owner invites Bob (editor) and Carol (viewer) -> 201
      const addBob = await fetch(`${baseUrl}/api/projects/${createdProject.id}/members`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${alice.session.accessToken}`,
        },
        body: JSON.stringify({ userId: bob.session.user.id, role: 'editor' }),
      });
      assert.equal(addBob.status, 201);

      const addCarol = await fetch(
        `${baseUrl}/api/projects/${createdProject.id}/members`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${alice.session.accessToken}`,
          },
          body: JSON.stringify({ userId: carol.session.user.id, role: 'viewer' }),
        },
      );
      assert.equal(addCarol.status, 201);

      // Project list & search for collaborator Bob
      const listRes = await fetch(`${baseUrl}/api/projects?status=active`, {
        headers: { Authorization: `Bearer ${bob.session.accessToken}` },
      });
      assert.equal(listRes.status, 200);
      const listBody = (await listRes.json()) as ApiSuccessResponse<
        Project[],
        CollectionMeta
      >;
      assert.equal(listBody.data.length, 1);
      assert.equal(listBody.data[0]?.currentUserRole, 'editor');

      const searchProjectsRes = await fetch(
        `${baseUrl}/api/projects/search?q=Core%20API&status=active`,
        { headers: { Authorization: `Bearer ${bob.session.accessToken}` } },
      );
      assert.equal(searchProjectsRes.status, 200);
      assert.equal(
        ((await searchProjectsRes.json()) as ApiSuccessResponse<Project[]>).data.length,
        1,
      );

      // Carol checks /members/me -> read-only capabilities; editor Bob cannot update project or members
      const carolMeRes = await fetch(
        `${baseUrl}/api/projects/${createdProject.id}/members/me`,
        { headers: { Authorization: `Bearer ${carol.session.accessToken}` } },
      );
      assert.equal(carolMeRes.status, 200);
      const carolMe = (
        (await carolMeRes.json()) as ApiSuccessResponse<ProjectMembershipSummary>
      ).data;
      assert.equal(carolMe.role, 'viewer');
      assert.equal(carolMe.permissions.canEditTasks, false);
      assert.equal(carolMe.permissions.canManageMembers, false);

      const bobPatchProject = await fetch(
        `${baseUrl}/api/projects/${createdProject.id}`,
        {
          method: 'PATCH',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${bob.session.accessToken}`,
          },
          body: JSON.stringify({ name: 'Hijacked' }),
        },
      );
      assert.equal(bobPatchProject.status, 403);

      // Owner updates & replaces project -> 200
      const alicePatch = await fetch(`${baseUrl}/api/projects/${createdProject.id}`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${alice.session.accessToken}`,
        },
        body: JSON.stringify({ description: 'Patched description' }),
      });
      assert.equal(alicePatch.status, 200);

      const alicePut = await fetch(`${baseUrl}/api/projects/${createdProject.id}`, {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${alice.session.accessToken}`,
        },
        body: JSON.stringify({
          name: 'DevTrace Core v2',
          description: 'Replaced project body',
          status: 'active',
        }),
      });
      assert.equal(alicePut.status, 200);

      // List members & upgrade Carol to editor
      const membersRes = await fetch(
        `${baseUrl}/api/projects/${createdProject.id}/members`,
        { headers: { Authorization: `Bearer ${bob.session.accessToken}` } },
      );
      assert.equal(membersRes.status, 200);
      assert.equal(
        ((await membersRes.json()) as ApiSuccessResponse<ProjectMember[]>).data.length,
        3,
      );

      const rolePatchRes = await fetch(
        `${baseUrl}/api/projects/${createdProject.id}/members/${carol.session.user.id}`,
        {
          method: 'PATCH',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${alice.session.accessToken}`,
          },
          body: JSON.stringify({ role: 'editor' }),
        },
      );
      assert.equal(rolePatchRes.status, 200);
      assert.equal(
        ((await rolePatchRes.json()) as ApiSuccessResponse<ProjectMember>).data.role,
        'editor',
      );

      // Create task assigned to Carol, then remove Carol -> task assignee auto-cleared to null
      const taskCreateRes = await fetch(`${baseUrl}/api/tasks`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${alice.session.accessToken}`,
        },
        body: JSON.stringify({
          projectId: createdProject.id,
          title: 'Carol assigned deliverable',
          assigneeId: carol.session.user.id,
        }),
      });
      assert.equal(taskCreateRes.status, 201);
      const createdTask = ((await taskCreateRes.json()) as ApiSuccessResponse<Task>).data;

      // Attempting DELETE /api/projects/:id while task exists -> 409 PROJECT_HAS_TASKS
      const deleteBlockedRes = await fetch(
        `${baseUrl}/api/projects/${createdProject.id}`,
        {
          method: 'DELETE',
          headers: { Authorization: `Bearer ${alice.session.accessToken}` },
        },
      );
      assert.equal(deleteBlockedRes.status, 409);
      assert.equal(
        ((await deleteBlockedRes.json()) as ApiErrorResponse).error.code,
        'PROJECT_HAS_TASKS',
      );

      // Removing Carol unassigns her task atomically
      const removeCarolRes = await fetch(
        `${baseUrl}/api/projects/${createdProject.id}/members/${carol.session.user.id}`,
        {
          method: 'DELETE',
          headers: { Authorization: `Bearer ${alice.session.accessToken}` },
        },
      );
      assert.equal(removeCarolRes.status, 200);
      assert.equal(
        (
          (await removeCarolRes.json()) as ApiSuccessResponse<RemoveProjectMemberConfirmationPayload>
        ).data.removed,
        true,
      );

      const taskAfterRemoveRes = await fetch(`${baseUrl}/api/tasks/${createdTask.id}`, {
        headers: { Authorization: `Bearer ${alice.session.accessToken}` },
      });
      assert.equal(
        ((await taskAfterRemoveRes.json()) as ApiSuccessResponse<Task>).data.assigneeId,
        null,
      );

      // Non-member Carol cannot receive ownership transfer -> 400 VALIDATION_ERROR; Bob cannot transfer -> 403
      const transferNonMember = await fetch(
        `${baseUrl}/api/projects/${createdProject.id}/transfer-ownership`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${alice.session.accessToken}`,
          },
          body: JSON.stringify({ newOwnerId: carol.session.user.id }),
        },
      );
      assert.equal(transferNonMember.status, 400);

      const transferUnauthorized = await fetch(
        `${baseUrl}/api/projects/${createdProject.id}/transfer-ownership`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${bob.session.accessToken}`,
          },
          body: JSON.stringify({ newOwnerId: bob.session.user.id }),
        },
      );
      assert.equal(transferUnauthorized.status, 403);

      // Alice transfers ownership to Bob -> 200, Alice demoted to editor, Bob can delete project once empty
      const transferOk = await fetch(
        `${baseUrl}/api/projects/${createdProject.id}/transfer-ownership`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${alice.session.accessToken}`,
          },
          body: JSON.stringify({ newOwnerId: bob.session.user.id }),
        },
      );
      assert.equal(transferOk.status, 200);
      const transferred = ((await transferOk.json()) as ApiSuccessResponse<Project>).data;
      assert.equal(transferred.ownerId, bob.session.user.id);

      // Alice now blocked from owner-only project patch (403)
      const alicePostTransferPatch = await fetch(
        `${baseUrl}/api/projects/${createdProject.id}`,
        {
          method: 'PATCH',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${alice.session.accessToken}`,
          },
          body: JSON.stringify({ status: 'archived' }),
        },
      );
      assert.equal(alicePostTransferPatch.status, 403);

      // Bob deletes task, then deletes empty project -> 200 DeleteConfirmationPayload
      const delTaskRes = await fetch(`${baseUrl}/api/tasks/${createdTask.id}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${bob.session.accessToken}` },
      });
      assert.equal(delTaskRes.status, 200);

      const delProjectRes = await fetch(`${baseUrl}/api/projects/${createdProject.id}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${bob.session.accessToken}` },
      });
      assert.equal(delProjectRes.status, 200);
      const delProjBody =
        (await delProjectRes.json()) as ApiSuccessResponse<DeleteConfirmationPayload>;
      assert.deepEqual(delProjBody.data, { id: createdProject.id, deleted: true });
    });
  });

  void it('enforces Task CRUD, status/assignee patches, cross-project move rules, FTS GIN search, and recipient-only Notifications', async () => {
    await withFullApiServer(ctx, async ({ baseUrl }) => {
      const owner = await registerHttpUser(baseUrl, 'Owner One', 'owner.t@dev.local');
      const editor = await registerHttpUser(baseUrl, 'Editor Two', 'editor.t@dev.local');
      const viewer = await registerHttpUser(
        baseUrl,
        'Viewer Three',
        'viewer.t@dev.local',
      );
      const outsider = await registerHttpUser(
        baseUrl,
        'Outsider Four',
        'out.t@dev.local',
      );

      const createProj = async (token: string, name: string): Promise<Project> => {
        const res = await fetch(`${baseUrl}/api/projects`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({ name }),
        });
        assert.equal(res.status, 201);
        return ((await res.json()) as ApiSuccessResponse<Project>).data;
      };

      const projectA = await createProj(owner.session.accessToken, 'Project Alpha');
      const projectB = await createProj(outsider.session.accessToken, 'Project Beta');
      const projectC = await createProj(owner.session.accessToken, 'Project Gamma');

      // Add editor & viewer to Project A; add editor only as VIEWER to Project C
      for (const [projId, userId, role] of [
        [projectA.id, editor.session.user.id, 'editor'],
        [projectA.id, viewer.session.user.id, 'viewer'],
        [projectC.id, editor.session.user.id, 'viewer'],
      ] as const) {
        const res = await fetch(`${baseUrl}/api/projects/${projId}/members`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${owner.session.accessToken}`,
          },
          body: JSON.stringify({ userId, role }),
        });
        assert.equal(res.status, 201);
      }

      // Viewer cannot create tasks -> 403
      const viewerCreate = await fetch(`${baseUrl}/api/tasks`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${viewer.session.accessToken}`,
        },
        body: JSON.stringify({
          projectId: projectA.id,
          title: 'Viewer blocked task',
        }),
      });
      assert.equal(viewerCreate.status, 403);

      // Assigning outsider (non-member of Project A) fails 400 VALIDATION_ERROR
      const badAssigneeCreate = await fetch(`${baseUrl}/api/tasks`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${owner.session.accessToken}`,
        },
        body: JSON.stringify({
          projectId: projectA.id,
          title: 'Invalid outsider assignee',
          assigneeId: outsider.session.user.id,
        }),
      });
      assert.equal(badAssigneeCreate.status, 400);

      // Editor creates task assigned to Viewer -> 201 & triggers task_assigned notification for Viewer
      const taskRes = await fetch(`${baseUrl}/api/tasks`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${editor.session.accessToken}`,
        },
        body: JSON.stringify({
          projectId: projectA.id,
          title: 'Authentication middleware hardening',
          description: 'Enforce strict database token revocation',
          priority: 'high',
          assigneeId: viewer.session.user.id,
          dueDate: '2026-12-29',
        }),
      });
      assert.equal(taskRes.status, 201);
      const task = ((await taskRes.json()) as ApiSuccessResponse<Task>).data;
      assert.equal(task.assigneeId, viewer.session.user.id);
      assert.equal(task.assigneeName, 'Viewer Three');

      // Status update via PATCH /api/tasks/:id/status -> 'done'
      const statusRes = await fetch(`${baseUrl}/api/tasks/${task.id}/status`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${editor.session.accessToken}`,
        },
        body: JSON.stringify({ status: 'done' }),
      });
      assert.equal(statusRes.status, 200);
      assert.equal(
        ((await statusRes.json()) as ApiSuccessResponse<Task>).data.status,
        'done',
      );

      // Reassign via PATCH /api/tasks/:id/assignee -> null, then back to editor
      const unassignRes = await fetch(`${baseUrl}/api/tasks/${task.id}/assignee`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${owner.session.accessToken}`,
        },
        body: JSON.stringify({ assigneeId: null }),
      });
      assert.equal(unassignRes.status, 200);
      assert.equal(
        ((await unassignRes.json()) as ApiSuccessResponse<Task>).data.assigneeId,
        null,
      );

      // PUT replace task
      const replaceRes = await fetch(`${baseUrl}/api/tasks/${task.id}`, {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${editor.session.accessToken}`,
        },
        body: JSON.stringify({
          projectId: projectA.id,
          title: 'Authentication token hardening',
          description: 'Database refresh rotation checks',
          status: 'in-review',
          priority: 'high',
          assigneeId: viewer.session.user.id,
          dueDate: '2026-12-30',
        }),
      });
      assert.equal(replaceRes.status, 200);

      // Cross-project move by Editor into Project C (where Editor is only viewer) -> 403
      const blockedMoveViewerDest = await fetch(`${baseUrl}/api/tasks/${task.id}`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${editor.session.accessToken}`,
        },
        body: JSON.stringify({ projectId: projectC.id }),
      });
      assert.equal(blockedMoveViewerDest.status, 403);

      // Cross-project move by Editor into Project B (non-member) -> 403
      const blockedMoveOutsiderDest = await fetch(`${baseUrl}/api/tasks/${task.id}`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${editor.session.accessToken}`,
        },
        body: JSON.stringify({ projectId: projectB.id }),
      });
      assert.equal(blockedMoveOutsiderDest.status, 403);

      // Owner CAN move task from Project A -> Project C when assignee cleared
      const ownerMoveRes = await fetch(`${baseUrl}/api/tasks/${task.id}`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${owner.session.accessToken}`,
        },
        body: JSON.stringify({ projectId: projectC.id, assigneeId: null }),
      });
      assert.equal(ownerMoveRes.status, 200);
      assert.equal(
        ((await ownerMoveRes.json()) as ApiSuccessResponse<Task>).data.projectId,
        projectC.id,
      );

      // List tasks, task summary, FTS GIN search & punctuation-only search behavior
      const tasksListRes = await fetch(`${baseUrl}/api/tasks?limit=10`, {
        headers: { Authorization: `Bearer ${owner.session.accessToken}` },
      });
      assert.equal(tasksListRes.status, 200);
      const tasksListBody = (await tasksListRes.json()) as ApiSuccessResponse<
        Task[],
        PaginationMeta
      >;
      assert.equal(tasksListBody.meta?.total, 1);

      const summaryRes = await fetch(
        `${baseUrl}/api/tasks/summary?projectId=${projectC.id}`,
        { headers: { Authorization: `Bearer ${owner.session.accessToken}` } },
      );
      assert.equal(summaryRes.status, 200);
      assert.equal(
        ((await summaryRes.json()) as ApiSuccessResponse<TaskSummary>).data.inReview,
        1,
      );

      const ftsMatchRes = await fetch(`${baseUrl}/api/tasks/search?q=authentication`, {
        headers: { Authorization: `Bearer ${owner.session.accessToken}` },
      });
      assert.equal(ftsMatchRes.status, 200);
      assert.equal(
        ((await ftsMatchRes.json()) as ApiSuccessResponse<Task[]>).data.length,
        1,
      );

      const punctSearchRes = await fetch(`${baseUrl}/api/tasks/search?q=!!!`, {
        headers: { Authorization: `Bearer ${owner.session.accessToken}` },
      });
      assert.equal(punctSearchRes.status, 200);
      const punctJson = (await punctSearchRes.json()) as ApiSuccessResponse<
        Task[],
        PaginationMeta
      >;
      assert.equal(punctJson.data.length, 0);
      assert.equal(punctJson.meta?.total, 0);

      // Notifications recipient isolation for Viewer:
      // Viewer received unread notifications (`project_member_added`, `task_assigned`, `task_status_changed`, `task_updated`)
      const unreadRes = await fetch(`${baseUrl}/api/notifications/unread-count`, {
        headers: { Authorization: `Bearer ${viewer.session.accessToken}` },
      });
      assert.equal(unreadRes.status, 200);
      const unreadCount = (
        (await unreadRes.json()) as ApiSuccessResponse<NotificationUnreadSummary>
      ).data.unreadCount;
      assert.ok(unreadCount >= 2);

      const notifListRes = await fetch(`${baseUrl}/api/notifications?unreadOnly=true`, {
        headers: { Authorization: `Bearer ${viewer.session.accessToken}` },
      });
      assert.equal(notifListRes.status, 200);
      const notifList = (await notifListRes.json()) as ApiSuccessResponse<
        Notification[],
        NotificationListMeta
      >;
      assert.ok(notifList.data.length >= 2);
      assert.equal(notifList.meta?.unreadCount, unreadCount);
      const firstNotifId = notifList.data[0]?.id as number;

      // Outsider & Owner CANNOT read or mark Viewer's notification read -> 403 FORBIDDEN
      assert.equal(
        (
          await fetch(`${baseUrl}/api/notifications/${firstNotifId}`, {
            headers: { Authorization: `Bearer ${owner.session.accessToken}` },
          })
        ).status,
        403,
      );
      assert.equal(
        (
          await fetch(`${baseUrl}/api/notifications/${firstNotifId}/read`, {
            method: 'PATCH',
            headers: { Authorization: `Bearer ${outsider.session.accessToken}` },
          })
        ).status,
        403,
      );

      // Viewer reads single notification and marks one read, then marks all read
      const singleNotifRes = await fetch(`${baseUrl}/api/notifications/${firstNotifId}`, {
        headers: { Authorization: `Bearer ${viewer.session.accessToken}` },
      });
      assert.equal(singleNotifRes.status, 200);

      const markOneRes = await fetch(
        `${baseUrl}/api/notifications/${firstNotifId}/read`,
        {
          method: 'PATCH',
          headers: { Authorization: `Bearer ${viewer.session.accessToken}` },
        },
      );
      assert.equal(markOneRes.status, 200);
      assert.ok(
        ((await markOneRes.json()) as ApiSuccessResponse<Notification>).data.readAt !==
          null,
      );

      const markAllRes = await fetch(`${baseUrl}/api/notifications/read-all`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${viewer.session.accessToken}` },
      });
      assert.equal(markAllRes.status, 200);
      const markAllData = (
        (await markAllRes.json()) as ApiSuccessResponse<MarkAllNotificationsReadPayload>
      ).data;
      assert.ok(markAllData.updatedCount >= 1);

      const postReadAllUnread = await fetch(`${baseUrl}/api/notifications/unread-count`, {
        headers: { Authorization: `Bearer ${viewer.session.accessToken}` },
      });
      assert.equal(
        (
          (await postReadAllUnread.json()) as ApiSuccessResponse<NotificationUnreadSummary>
        ).data.unreadCount,
        0,
      );
    });
  });

  void it('enforces Super Administrator vs ordinary Administrator HTTP governance and /api/admin/users/:userId/status safeguards', async () => {
    const rootRes = await bootstrapSuperAdmin({
      pool: ctx.testPool,
      allowTestDatabase: true,
      envSource: {
        SUPER_ADMIN_NAME: 'Root Admin',
        SUPER_ADMIN_EMAIL: 'root.gov2@devtrace.local',
        SUPER_ADMIN_PASSWORD: 'RootGovPassword!2026',
      },
    });

    await withFullApiServer(ctx, async ({ baseUrl }) => {
      const rootLoginRes = await fetch(`${baseUrl}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: rootRes.user.email,
          password: 'RootGovPassword!2026',
        }),
      });
      const rootToken = (
        (await rootLoginRes.json()) as ApiSuccessResponse<AuthSessionPayload>
      ).data.accessToken;

      const adminOne = await registerHttpUser(baseUrl, 'Admin One', 'admin1@dev.local');
      const adminTwo = await registerHttpUser(baseUrl, 'Admin Two', 'admin2@dev.local');
      const memberTarget = await registerHttpUser(
        baseUrl,
        'Target Member',
        'target@dev.local',
      );

      // Promote adminOne & adminTwo as super_admin
      for (const userId of [adminOne.session.user.id, adminTwo.session.user.id]) {
        const res = await fetch(`${baseUrl}/api/admin/users/${userId}/role`, {
          method: 'PATCH',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${rootToken}`,
          },
          body: JSON.stringify({ role: 'admin' }),
        });
        assert.equal(res.status, 200);
      }

      // Member blocked from status updates -> 403
      const memberStatusTry = await fetch(
        `${baseUrl}/api/admin/users/${adminOne.session.user.id}/status`,
        {
          method: 'PATCH',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${memberTarget.session.accessToken}`,
          },
          body: JSON.stringify({ isActive: false }),
        },
      );
      assert.equal(memberStatusTry.status, 403);

      // Ordinary admin cannot deactivate self -> 409; cannot deactivate peer admin -> 403; cannot deactivate super_admin -> 403
      const adminSelfTry = await fetch(
        `${baseUrl}/api/admin/users/${adminOne.session.user.id}/status`,
        {
          method: 'PATCH',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${adminOne.session.accessToken}`,
          },
          body: JSON.stringify({ isActive: false }),
        },
      );
      assert.equal(adminSelfTry.status, 409);

      const adminPeerTry = await fetch(
        `${baseUrl}/api/admin/users/${adminTwo.session.user.id}/status`,
        {
          method: 'PATCH',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${adminOne.session.accessToken}`,
          },
          body: JSON.stringify({ isActive: false }),
        },
      );
      assert.equal(adminPeerTry.status, 403);

      const adminRootTry = await fetch(
        `${baseUrl}/api/admin/users/${rootRes.user.id}/status`,
        {
          method: 'PATCH',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${adminOne.session.accessToken}`,
          },
          body: JSON.stringify({ isActive: false }),
        },
      );
      assert.equal(adminRootTry.status, 403);

      // Ordinary admin CAN deactivate memberTarget -> 200 & immediately blocks member's access token + refresh cookie!
      const deactivateMember = await fetch(
        `${baseUrl}/api/admin/users/${memberTarget.session.user.id}/status`,
        {
          method: 'PATCH',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${adminOne.session.accessToken}`,
          },
          body: JSON.stringify({ isActive: false }),
        },
      );
      assert.equal(deactivateMember.status, 200);
      assert.equal(
        ((await deactivateMember.json()) as ApiSuccessResponse<UserPublic>).data.isActive,
        false,
      );

      const disabledMe = await fetch(`${baseUrl}/api/auth/me`, {
        headers: { Authorization: `Bearer ${memberTarget.session.accessToken}` },
      });
      assert.equal(disabledMe.status, 403);
      assert.equal(
        ((await disabledMe.json()) as ApiErrorResponse).error.code,
        'ACCOUNT_DISABLED',
      );

      const disabledRefresh = await fetch(`${baseUrl}/api/auth/refresh`, {
        method: 'POST',
        headers: {
          Origin: TRUSTED_ORIGIN,
          Cookie: `${REFRESH_COOKIE_NAME}=${memberTarget.refreshToken}`,
        },
      });
      assert.equal(disabledRefresh.status, 403);

      // Super Admin can deactivate and reactivate an ordinary admin
      const deactivateAdmin = await fetch(
        `${baseUrl}/api/admin/users/${adminTwo.session.user.id}/status`,
        {
          method: 'PATCH',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${rootToken}`,
          },
          body: JSON.stringify({ isActive: false }),
        },
      );
      assert.equal(deactivateAdmin.status, 200);
      assert.equal(
        ((await deactivateAdmin.json()) as ApiSuccessResponse<UserPublic>).data.isActive,
        false,
      );
    });
  });
});
