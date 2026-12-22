import assert from 'node:assert/strict';

import type pg from 'pg';

import {
  getDefaultMigrationsDirectory,
  runMigrations,
} from '../../../server/db/migrate.ts';
import {
  closePool,
  createDatabasePool,
  verifySafeTestDatabase,
} from '../../../server/src/config/db.ts';
import {
  LEVEL3_DEV_DATABASE_NAME,
  LEVEL3_TEST_DATABASE_NAME,
  loadServerEnv,
  loadWorkspaceEnvFile,
} from '../../../server/src/config/env.ts';
import {
  closePrismaClient,
  createPrismaClientFromPool,
} from '../../../server/src/config/prisma.ts';
import type { PrismaClient } from '../../../server/src/generated/prisma/client.ts';

export interface DevDatabaseSnapshot {
  readonly users: number;
  readonly refreshTokens: number;
  readonly projects: number;
  readonly projectMembers: number;
  readonly tasks: number;
  readonly notifications: number;
}

export interface TestDatabaseContext {
  readonly devUrl: string;
  readonly testUrl: string;
  readonly testPool: pg.Pool;
  readonly prisma: PrismaClient;
}

/**
 * Ensures the active Node test process runs strictly in `NODE_ENV=test` with
 * verified distinct Level 3 databases (`ransora_devtrace_l3` / `ransora_devtrace_l3_test`).
 */
export async function setupVerifiedTestDbContext(): Promise<TestDatabaseContext> {
  loadWorkspaceEnvFile();
  process.env.NODE_ENV = 'test';

  const env = loadServerEnv(process.env, { requireTestDatabase: true });
  if (!env.testDatabaseUrl || !env.testDbTarget) {
    throw new Error('TEST_DATABASE_URL is required for Phase 2 database tests.');
  }

  assert.equal(env.devDbTarget.databaseName, LEVEL3_DEV_DATABASE_NAME);
  assert.equal(env.testDbTarget.databaseName, LEVEL3_TEST_DATABASE_NAME);

  const testPool = createDatabasePool(env.testDatabaseUrl, { max: 4 });
  const liveDbName = await verifySafeTestDatabase(testPool, {
    nodeEnv: 'test',
    expectedTestDbName: LEVEL3_TEST_DATABASE_NAME,
    devDbName: LEVEL3_DEV_DATABASE_NAME,
  });
  assert.equal(liveDbName, LEVEL3_TEST_DATABASE_NAME);

  await runMigrations(testPool, getDefaultMigrationsDirectory(), {
    expectedDatabaseName: LEVEL3_TEST_DATABASE_NAME,
  });

  const prisma = createPrismaClientFromPool(testPool);

  return {
    devUrl: env.databaseUrl,
    testUrl: env.testDatabaseUrl,
    testPool,
    prisma,
  };
}

export async function teardownTestDbContext(ctx: TestDatabaseContext): Promise<void> {
  await ctx.prisma.$disconnect();
  await ctx.testPool.end();
  await closePrismaClient();
  await closePool();
}

/**
 * Executes TRUNCATE ... RESTART IDENTITY CASCADE strictly after verifying via
 * live `SELECT current_database()` that the connection targets `ransora_devtrace_l3_test`.
 */
export async function resetVerifiedTestDatabaseTables(testPool: pg.Pool): Promise<void> {
  const client = await testPool.connect();
  try {
    await verifySafeTestDatabase(client, {
      nodeEnv: 'test',
      expectedTestDbName: LEVEL3_TEST_DATABASE_NAME,
      devDbName: LEVEL3_DEV_DATABASE_NAME,
    });
    await client.query(
      'TRUNCATE TABLE notifications, tasks, project_members, projects, refresh_tokens, users RESTART IDENTITY CASCADE;',
    );
  } finally {
    client.release();
  }
}

/**
 * Read-only snapshot helper proving `ransora_devtrace_l3` remains untouched
 * across every automated test suite.
 */
export async function readDevDatabaseSnapshot(
  devUrl: string,
): Promise<DevDatabaseSnapshot> {
  const devPool = createDatabasePool(devUrl, { max: 1 });
  try {
    const dbCheck = await devPool.query<{ current_db: string }>(
      'SELECT current_database() AS current_db;',
    );
    assert.equal(dbCheck.rows[0]?.current_db, LEVEL3_DEV_DATABASE_NAME);

    const counts = await devPool.query<{
      users: number;
      refresh_tokens: number;
      projects: number;
      project_members: number;
      tasks: number;
      notifications: number;
    }>(
      `SELECT
         (SELECT COUNT(*)::int FROM users) AS users,
         (SELECT COUNT(*)::int FROM refresh_tokens) AS refresh_tokens,
         (SELECT COUNT(*)::int FROM projects) AS projects,
         (SELECT COUNT(*)::int FROM project_members) AS project_members,
         (SELECT COUNT(*)::int FROM tasks) AS tasks,
         (SELECT COUNT(*)::int FROM notifications) AS notifications;`,
    );

    const row = counts.rows[0];
    assert.ok(row);

    return {
      users: row.users,
      refreshTokens: row.refresh_tokens,
      projects: row.projects,
      projectMembers: row.project_members,
      tasks: row.tasks,
      notifications: row.notifications,
    };
  } finally {
    await devPool.end();
  }
}
