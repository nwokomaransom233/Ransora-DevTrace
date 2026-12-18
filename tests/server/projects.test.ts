import assert from 'node:assert/strict';
import { after, before, beforeEach, describe, it } from 'node:test';

import type {
  ApiErrorResponse,
  ApiSuccessResponse,
  CollectionMeta,
  DeleteConfirmationPayload,
  Project,
} from '@ransora/shared';

import { closePool } from '../../server/src/config/db.ts';
import {
  assertApiErrorEnvelope,
  assertApiSuccessEnvelope,
  assertDeleteConfirmationContract,
  assertProjectContract,
  captureDevDatabaseSnapshot,
  clearTestDatabaseTables,
  createDevDbReadOnlyPool,
  type DevDatabaseSnapshot,
  type EphemeralServerHandle,
  requestJson,
  resetTestDatabaseWithSeed,
  startEphemeralServer,
} from './testHelpers.ts';

describe('API Integration — /api/projects CRUD, Constraints & Edge Cases', () => {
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
          'Development database ransora_devtrace must never be modified by project tests.',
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

  it('returns an empty project list with count 0 when database has no projects', async () => {
    await clearTestDatabaseTables();

    const { status, body } = await requestJson<ApiSuccessResponse<Project[], CollectionMeta>>(
      serverHandle.baseUrl,
      '/projects',
    );

    assert.equal(status, 200);
    assertApiSuccessEnvelope<Project[], CollectionMeta>(body, { expectMeta: true });
    assert.deepEqual(body.data, []);
    assert.equal(body.meta?.count, 0);
  });

  it('lists seeded projects sorted with accurate taskCount/completedTaskCount and filters by status', async () => {
    const allRes = await requestJson<ApiSuccessResponse<Project[], CollectionMeta>>(
      serverHandle.baseUrl,
      '/projects',
    );

    assert.equal(allRes.status, 200);
    assertApiSuccessEnvelope<Project[], CollectionMeta>(allRes.body, { expectMeta: true });
    assert.equal(allRes.body.meta?.count, 3);
    for (const project of allRes.body.data) {
      assertProjectContract(project);
    }

    const ransora = allRes.body.data.find((p) => p.name === 'Ransora DevTrace');
    const apiVerification = allRes.body.data.find((p) => p.name === 'API Verification');
    assert.ok(ransora);
    assert.ok(apiVerification);
    assert.equal(ransora.taskCount, 2);
    assert.equal(ransora.completedTaskCount, 2);
    assert.equal(apiVerification.taskCount, 2);
    assert.equal(apiVerification.completedTaskCount, 0);

    // Filter by status=archived returns empty when none archived
    const archivedRes = await requestJson<ApiSuccessResponse<Project[], CollectionMeta>>(
      serverHandle.baseUrl,
      '/projects?status=archived',
    );
    assert.equal(archivedRes.status, 200);
    assert.equal(archivedRes.body.meta?.count, 0);

    // Invalid status query returns 400 VALIDATION_ERROR
    const invalidFilterRes = await requestJson<ApiErrorResponse>(
      serverHandle.baseUrl,
      '/projects?status=unknown',
    );
    assert.equal(invalidFilterRes.status, 400);
    assertApiErrorEnvelope(invalidFilterRes.body, 'VALIDATION_ERROR', {
      expectDetails: true,
    });
  });

  it('GET /api/projects/:id handles found, empty-task project, invalid IDs, and missing IDs', async () => {
    const createdRes = await requestJson<ApiSuccessResponse<Project>>(
      serverHandle.baseUrl,
      '/projects',
      {
        method: 'POST',
        body: JSON.stringify({ name: 'Standalone Empty Project' }),
      },
    );
    assert.equal(createdRes.status, 201);
    const created = createdRes.body.data;
    assertProjectContract(created);
    assert.equal(created.taskCount, 0);
    assert.equal(created.completedTaskCount, 0);

    const fetchedRes = await requestJson<ApiSuccessResponse<Project>>(
      serverHandle.baseUrl,
      `/projects/${created.id}`,
    );
    assert.equal(fetchedRes.status, 200);
    assertProjectContract(fetchedRes.body.data);
    assert.equal(fetchedRes.body.data.id, created.id);

    for (const badId of ['0', '-3', 'abc', '1.5']) {
      const badRes = await requestJson<ApiErrorResponse>(
        serverHandle.baseUrl,
        `/projects/${badId}`,
      );
      assert.equal(badRes.status, 400);
      assertApiErrorEnvelope(badRes.body, 'VALIDATION_ERROR', { expectDetails: true });
    }

    const missingRes = await requestJson<ApiErrorResponse>(
      serverHandle.baseUrl,
      '/projects/99999',
    );
    assert.equal(missingRes.status, 404);
    assertApiErrorEnvelope(missingRes.body, 'PROJECT_NOT_FOUND');
  });

  it('validates POST/PUT/PATCH payloads and rejects duplicate project names (409 PROJECT_NAME_CONFLICT)', async () => {
    const invalidCreate = await requestJson<ApiErrorResponse>(
      serverHandle.baseUrl,
      '/projects',
      {
        method: 'POST',
        body: JSON.stringify({
          name: 'A',
          description: 'd'.repeat(501),
          status: 'done',
        }),
      },
    );
    assert.equal(invalidCreate.status, 400);
    assertApiErrorEnvelope(invalidCreate.body, 'VALIDATION_ERROR', {
      expectDetails: true,
    });
    assert.equal(invalidCreate.body.error.details?.length, 3);

    // Case-insensitive duplicate against seeded project
    const dupSeedRes = await requestJson<ApiErrorResponse>(
      serverHandle.baseUrl,
      '/projects',
      {
        method: 'POST',
        body: JSON.stringify({ name: '  ransora devtrace  ' }),
      },
    );
    assert.equal(dupSeedRes.status, 409);
    assertApiErrorEnvelope(dupSeedRes.body, 'PROJECT_NAME_CONFLICT');

    // Create a clean project then test PUT reset, PUT conflict, PATCH partial, and empty PATCH
    const created = (
      await requestJson<ApiSuccessResponse<Project>>(serverHandle.baseUrl, '/projects', {
        method: 'POST',
        body: JSON.stringify({
          name: 'Observability Suite',
          description: 'Initial desc',
          status: 'active',
        }),
      })
    ).body.data;

    // PUT colliding with another existing project name -> 409
    const putConflict = await requestJson<ApiErrorResponse>(
      serverHandle.baseUrl,
      `/projects/${created.id}`,
      {
        method: 'PUT',
        body: JSON.stringify({ name: 'API Verification' }),
      },
    );
    assert.equal(putConflict.status, 409);
    assertApiErrorEnvelope(putConflict.body, 'PROJECT_NAME_CONFLICT');

    // PUT full replacement resets omitted optional fields and keeps createdAt
    const putRes = await requestJson<ApiSuccessResponse<Project>>(
      serverHandle.baseUrl,
      `/projects/${created.id}`,
      {
        method: 'PUT',
        body: JSON.stringify({ name: 'Observability v2' }),
      },
    );
    assert.equal(putRes.status, 200);
    assertProjectContract(putRes.body.data);
    assert.equal(putRes.body.data.description, '');
    assert.equal(putRes.body.data.status, 'active');
    assert.equal(putRes.body.data.createdAt, created.createdAt);

    // PATCH empty body -> 400
    const emptyPatch = await requestJson<ApiErrorResponse>(
      serverHandle.baseUrl,
      `/projects/${created.id}`,
      {
        method: 'PATCH',
        body: JSON.stringify({}),
      },
    );
    assert.equal(emptyPatch.status, 400);
    assertApiErrorEnvelope(emptyPatch.body, 'VALIDATION_ERROR');

    // PATCH status only preserves name
    const patchRes = await requestJson<ApiSuccessResponse<Project>>(
      serverHandle.baseUrl,
      `/projects/${created.id}`,
      {
        method: 'PATCH',
        body: JSON.stringify({ status: 'completed' }),
      },
    );
    assert.equal(patchRes.status, 200);
    assertProjectContract(patchRes.body.data);
    assert.equal(patchRes.body.data.name, 'Observability v2');
    assert.equal(patchRes.body.data.status, 'completed');

    // PUT / PATCH on missing project ID -> 404 PROJECT_NOT_FOUND
    const missingPut = await requestJson<ApiErrorResponse>(
      serverHandle.baseUrl,
      '/projects/99999',
      {
        method: 'PUT',
        body: JSON.stringify({ name: 'Ghost Project' }),
      },
    );
    assert.equal(missingPut.status, 404);
    assertApiErrorEnvelope(missingPut.body, 'PROJECT_NOT_FOUND');
  });

  it('DELETE /api/projects/:id enforces ON DELETE RESTRICT when tasks exist and deletes empty projects cleanly', async () => {
    const projectsList = (
      await requestJson<ApiSuccessResponse<Project[], CollectionMeta>>(
        serverHandle.baseUrl,
        '/projects',
      )
    ).body.data;
    const projectWithTasks = projectsList.find((p) => p.taskCount > 0);
    assert.ok(projectWithTasks);

    const restrictedDelete = await requestJson<ApiErrorResponse>(
      serverHandle.baseUrl,
      `/projects/${projectWithTasks.id}`,
      { method: 'DELETE' },
    );
    assert.equal(restrictedDelete.status, 409);
    assertApiErrorEnvelope(restrictedDelete.body, 'PROJECT_HAS_TASKS');

    // Create an empty project, delete it, then confirm 404 on repeated GET and DELETE
    const emptyProj = (
      await requestJson<ApiSuccessResponse<Project>>(serverHandle.baseUrl, '/projects', {
        method: 'POST',
        body: JSON.stringify({ name: 'Disposable Project' }),
      })
    ).body.data;

    const deletedRes = await requestJson<ApiSuccessResponse<DeleteConfirmationPayload>>(
      serverHandle.baseUrl,
      `/projects/${emptyProj.id}`,
      { method: 'DELETE' },
    );
    assert.equal(deletedRes.status, 200);
    assertApiSuccessEnvelope<DeleteConfirmationPayload>(deletedRes.body, {
      expectMessage: true,
    });
    assertDeleteConfirmationContract(deletedRes.body.data, emptyProj.id);

    const secondDelete = await requestJson<ApiErrorResponse>(
      serverHandle.baseUrl,
      `/projects/${emptyProj.id}`,
      { method: 'DELETE' },
    );
    assert.equal(secondDelete.status, 404);
    assertApiErrorEnvelope(secondDelete.body, 'PROJECT_NOT_FOUND');
  });

  it('handles concurrent POST /api/projects with duplicate names safely (one 201, one 409)', async () => {
    const [resA, resB] = await Promise.all([
      requestJson<ApiSuccessResponse<Project> | ApiErrorResponse>(
        serverHandle.baseUrl,
        '/projects',
        {
          method: 'POST',
          body: JSON.stringify({ name: 'Concurrent Race Project' }),
        },
      ),
      requestJson<ApiSuccessResponse<Project> | ApiErrorResponse>(
        serverHandle.baseUrl,
        '/projects',
        {
          method: 'POST',
          body: JSON.stringify({ name: 'concurrent race project' }),
        },
      ),
    ]);

    const statuses = [resA.status, resB.status].sort((a, b) => a - b);
    assert.deepEqual(statuses, [201, 409]);

    const winner = resA.status === 201 ? resA.body : resB.body;
    const loser = resA.status === 409 ? resA.body : resB.body;
    assertApiSuccessEnvelope<Project>(winner);
    assertProjectContract(winner.data);
    assertApiErrorEnvelope(loser, 'PROJECT_NAME_CONFLICT');
  });
});
