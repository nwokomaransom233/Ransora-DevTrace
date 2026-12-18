import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';

import type { ApiErrorResponse, ApiSuccessResponse, HealthStatusPayload } from '@ransora/shared';

import { closePool, type Queryable } from '../../server/src/config/db.ts';
import {
  assertApiErrorEnvelope,
  assertApiSuccessEnvelope,
  assertHealthPayloadContract,
  captureDevDatabaseSnapshot,
  createDevDbReadOnlyPool,
  type DevDatabaseSnapshot,
  type EphemeralServerHandle,
  requestJson,
  startEphemeralServer,
} from './testHelpers.ts';

describe('API Integration — Health, Security Headers, CORS & Global Error Pipeline', () => {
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

  after(async () => {
    try {
      if (devPool && devSnapshotBefore) {
        const devSnapshotAfter = await captureDevDatabaseSnapshot(devPool);
        assert.deepEqual(
          devSnapshotAfter,
          devSnapshotBefore,
          'Development database ransora_devtrace must never be modified by health tests.',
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

  it('GET /api/health returns valid HealthStatusPayload contract, Helmet headers, and allowed CORS origin', async () => {
    const { status, headers, body } = await requestJson<
      ApiSuccessResponse<HealthStatusPayload>
    >(serverHandle.baseUrl, '/health', {
      headers: { Origin: 'http://localhost:5173' },
    });

    assert.equal(status, 200);
    assert.equal(headers.get('x-content-type-options'), 'nosniff');
    assert.equal(headers.get('x-powered-by'), null);
    assert.equal(headers.get('access-control-allow-origin'), 'http://localhost:5173');

    assertApiSuccessEnvelope<HealthStatusPayload>(body);
    assertHealthPayloadContract(body.data);
  });

  it('withholds CORS Access-Control-Allow-Origin for untrusted origins', async () => {
    const { status, headers } = await requestJson<ApiSuccessResponse<HealthStatusPayload>>(
      serverHandle.baseUrl,
      '/health',
      {
        headers: { Origin: 'https://untrusted.example.com' },
      },
    );

    assert.equal(status, 200);
    assert.equal(headers.get('access-control-allow-origin'), null);
  });

  it('returns 503 DATABASE_UNAVAILABLE on /api/health when PostgreSQL connectivity fails', async () => {
    const degradedHandle = await startEphemeralServer({
      checkDbHealth: async () => ({
        connected: false,
        latencyMs: 2.1,
        errorCode: 'ECONNREFUSED',
      }),
    });

    try {
      const { status, body } = await requestJson<ApiErrorResponse>(
        degradedHandle.baseUrl,
        '/health',
      );
      assert.equal(status, 503);
      assertApiErrorEnvelope(body, 'DATABASE_UNAVAILABLE');
      assert.equal(JSON.stringify(body).includes('postgresql://'), false);
    } finally {
      await degradedHandle.close();
    }
  });

  it('maps PostgreSQL connection failures in resource routes to 503 without leaking stack traces or SQL', async () => {
    const failingQueryable: Queryable = {
      query: async () => {
        const pgConnErr = new Error(
          'connect ECONNREFUSED 127.0.0.1:5432 password=secret',
        ) as Error & { code?: string };
        pgConnErr.code = 'ECONNREFUSED';
        throw pgConnErr;
      },
    };

    const outageHandle = await startEphemeralServer({
      resolveQueryable: () => failingQueryable,
    });

    try {
      const { status, body } = await requestJson<ApiErrorResponse>(
        outageHandle.baseUrl,
        '/tasks',
      );
      assert.equal(status, 503);
      assertApiErrorEnvelope(body, 'DATABASE_UNAVAILABLE');
      const serialized = JSON.stringify(body);
      assert.equal(serialized.includes('secret'), false);
      assert.equal(serialized.includes('SELECT'), false);
      assert.equal(serialized.includes('stack'), false);
    } finally {
      await outageHandle.close();
    }
  });

  it('maps unexpected internal exceptions to 500 INTERNAL_SERVER_ERROR without leaking error details', async () => {
    const brokenRepoServer = await startEphemeralServer({
      resolveQueryable: () => ({
        query: async () => {
          throw new Error('Internal driver crash with sensitive path C:\\secret');
        },
      }),
    });

    try {
      const { status, body } = await requestJson<ApiErrorResponse>(
        brokenRepoServer.baseUrl,
        '/projects',
      );
      assert.equal(status, 500);
      assertApiErrorEnvelope(body, 'INTERNAL_SERVER_ERROR');
      const serialized = JSON.stringify(body);
      assert.equal(serialized.includes('sensitive path'), false);
    } finally {
      await brokenRepoServer.close();
    }
  });

  it('handles unmatched routes (404), malformed JSON (400 INVALID_JSON), and >100kb bodies (413 PAYLOAD_TOO_LARGE)', async () => {
    const notFound = await requestJson<ApiErrorResponse>(
      serverHandle.baseUrl,
      '/unknown-endpoint',
    );
    assert.equal(notFound.status, 404);
    assertApiErrorEnvelope(notFound.body, 'NOT_FOUND');

    const badJson = await requestJson<ApiErrorResponse>(serverHandle.baseUrl, '/tasks', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{"title": "Broken JSON"',
    });
    assert.equal(badJson.status, 400);
    assertApiErrorEnvelope(badJson.body, 'INVALID_JSON');

    const oversized = await requestJson<ApiErrorResponse>(serverHandle.baseUrl, '/tasks', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        projectId: 1,
        title: 'Payload limit boundary test',
        description: 'a'.repeat(110_000),
      }),
    });
    assert.equal(oversized.status, 413);
    assertApiErrorEnvelope(oversized.body, 'PAYLOAD_TOO_LARGE');
  });
});
