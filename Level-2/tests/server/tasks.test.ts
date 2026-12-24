import assert from 'node:assert/strict';
import { after, before, beforeEach, describe, it } from 'node:test';

import {
  type ApiErrorResponse,
  type ApiSuccessResponse,
  type CollectionMeta,
  type DeleteConfirmationPayload,
  formatTaskStatus,
  type Project,
  type Task,
  type TaskSummary,
} from '@ransora/shared';

import { closePool } from '../../server/src/config/db.ts';
import {
  assertApiErrorEnvelope,
  assertApiSuccessEnvelope,
  assertDeleteConfirmationContract,
  assertTaskContract,
  assertTaskSummaryContract,
  captureDevDatabaseSnapshot,
  clearTestDatabaseTables,
  createDevDbReadOnlyPool,
  type DevDatabaseSnapshot,
  type EphemeralServerHandle,
  requestJson,
  resetTestDatabaseWithSeed,
  startEphemeralServer,
} from './testHelpers.ts';

describe('API Integration — /api/tasks CRUD, Summary SQL, Filtering, Concurrency & Persistence', () => {
  const previousNodeEnv = process.env.NODE_ENV;

  let devPool: ReturnType<typeof createDevDbReadOnlyPool>;
  let serverHandle: EphemeralServerHandle;
  let devSnapshotBefore: DevDatabaseSnapshot;

  before(async () => {
    process.env.NODE_ENV = 'test';
    devPool = createDevDbReadOnlyPool();
    devSnapshotBefore = await captureDevDatabaseSnapshot(devPool);
    serverHandle = await startEphemeralServer();
  });

  beforeEach(async () => {
    await resetTestDatabaseWithSeed();
  });

  after(async () => {
    try {
      if (devPool && devSnapshotBefore) {
        const devSnapshotAfter = await captureDevDatabaseSnapshot(devPool);
        assert.deepEqual(
          devSnapshotAfter,
          devSnapshotBefore,
          'Development database ransora_devtrace must never be modified by task tests.',
        );
      }
    } finally {
      if (serverHandle) {
        await serverHandle.close();
      }
      process.env.NODE_ENV = previousNodeEnv;
      await closePool();
      if (devPool) {
        await devPool.end();
      }
    }
  });

  it('returns empty list and all-zero TaskSummary when database has no tasks', async () => {
    await clearTestDatabaseTables();

    const listRes = await requestJson<ApiSuccessResponse<Task[], CollectionMeta>>(
      serverHandle.baseUrl,
      '/tasks',
    );
    assert.equal(listRes.status, 200);
    assertApiSuccessEnvelope<Task[], CollectionMeta>(listRes.body, { expectMeta: true });
    assert.deepEqual(listRes.body.data, []);
    assert.equal(listRes.body.meta?.count, 0);

    const summaryRes = await requestJson<ApiSuccessResponse<TaskSummary>>(
      serverHandle.baseUrl,
      '/tasks/summary',
    );
    assert.equal(summaryRes.status, 200);
    assertApiSuccessEnvelope<TaskSummary>(summaryRes.body);
    assertTaskSummaryContract(summaryRes.body.data);
    assert.deepEqual(summaryRes.body.data, {
      total: 0,
      todo: 0,
      inProgress: 0,
      inReview: 0,
      done: 0,
    });
  });

  it('computes global and project-scoped TaskSummary accurately (including empty project vs multi-task project)', async () => {
    const projects = (
      await requestJson<ApiSuccessResponse<Project[], CollectionMeta>>(
        serverHandle.baseUrl,
        '/projects',
      )
    ).body.data;
    const ransoraProj = projects.find((p) => p.name === 'Ransora DevTrace');
    assert.ok(ransoraProj);

    const emptyProj = (
      await requestJson<ApiSuccessResponse<Project>>(serverHandle.baseUrl, '/projects', {
        method: 'POST',
        body: JSON.stringify({ name: 'Zero Task Project' }),
      })
    ).body.data;

    // Global summary across all 6 seeded tasks
    const globalSummary = await requestJson<ApiSuccessResponse<TaskSummary>>(
      serverHandle.baseUrl,
      '/tasks/summary',
    );
    assert.equal(globalSummary.status, 200);
    assertTaskSummaryContract(globalSummary.body.data);
    assert.deepEqual(globalSummary.body.data, {
      total: 6,
      todo: 1,
      inProgress: 2,
      inReview: 1,
      done: 2,
    });

    // Scoped to multi-task project (Ransora DevTrace has 2 done tasks)
    const scopedRansora = await requestJson<ApiSuccessResponse<TaskSummary>>(
      serverHandle.baseUrl,
      `/tasks/summary?projectId=${ransoraProj.id}`,
    );
    assert.equal(scopedRansora.status, 200);
    assert.deepEqual(scopedRansora.body.data, {
      total: 2,
      todo: 0,
      inProgress: 0,
      inReview: 0,
      done: 2,
    });

    // Scoped to empty project -> all zeroes
    const scopedEmpty = await requestJson<ApiSuccessResponse<TaskSummary>>(
      serverHandle.baseUrl,
      `/tasks/summary?projectId=${emptyProj.id}`,
    );
    assert.equal(scopedEmpty.status, 200);
    assert.deepEqual(scopedEmpty.body.data, {
      total: 0,
      todo: 0,
      inProgress: 0,
      inReview: 0,
      done: 0,
    });

    // Invalid projectId query param -> 400
    const badSummaryQuery = await requestJson<ApiErrorResponse>(
      serverHandle.baseUrl,
      '/tasks/summary?projectId=abc',
    );
    assert.equal(badSummaryQuery.status, 400);
    assertApiErrorEnvelope(badSummaryQuery.body, 'VALIDATION_ERROR', {
      expectDetails: true,
    });
  });

  it('filters tasks by status, priority, projectId, and search (including SQL LIKE wildcard escaping)', async () => {
    const allRes = await requestJson<ApiSuccessResponse<Task[], CollectionMeta>>(
      serverHandle.baseUrl,
      '/tasks',
    );
    assert.equal(allRes.status, 200);
    assertApiSuccessEnvelope<Task[], CollectionMeta>(allRes.body, { expectMeta: true });
    assert.equal(allRes.body.meta?.count, 6);
    for (const task of allRes.body.data) {
      assertTaskContract(task);
    }

    const apiProjId = allRes.body.data.find((t) => t.projectName === 'API Verification')?.projectId;
    assert.ok(apiProjId);

    // Filter by status=done maps cleanly to Level 1 UI 'Completed' label
    const doneRes = await requestJson<ApiSuccessResponse<Task[], CollectionMeta>>(
      serverHandle.baseUrl,
      '/tasks?status=done',
    );
    assert.equal(doneRes.status, 200);
    assert.equal(doneRes.body.meta?.count, 2);
    for (const task of doneRes.body.data) {
      assert.equal(task.status, 'done');
      assert.equal(formatTaskStatus(task.status), 'Completed');
    }

    // Combined filter: projectId + priority + search across project name/description
    const comboRes = await requestJson<ApiSuccessResponse<Task[], CollectionMeta>>(
      serverHandle.baseUrl,
      `/tasks?projectId=${apiProjId}&priority=medium&search=409`,
    );
    assert.equal(comboRes.status, 200);
    assert.equal(comboRes.body.meta?.count, 1);
    assert.equal(comboRes.body.data[0]?.status, 'in-review');

    // Create a task containing literal '%' to verify LIKE wildcard escaping does not match all tasks
    await requestJson<ApiSuccessResponse<Task>>(serverHandle.baseUrl, '/tasks', {
      method: 'POST',
      body: JSON.stringify({
        projectId: apiProjId,
        title: 'Ensure 100% SQL wildcard safety',
      }),
    });

    const percentSearch = await requestJson<ApiSuccessResponse<Task[], CollectionMeta>>(
      serverHandle.baseUrl,
      '/tasks?search=%25',
    );
    assert.equal(percentSearch.status, 200);
    assert.equal(percentSearch.body.meta?.count, 1);
    assert.equal(percentSearch.body.data[0]?.title, 'Ensure 100% SQL wildcard safety');

    // Reject invalid filter values (including Level 1 UI label 'Completed' directly in query)
    for (const badQuery of [
      '/tasks?status=Completed',
      '/tasks?priority=urgent',
      '/tasks?projectId=0',
    ]) {
      const errRes = await requestJson<ApiErrorResponse>(serverHandle.baseUrl, badQuery);
      assert.equal(errRes.status, 400);
      assertApiErrorEnvelope(errRes.body, 'VALIDATION_ERROR', { expectDetails: true });
    }
  });

  it('validates task creation, rejects invalid dates/enums/missing project, and executes GET/PUT/PATCH/DELETE lifecycle', async () => {
    const projects = (
      await requestJson<ApiSuccessResponse<Project[], CollectionMeta>>(
        serverHandle.baseUrl,
        '/projects',
      )
    ).body.data;
    const projectA = projects.find((p) => p.name === 'Ransora DevTrace');
    const projectB = projects.find((p) => p.name === 'API Verification');
    assert.ok(projectA && projectB);

    // Multi-field validation failure including impossible date & UI label 'Completed'
    const invalidCreate = await requestJson<ApiErrorResponse>(
      serverHandle.baseUrl,
      '/tasks',
      {
        method: 'POST',
        body: JSON.stringify({
          projectId: -1,
          title: 'ab',
          description: 'd'.repeat(501),
          status: 'Completed',
          priority: 'critical',
          assignee: 'a'.repeat(81),
          dueDate: '2025-02-29',
        }),
      },
    );
    assert.equal(invalidCreate.status, 400);
    assertApiErrorEnvelope(invalidCreate.body, 'VALIDATION_ERROR', {
      expectDetails: true,
    });
    assert.equal(invalidCreate.body.error.details?.length, 7);

    // Non-existent projectId -> 404 PROJECT_NOT_FOUND
    const missingProjCreate = await requestJson<ApiErrorResponse>(
      serverHandle.baseUrl,
      '/tasks',
      {
        method: 'POST',
        body: JSON.stringify({
          projectId: 99999,
          title: 'Orphaned task attempt',
        }),
      },
    );
    assert.equal(missingProjCreate.status, 404);
    assertApiErrorEnvelope(missingProjCreate.body, 'PROJECT_NOT_FOUND');

    // Valid POST with empty dueDate -> stored as null
    const createRes = await requestJson<ApiSuccessResponse<Task>>(
      serverHandle.baseUrl,
      '/tasks',
      {
        method: 'POST',
        body: JSON.stringify({
          projectId: projectA.id,
          title: '  Verify task lifecycle & PUT/PATCH semantics  ',
          description: 'Initial notes',
          assignee: 'Nwokoma Ransom Chidubem',
          dueDate: '   ',
        }),
      },
    );
    assert.equal(createRes.status, 201);
    assertApiSuccessEnvelope<Task>(createRes.body);
    const created = createRes.body.data;
    assertTaskContract(created);
    assert.equal(created.title, 'Verify task lifecycle & PUT/PATCH semantics');
    assert.equal(created.projectId, projectA.id);
    assert.equal(created.projectName, projectA.name);
    assert.equal(created.status, 'todo');
    assert.equal(created.priority, 'medium');
    assert.equal(created.dueDate, null);

    // GET /:id invalid ID vs missing ID
    for (const badId of ['0', '-2', 'task-1']) {
      const badGet = await requestJson<ApiErrorResponse>(
        serverHandle.baseUrl,
        `/tasks/${badId}`,
      );
      assert.equal(badGet.status, 400);
      assertApiErrorEnvelope(badGet.body, 'VALIDATION_ERROR');
    }

    const missingGet = await requestJson<ApiErrorResponse>(
      serverHandle.baseUrl,
      '/tasks/99999',
    );
    assert.equal(missingGet.status, 404);
    assertApiErrorEnvelope(missingGet.body, 'TASK_NOT_FOUND');

    // PUT moves task to projectB and resets omitted optional fields while preserving createdAt
    const putRes = await requestJson<ApiSuccessResponse<Task>>(
      serverHandle.baseUrl,
      `/tasks/${created.id}`,
      {
        method: 'PUT',
        body: JSON.stringify({
          projectId: projectB.id,
          title: 'Moved and replaced task',
          dueDate: '2026-12-30',
        }),
      },
    );
    assert.equal(putRes.status, 200);
    assertTaskContract(putRes.body.data);
    assert.equal(putRes.body.data.projectId, projectB.id);
    assert.equal(putRes.body.data.projectName, projectB.name);
    assert.equal(putRes.body.data.description, '');
    assert.equal(putRes.body.data.assignee, '');
    assert.equal(putRes.body.data.status, 'todo');
    assert.equal(putRes.body.data.priority, 'medium');
    assert.equal(putRes.body.data.dueDate, '2026-12-30');
    assert.equal(putRes.body.data.createdAt, created.createdAt);

    // PATCH empty object or unknown keys -> 400
    const emptyPatch = await requestJson<ApiErrorResponse>(
      serverHandle.baseUrl,
      `/tasks/${created.id}`,
      {
        method: 'PATCH',
        body: JSON.stringify({ unknownField: 123 }),
      },
    );
    assert.equal(emptyPatch.status, 400);
    assertApiErrorEnvelope(emptyPatch.body, 'VALIDATION_ERROR');

    // PATCH moving to non-existent project -> 404 PROJECT_NOT_FOUND
    const badProjectPatch = await requestJson<ApiErrorResponse>(
      serverHandle.baseUrl,
      `/tasks/${created.id}`,
      {
        method: 'PATCH',
        body: JSON.stringify({ projectId: 99999 }),
      },
    );
    assert.equal(badProjectPatch.status, 404);
    assertApiErrorEnvelope(badProjectPatch.body, 'PROJECT_NOT_FOUND');

    // PATCH clears dueDate to null and updates status to 'done'
    const patchRes = await requestJson<ApiSuccessResponse<Task>>(
      serverHandle.baseUrl,
      `/tasks/${created.id}`,
      {
        method: 'PATCH',
        body: JSON.stringify({ status: 'done', dueDate: null }),
      },
    );
    assert.equal(patchRes.status, 200);
    assertTaskContract(patchRes.body.data);
    assert.equal(patchRes.body.data.status, 'done');
    assert.equal(formatTaskStatus(patchRes.body.data.status), 'Completed');
    assert.equal(patchRes.body.data.dueDate, null);

    // Verify parent project counts reflect the moved & completed task
    const refreshedProjectB = (
      await requestJson<ApiSuccessResponse<Project>>(
        serverHandle.baseUrl,
        `/projects/${projectB.id}`,
      )
    ).body.data;
    assert.equal(refreshedProjectB.taskCount, 3);
    assert.equal(refreshedProjectB.completedTaskCount, 1);

    // DELETE task and verify 404 afterward
    const delRes = await requestJson<ApiSuccessResponse<DeleteConfirmationPayload>>(
      serverHandle.baseUrl,
      `/tasks/${created.id}`,
      { method: 'DELETE' },
    );
    assert.equal(delRes.status, 200);
    assertApiSuccessEnvelope<DeleteConfirmationPayload>(delRes.body, {
      expectMessage: true,
    });
    assertDeleteConfirmationContract(delRes.body.data, created.id);

    const afterDeleteGet = await requestJson<ApiErrorResponse>(
      serverHandle.baseUrl,
      `/tasks/${created.id}`,
    );
    assert.equal(afterDeleteGet.status, 404);
    assertApiErrorEnvelope(afterDeleteGet.body, 'TASK_NOT_FOUND');
  });

  it('persists concurrent task creations and updates in PostgreSQL across Express server restarts', async () => {
    const emptyProj = (
      await requestJson<ApiSuccessResponse<Project>>(serverHandle.baseUrl, '/projects', {
        method: 'POST',
        body: JSON.stringify({ name: 'Concurrency & Restart Project' }),
      })
    ).body.data;

    // 1. Fire 4 concurrent POST /api/tasks requests targeting the new project
    const createPayloads = [
      { projectId: emptyProj.id, title: 'Concurrent Task 1', priority: 'low' },
      { projectId: emptyProj.id, title: 'Concurrent Task 2', priority: 'medium' },
      { projectId: emptyProj.id, title: 'Concurrent Task 3', priority: 'high' },
      { projectId: emptyProj.id, title: 'Concurrent Task 4', dueDate: '2026-12-31' },
    ];

    const createResponses = await Promise.all(
      createPayloads.map((payload) =>
        requestJson<ApiSuccessResponse<Task>>(serverHandle.baseUrl, '/tasks', {
          method: 'POST',
          body: JSON.stringify(payload),
        }),
      ),
    );

    const createdIds: number[] = [];
    for (const res of createResponses) {
      assert.equal(res.status, 201);
      assertTaskContract(res.body.data);
      createdIds.push(res.body.data.id);
    }

    // 2. Fire concurrent PATCH updates transitioning all 4 tasks to 'done'
    const patchResponses = await Promise.all(
      createdIds.map((id) =>
        requestJson<ApiSuccessResponse<Task>>(serverHandle.baseUrl, `/tasks/${id}`, {
          method: 'PATCH',
          body: JSON.stringify({ status: 'done' }),
        }),
      ),
    );

    for (const res of patchResponses) {
      assert.equal(res.status, 200);
      assert.equal(res.body.data.status, 'done');
    }

    // 3. Spin up a brand-new Express server instance (simulating full server restart)
    const restartedServer = await startEphemeralServer();
    try {
      const summaryAfterRestart = await requestJson<ApiSuccessResponse<TaskSummary>>(
        restartedServer.baseUrl,
        `/tasks/summary?projectId=${emptyProj.id}`,
      );
      assert.equal(summaryAfterRestart.status, 200);
      assert.deepEqual(summaryAfterRestart.body.data, {
        total: 4,
        todo: 0,
        inProgress: 0,
        inReview: 0,
        done: 4,
      });

      // Deleting the project while tasks remain -> 409; after deleting all 4 tasks -> 200
      const blockedDelete = await requestJson<ApiErrorResponse>(
        restartedServer.baseUrl,
        `/projects/${emptyProj.id}`,
        { method: 'DELETE' },
      );
      assert.equal(blockedDelete.status, 409);
      assertApiErrorEnvelope(blockedDelete.body, 'PROJECT_HAS_TASKS');

      await Promise.all(
        createdIds.map((id) =>
          requestJson<ApiSuccessResponse<DeleteConfirmationPayload>>(
            restartedServer.baseUrl,
            `/tasks/${id}`,
            { method: 'DELETE' },
          ),
        ),
      );

      const unblockedDelete = await requestJson<ApiSuccessResponse<DeleteConfirmationPayload>>(
        restartedServer.baseUrl,
        `/projects/${emptyProj.id}`,
        { method: 'DELETE' },
      );
      assert.equal(unblockedDelete.status, 200);
    } finally {
      await restartedServer.close();
    }
  });
});
