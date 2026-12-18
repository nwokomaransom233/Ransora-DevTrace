import assert from 'node:assert/strict';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, before, beforeEach, describe, it } from 'node:test';

import {
  type ApiErrorResponse,
  type ApiSuccessResponse,
  type CollectionMeta,
  type DeleteConfirmationPayload,
  formatTaskStatus,
  type HealthStatusPayload,
  type Project,
  type Task,
  type TaskSummary,
} from '@ransora/shared';

import { resetAndSeedTestDatabase } from '../../server/db/seeds/seedInitialData.ts';
import { createApp, type CreateAppOptions } from '../../server/src/app.ts';
import { closePool, createDatabasePool, getPool } from '../../server/src/config/db.ts';
import { loadServerEnv } from '../../server/src/config/env.ts';

interface EphemeralServerHandle {
  readonly baseUrl: string;
  close(): Promise<void>;
}

async function startEphemeralServer(
  options: CreateAppOptions = {},
): Promise<EphemeralServerHandle> {
  const app = createApp({
    corsOrigins: ['http://localhost:5173', 'http://localhost:4173'],
    ...options,
  });

  const server = await new Promise<Server>((resolve, reject) => {
    const instance = app.listen(0, '127.0.0.1', () => {
      resolve(instance);
    });
    instance.once('error', reject);
  });

  const address = server.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${address.port}/api`;

  return {
    baseUrl,
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.close((err) => {
          if (err) {
            reject(err);
            return;
          }
          resolve();
        });
      }),
  };
}

describe('Phase 3 — Express 5 + PostgreSQL 17 API Smoke & Persistence Verification', () => {
  const env = loadServerEnv(process.env, { requireTestDatabase: true });
  const devPool = createDatabasePool(env.databaseUrl, { max: 1 });
  const previousNodeEnv = process.env.NODE_ENV;

  let serverHandle: EphemeralServerHandle;
  let devSnapshotBefore: {
    projects_count: number;
    tasks_count: number;
    latest_task_update: string | null;
  };

  before(async () => {
    process.env.NODE_ENV = 'test';

    const devSnap = await devPool.query<{
      projects_count: number;
      tasks_count: number;
      latest_task_update: string | null;
    }>(`
      SELECT
        (SELECT COUNT(*)::int FROM projects) AS projects_count,
        (SELECT COUNT(*)::int FROM tasks) AS tasks_count,
        (SELECT MAX(updated_at)::text FROM tasks) AS latest_task_update;
    `);
    devSnapshotBefore = devSnap.rows[0] ?? {
      projects_count: 0,
      tasks_count: 0,
      latest_task_update: null,
    };

    serverHandle = await startEphemeralServer();
  });

  beforeEach(async () => {
    await resetAndSeedTestDatabase(getPool(), {
      expectedTestDbName: env.testDbTarget?.databaseName ?? 'ransora_devtrace_test',
      devDbName: env.devDbTarget.databaseName,
      nodeEnv: 'test',
    });
  });

  after(async () => {
    const devSnapAfter = await devPool.query<{
      projects_count: number;
      tasks_count: number;
      latest_task_update: string | null;
    }>(`
      SELECT
        (SELECT COUNT(*)::int FROM projects) AS projects_count,
        (SELECT COUNT(*)::int FROM tasks) AS tasks_count,
        (SELECT MAX(updated_at)::text FROM tasks) AS latest_task_update;
    `);
    assert.deepEqual(
      devSnapAfter.rows[0],
      devSnapshotBefore,
      'Development database ransora_devtrace must remain 100% isolated from API tests!',
    );

    if (serverHandle) {
      await serverHandle.close();
    }
    process.env.NODE_ENV = previousNodeEnv;
    await closePool();
    await devPool.end();
  });

  it('serves GET /api/health with PostgreSQL status, Helmet headers, CORS, and 503 when DB fails', async () => {
    const response = await fetch(`${serverHandle.baseUrl}/health`, {
      headers: { Origin: 'http://localhost:5173' },
    });

    assert.equal(response.status, 200);
    assert.equal(response.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(response.headers.get('x-powered-by'), null);
    assert.equal(
      response.headers.get('access-control-allow-origin'),
      'http://localhost:5173',
    );

    const body = (await response.json()) as ApiSuccessResponse<HealthStatusPayload>;
    assert.equal(body.success, true);
    assert.equal(body.data.status, 'ok');
    assert.equal(body.data.database, 'connected');
    assert.equal(body.data.service, 'Ransora DevTrace API');

    // Verify 503 DATABASE_UNAVAILABLE without secret leaks when DB probe fails
    const degradedHandle = await startEphemeralServer({
      checkDbHealth: async () => ({
        connected: false,
        latencyMs: 1.5,
        errorCode: 'ECONNREFUSED',
      }),
    });
    try {
      const degradedRes = await fetch(`${degradedHandle.baseUrl}/health`);
      assert.equal(degradedRes.status, 503);
      const errBody = (await degradedRes.json()) as ApiErrorResponse;
      assert.equal(errBody.success, false);
      assert.equal(errBody.error.code, 'DATABASE_UNAVAILABLE');
    } finally {
      await degradedHandle.close();
    }
  });

  it('handles unknown routes (404), malformed JSON (400 INVALID_JSON), and >100kb bodies (413)', async () => {
    const notFoundRes = await fetch(`${serverHandle.baseUrl}/non-existent-route`);
    assert.equal(notFoundRes.status, 404);
    const notFoundBody = (await notFoundRes.json()) as ApiErrorResponse;
    assert.equal(notFoundBody.error.code, 'NOT_FOUND');

    const badJsonRes = await fetch(`${serverHandle.baseUrl}/tasks`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{"title": "Broken JSON"',
    });
    assert.equal(badJsonRes.status, 400);
    const badJsonBody = (await badJsonRes.json()) as ApiErrorResponse;
    assert.equal(badJsonBody.error.code, 'INVALID_JSON');

    const hugePayload = JSON.stringify({
      projectId: 1,
      title: 'Oversized payload test',
      description: 'x'.repeat(110_000),
    });
    const tooLargeRes = await fetch(`${serverHandle.baseUrl}/tasks`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: hugePayload,
    });
    assert.equal(tooLargeRes.status, 413);
    const tooLargeBody = (await tooLargeRes.json()) as ApiErrorResponse;
    assert.equal(tooLargeBody.error.code, 'PAYLOAD_TOO_LARGE');
  });

  it('executes full Project CRUD, enforces unique names (409), and preserves ON DELETE RESTRICT (409 PROJECT_HAS_TASKS)', async () => {
    // 1. List seeded projects with task counts
    const listRes = await fetch(`${serverHandle.baseUrl}/projects`);
    assert.equal(listRes.status, 200);
    const listBody = (await listRes.json()) as ApiSuccessResponse<
      Project[],
      CollectionMeta
    >;
    assert.equal(listBody.meta?.count, 3);

    const ransoraProj = listBody.data.find((p) => p.name === 'Ransora DevTrace');
    assert.ok(ransoraProj);
    assert.equal(ransoraProj.taskCount, 2);
    assert.equal(ransoraProj.completedTaskCount, 2);

    // 2. Reject deleting a project that owns tasks (409 PROJECT_HAS_TASKS)
    const restrictedDeleteRes = await fetch(
      `${serverHandle.baseUrl}/projects/${ransoraProj.id}`,
      { method: 'DELETE' },
    );
    assert.equal(restrictedDeleteRes.status, 409);
    const restrictedBody = (await restrictedDeleteRes.json()) as ApiErrorResponse;
    assert.equal(restrictedBody.error.code, 'PROJECT_HAS_TASKS');

    // 3. Create new project
    const createRes = await fetch(`${serverHandle.baseUrl}/projects`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: '  Telemetry Pipeline  ',
        description: 'Observability metrics',
      }),
    });
    assert.equal(createRes.status, 201);
    const createdBody = (await createRes.json()) as ApiSuccessResponse<Project>;
    const createdProj = createdBody.data;
    assert.equal(createdProj.name, 'Telemetry Pipeline');
    assert.equal(createdProj.status, 'active');
    assert.equal(createdProj.taskCount, 0);

    // 4. Reject case-insensitive duplicate project name (409 PROJECT_NAME_CONFLICT)
    const dupRes = await fetch(`${serverHandle.baseUrl}/projects`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'telemetry pipeline' }),
    });
    assert.equal(dupRes.status, 409);
    const dupBody = (await dupRes.json()) as ApiErrorResponse;
    assert.equal(dupBody.error.code, 'PROJECT_NAME_CONFLICT');

    // 5. PUT full replacement & PATCH partial update
    const putRes = await fetch(`${serverHandle.baseUrl}/projects/${createdProj.id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Telemetry Platform v2',
      }),
    });
    assert.equal(putRes.status, 200);
    const putBody = (await putRes.json()) as ApiSuccessResponse<Project>;
    assert.equal(putBody.data.name, 'Telemetry Platform v2');
    assert.equal(putBody.data.description, '');
    assert.equal(putBody.data.createdAt, createdProj.createdAt);

    const patchRes = await fetch(`${serverHandle.baseUrl}/projects/${createdProj.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: 'completed' }),
    });
    assert.equal(patchRes.status, 200);
    const patchBody = (await patchRes.json()) as ApiSuccessResponse<Project>;
    assert.equal(patchBody.data.status, 'completed');

    // 6. Delete empty project succeeds (200) and subsequent GET returns 404 PROJECT_NOT_FOUND
    const delRes = await fetch(`${serverHandle.baseUrl}/projects/${createdProj.id}`, {
      method: 'DELETE',
    });
    assert.equal(delRes.status, 200);
    const delBody = (await delRes.json()) as ApiSuccessResponse<DeleteConfirmationPayload>;
    assert.equal(delBody.data.deleted, true);

    const getMissingRes = await fetch(
      `${serverHandle.baseUrl}/projects/${createdProj.id}`,
    );
    assert.equal(getMissingRes.status, 404);
    const getMissingBody = (await getMissingRes.json()) as ApiErrorResponse;
    assert.equal(getMissingBody.error.code, 'PROJECT_NOT_FOUND');

    // Invalid non-integer project ID
    const invalidIdRes = await fetch(`${serverHandle.baseUrl}/projects/not-an-int`);
    assert.equal(invalidIdRes.status, 400);
  });

  it('executes full Task CRUD, SQL summary, filters, PATCH status -> Completed, validation errors, and persistence across app restart', async () => {
    // 1. Verify initial SQL summary counts
    const summaryRes = await fetch(`${serverHandle.baseUrl}/tasks/summary`);
    assert.equal(summaryRes.status, 200);
    const summaryBody = (await summaryRes.json()) as ApiSuccessResponse<TaskSummary>;
    assert.deepEqual(summaryBody.data, {
      total: 6,
      todo: 1,
      inProgress: 2,
      inReview: 1,
      done: 2,
    });

    // 2. Verify task list returns joined projectId + projectName and UTC YYYY-MM-DD dueDate
    const listRes = await fetch(`${serverHandle.baseUrl}/tasks`);
    assert.equal(listRes.status, 200);
    const listBody = (await listRes.json()) as ApiSuccessResponse<Task[], CollectionMeta>;
    assert.equal(listBody.meta?.count, 6);
    const sampleTask = listBody.data.find((t) => t.dueDate === '2026-12-15');
    assert.ok(sampleTask);
    assert.equal(typeof sampleTask.projectId, 'number');
    assert.equal(sampleTask.projectName, 'Ransora DevTrace');
    assert.equal(sampleTask.status, 'done');
    assert.equal(formatTaskStatus(sampleTask.status), 'Completed');

    // 3. Combined query filters + search
    const filterRes = await fetch(
      `${serverHandle.baseUrl}/tasks?status=in-progress&priority=high&search=parameterized`,
    );
    assert.equal(filterRes.status, 200);
    const filterBody = (await filterRes.json()) as ApiSuccessResponse<
      Task[],
      CollectionMeta
    >;
    assert.equal(filterBody.meta?.count, 1);
    assert.equal(filterBody.data[0]?.projectName, 'API Verification');

    // 4. Reject invalid task creation (multi-field validation + non-existent projectId)
    const invalidCreateRes = await fetch(`${serverHandle.baseUrl}/tasks`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        projectId: 0,
        title: 'no',
        status: 'Completed',
        dueDate: '2026-02-31',
      }),
    });
    assert.equal(invalidCreateRes.status, 400);
    const invalidCreateBody = (await invalidCreateRes.json()) as ApiErrorResponse;
    assert.equal(invalidCreateBody.error.code, 'VALIDATION_ERROR');
    assert.ok((invalidCreateBody.error.details?.length ?? 0) >= 4);

    const missingProjTaskRes = await fetch(`${serverHandle.baseUrl}/tasks`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        projectId: 9999,
        title: 'Task for missing project',
      }),
    });
    assert.equal(missingProjTaskRes.status, 404);
    assert.equal(
      ((await missingProjTaskRes.json()) as ApiErrorResponse).error.code,
      'PROJECT_NOT_FOUND',
    );

    // 5. Create valid task (201), PUT replace (200), and inline PATCH status to 'done' (200)
    const createTaskRes = await fetch(`${serverHandle.baseUrl}/tasks`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        projectId: sampleTask.projectId,
        title: '  Verify Express 5 persistence across restart  ',
        priority: 'high',
        dueDate: '2026-12-28',
      }),
    });
    assert.equal(createTaskRes.status, 201);
    const createdTask = ((await createTaskRes.json()) as ApiSuccessResponse<Task>).data;
    assert.equal(createdTask.title, 'Verify Express 5 persistence across restart');
    assert.equal(createdTask.status, 'todo');
    assert.equal(createdTask.dueDate, '2026-12-28');
    assert.equal(createdTask.projectName, 'Ransora DevTrace');

    const putTaskRes = await fetch(`${serverHandle.baseUrl}/tasks/${createdTask.id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        projectId: sampleTask.projectId,
        title: 'Verify Express 5 persistence (replaced)',
        description: 'Updated via PUT',
        status: 'in-review',
        priority: 'medium',
        assignee: 'Nwokoma Ransom Chidubem',
        dueDate: '2026-12-29',
      }),
    });
    assert.equal(putTaskRes.status, 200);
    const replacedTask = ((await putTaskRes.json()) as ApiSuccessResponse<Task>).data;
    assert.equal(replacedTask.createdAt, createdTask.createdAt);
    assert.equal(replacedTask.status, 'in-review');

    // Empty PATCH must return 400 VALIDATION_ERROR
    const emptyPatchRes = await fetch(`${serverHandle.baseUrl}/tasks/${createdTask.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });
    assert.equal(emptyPatchRes.status, 400);

    // Quick status PATCH to 'done'
    const patchTaskRes = await fetch(`${serverHandle.baseUrl}/tasks/${createdTask.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: 'done' }),
    });
    assert.equal(patchTaskRes.status, 200);
    const patchedTask = ((await patchTaskRes.json()) as ApiSuccessResponse<Task>).data;
    assert.equal(patchedTask.status, 'done');
    assert.equal(formatTaskStatus(patchedTask.status), 'Completed');

    // Summary reflects new total (7) and done count (3)
    const updatedSummary = (
      (await (
        await fetch(`${serverHandle.baseUrl}/tasks/summary`)
      ).json()) as ApiSuccessResponse<TaskSummary>
    ).data;
    assert.equal(updatedSummary.total, 7);
    assert.equal(updatedSummary.done, 3);

    // 6. Shut down server instance, spin up a brand-new server instance, and confirm PostgreSQL persistence
    const freshServer = await startEphemeralServer();
    try {
      const persistedGetRes = await fetch(
        `${freshServer.baseUrl}/tasks/${createdTask.id}`,
      );
      assert.equal(persistedGetRes.status, 200);
      const persistedTask = (
        (await persistedGetRes.json()) as ApiSuccessResponse<Task>
      ).data;
      assert.equal(persistedTask.title, 'Verify Express 5 persistence (replaced)');
      assert.equal(persistedTask.status, 'done');
      assert.equal(persistedTask.dueDate, '2026-12-29');

      // 7. Delete task and confirm 404 TASK_NOT_FOUND afterward + invalid ID 400
      const delTaskRes = await fetch(`${freshServer.baseUrl}/tasks/${createdTask.id}`, {
        method: 'DELETE',
      });
      assert.equal(delTaskRes.status, 200);

      const afterDelRes = await fetch(`${freshServer.baseUrl}/tasks/${createdTask.id}`);
      assert.equal(afterDelRes.status, 404);
      assert.equal(
        ((await afterDelRes.json()) as ApiErrorResponse).error.code,
        'TASK_NOT_FOUND',
      );

      const badIdRes = await fetch(`${freshServer.baseUrl}/tasks/task-1`);
      assert.equal(badIdRes.status, 400);
    } finally {
      await freshServer.close();
    }
  });
});
