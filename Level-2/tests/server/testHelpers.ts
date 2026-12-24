import assert from 'node:assert/strict';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';

import {
  type ApiErrorResponse,
  type ApiSuccessResponse,
  type CollectionMeta,
  type DeleteConfirmationPayload,
  type HealthStatusPayload,
  isProjectStatus,
  isTaskPriority,
  isTaskStatus,
  isValidIsoDate,
  type Project,
  type Task,
  type TaskSummary,
} from '@ransora/shared';

import { resetAndSeedTestDatabase } from '../../server/db/seeds/seedInitialData.ts';
import { createApp, type CreateAppOptions } from '../../server/src/app.ts';
import {
  createDatabasePool,
  getPool,
  verifySafeTestDatabase,
} from '../../server/src/config/db.ts';
import { loadServerEnv } from '../../server/src/config/env.ts';

export interface EphemeralServerHandle {
  readonly baseUrl: string;
  close(): Promise<void>;
}

export interface DevDatabaseSnapshot {
  readonly projects_count: number;
  readonly tasks_count: number;
  readonly latest_project_update: string | null;
  readonly latest_task_update: string | null;
}

const ISO_TIMESTAMP_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

export function getTestEnv() {
  return loadServerEnv(process.env, { requireTestDatabase: true });
}

export async function startEphemeralServer(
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

export function createDevDbReadOnlyPool() {
  const env = getTestEnv();
  return createDatabasePool(env.databaseUrl, { max: 1 });
}

export async function captureDevDatabaseSnapshot(
  devPool: ReturnType<typeof createDatabasePool>,
): Promise<DevDatabaseSnapshot> {
  const result = await devPool.query<DevDatabaseSnapshot>(`
    SELECT
      (SELECT COUNT(*)::int FROM projects) AS projects_count,
      (SELECT COUNT(*)::int FROM tasks) AS tasks_count,
      (SELECT MAX(updated_at)::text FROM projects) AS latest_project_update,
      (SELECT MAX(updated_at)::text FROM tasks) AS latest_task_update;
  `);

  return (
    result.rows[0] ?? {
      projects_count: 0,
      tasks_count: 0,
      latest_project_update: null,
      latest_task_update: null,
    }
  );
}

export async function resetTestDatabaseWithSeed(): Promise<void> {
  const env = getTestEnv();
  await resetAndSeedTestDatabase(getPool(), {
    expectedTestDbName: env.testDbTarget?.databaseName ?? 'ransora_devtrace_test',
    devDbName: env.devDbTarget.databaseName,
    nodeEnv: 'test',
  });
}

/**
 * Empties all rows in the verified *_test database to test empty-database edge
 * cases safely. Refuses to run unless live current_database() passes check.
 */
export async function clearTestDatabaseTables(): Promise<void> {
  const env = getTestEnv();
  const pool = getPool();
  const client = await pool.connect();

  try {
    await verifySafeTestDatabase(client, {
      expectedTestDbName: env.testDbTarget?.databaseName ?? 'ransora_devtrace_test',
      devDbName: env.devDbTarget.databaseName,
      nodeEnv: 'test',
    });
    await client.query('TRUNCATE TABLE tasks, projects RESTART IDENTITY CASCADE;');
  } finally {
    client.release();
  }
}

export async function requestJson<T>(
  baseUrl: string,
  endpoint: string,
  init: RequestInit = {},
): Promise<{ status: number; headers: Headers; body: T }> {
  const headers = new Headers(init.headers);
  headers.set('Accept', 'application/json');
  if (init.body !== undefined && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  const response = await fetch(`${baseUrl}${endpoint}`, {
    ...init,
    headers,
  });
  const body = (await response.json()) as T;

  return {
    status: response.status,
    headers: response.headers,
    body,
  };
}

export function assertIsoTimestamp(value: unknown, fieldName: string): void {
  assert.equal(typeof value, 'string', `${fieldName} must be an ISO timestamp string.`);
  assert.equal(
    ISO_TIMESTAMP_PATTERN.test(value as string),
    true,
    `${fieldName} ("${String(value)}") must match UTC ISO-8601 format.`,
  );
}

export function assertApiSuccessEnvelope<TData, TMeta = undefined>(
  payload: unknown,
  options: { expectMeta?: boolean; expectMessage?: boolean } = {},
): asserts payload is ApiSuccessResponse<TData, TMeta> {
  assert.equal(typeof payload, 'object');
  assert.notEqual(payload, null);
  const candidate = payload as Record<string, unknown>;
  assert.equal(candidate.success, true);
  assert.equal('data' in candidate, true);

  if (options.expectMeta) {
    assert.equal(typeof candidate.meta, 'object');
    assert.notEqual(candidate.meta, null);
    assert.equal(typeof (candidate.meta as CollectionMeta).count, 'number');
  }

  if (options.expectMessage) {
    assert.equal(typeof candidate.message, 'string');
    assert.ok((candidate.message as string).length > 0);
  }
}

export function assertApiErrorEnvelope(
  payload: unknown,
  expectedCode?: string,
  options: { expectDetails?: boolean } = {},
): asserts payload is ApiErrorResponse {
  assert.equal(typeof payload, 'object');
  assert.notEqual(payload, null);
  const candidate = payload as Record<string, unknown>;
  assert.equal(candidate.success, false);
  assert.equal('data' in candidate, false);

  const errorObj = candidate.error as Record<string, unknown> | undefined;
  assert.equal(typeof errorObj, 'object');
  assert.notEqual(errorObj, null);
  assert.equal(typeof errorObj?.code, 'string');
  assert.equal(typeof errorObj?.message, 'string');
  assert.ok((errorObj?.message as string).length > 0);

  if (expectedCode !== undefined) {
    assert.equal(errorObj?.code, expectedCode);
  }

  if (options.expectDetails) {
    assert.equal(Array.isArray(errorObj?.details), true);
    assert.ok(((errorObj?.details as unknown[]) ?? []).length > 0);
  }
}

export function assertHealthPayloadContract(
  payload: unknown,
): asserts payload is HealthStatusPayload {
  assert.equal(typeof payload, 'object');
  assert.notEqual(payload, null);
  const candidate = payload as Record<string, unknown>;
  assert.equal(candidate.status, 'ok');
  assert.equal(candidate.service, 'Ransora DevTrace API');
  assert.equal(typeof candidate.environment, 'string');
  assert.equal(candidate.database, 'connected');
  assert.equal(typeof candidate.uptimeSeconds, 'number');
  assert.ok((candidate.uptimeSeconds as number) >= 0);
  assertIsoTimestamp(candidate.timestamp, 'health.timestamp');
}

export function assertProjectContract(
  payload: unknown,
): asserts payload is Project {
  assert.equal(typeof payload, 'object');
  assert.notEqual(payload, null);
  const p = payload as Record<string, unknown>;

  assert.equal(Number.isInteger(p.id) && (p.id as number) >= 1, true);
  assert.equal(typeof p.name, 'string');
  assert.equal(typeof p.description, 'string');
  assert.equal(isProjectStatus(p.status), true);
  assert.equal(Number.isInteger(p.taskCount) && (p.taskCount as number) >= 0, true);
  assert.equal(
    Number.isInteger(p.completedTaskCount) && (p.completedTaskCount as number) >= 0,
    true,
  );
  assert.ok((p.completedTaskCount as number) <= (p.taskCount as number));
  assertIsoTimestamp(p.createdAt, 'project.createdAt');
  assertIsoTimestamp(p.updatedAt, 'project.updatedAt');
}

export function assertTaskContract(payload: unknown): asserts payload is Task {
  assert.equal(typeof payload, 'object');
  assert.notEqual(payload, null);
  const t = payload as Record<string, unknown>;

  assert.equal(Number.isInteger(t.id) && (t.id as number) >= 1, true);
  assert.equal(Number.isInteger(t.projectId) && (t.projectId as number) >= 1, true);
  assert.equal(typeof t.projectName, 'string');
  assert.ok((t.projectName as string).length > 0);
  assert.equal(typeof t.title, 'string');
  assert.equal(typeof t.description, 'string');
  assert.equal(isTaskStatus(t.status), true);
  assert.equal(isTaskPriority(t.priority), true);
  assert.equal(typeof t.assignee, 'string');

  if (t.dueDate !== null) {
    assert.equal(typeof t.dueDate, 'string');
    assert.equal(isValidIsoDate(t.dueDate as string), true);
  }

  assertIsoTimestamp(t.createdAt, 'task.createdAt');
  assertIsoTimestamp(t.updatedAt, 'task.updatedAt');
}

export function assertTaskSummaryContract(
  payload: unknown,
): asserts payload is TaskSummary {
  assert.equal(typeof payload, 'object');
  assert.notEqual(payload, null);
  const s = payload as Record<string, unknown>;

  for (const key of ['total', 'todo', 'inProgress', 'inReview', 'done']) {
    assert.equal(Number.isInteger(s[key]) && (s[key] as number) >= 0, true);
  }

  assert.equal(
    (s.todo as number) +
      (s.inProgress as number) +
      (s.inReview as number) +
      (s.done as number),
    s.total as number,
  );
}

export function assertDeleteConfirmationContract(
  payload: unknown,
  expectedId: number,
): asserts payload is DeleteConfirmationPayload {
  assert.equal(typeof payload, 'object');
  assert.notEqual(payload, null);
  const d = payload as Record<string, unknown>;
  assert.equal(d.id, expectedId);
  assert.equal(d.deleted, true);
}
