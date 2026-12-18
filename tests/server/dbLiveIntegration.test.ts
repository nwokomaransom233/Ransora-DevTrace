import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';

import {
  BASELINE_PROJECTS,
  BASELINE_TASKS,
  resetAndSeedTestDatabase,
  seedInitialData,
} from '../../server/db/seeds/seedInitialData.ts';
import {
  checkDatabaseHealth,
  closePool,
  createDatabasePool,
  getPool,
} from '../../server/src/config/db.ts';
import { loadServerEnv } from '../../server/src/config/env.ts';

describe('Phase 2 — Live PostgreSQL 17 schema, constraints, DATE parser & dev/test isolation', () => {
  const env = loadServerEnv(process.env, { requireTestDatabase: true });
  const devPool = createDatabasePool(env.databaseUrl, { max: 2 });
  const previousNodeEnv = process.env.NODE_ENV;

  before(() => {
    process.env.NODE_ENV = 'test';
  });

  after(async () => {
    process.env.NODE_ENV = previousNodeEnv;
    await closePool();
    await devPool.end();
  });

  it('connects singleton getPool() strictly to ransora_devtrace_test when NODE_ENV=test', async () => {
    const testPool = getPool();
    const health = await checkDatabaseHealth(testPool);

    assert.equal(health.connected, true);
    assert.equal(health.databaseName, 'ransora_devtrace_test');
  });

  it('resets and seeds test DB safely while keeping ransora_devtrace completely isolated', async () => {
    const devBefore = await devPool.query<{
      projects_count: number;
      tasks_count: number;
      first_created_at: string;
    }>(`
      SELECT
        (SELECT COUNT(*)::int FROM projects) AS projects_count,
        (SELECT COUNT(*)::int FROM tasks) AS tasks_count,
        (SELECT MIN(created_at)::text FROM projects) AS first_created_at;
    `);

    const testPool = getPool();
    const resetSummary = await resetAndSeedTestDatabase(testPool, {
      expectedTestDbName: env.testDbTarget?.databaseName ?? 'ransora_devtrace_test',
      devDbName: env.devDbTarget.databaseName,
      nodeEnv: 'test',
    });

    assert.deepEqual(resetSummary, {
      projectsInserted: BASELINE_PROJECTS.length,
      projectsSkipped: 0,
      tasksInserted: BASELINE_TASKS.length,
      tasksSkipped: 0,
    });

    // Insert an extra test-only project and task in ransora_devtrace_test
    const extraProj = await testPool.query<{ id: number }>(
      `INSERT INTO projects (name, description, status)
       VALUES ($1, $2, $3)
       RETURNING id;`,
      ['Temp Isolation Check Project', 'Created inside test DB only', 'active'],
    );
    const extraProjectId = extraProj.rows[0]?.id;
    assert.equal(typeof extraProjectId, 'number');

    // Verify development database row counts and timestamps did NOT change
    const devAfter = await devPool.query<{
      projects_count: number;
      tasks_count: number;
      first_created_at: string;
    }>(`
      SELECT
        (SELECT COUNT(*)::int FROM projects) AS projects_count,
        (SELECT COUNT(*)::int FROM tasks) AS tasks_count,
        (SELECT MIN(created_at)::text FROM projects) AS first_created_at;
    `);

    assert.deepEqual(devAfter.rows[0], devBefore.rows[0]);

    // Cleanly restore baseline seed in test DB and verify repeatable second seed
    await resetAndSeedTestDatabase(testPool, {
      expectedTestDbName: env.testDbTarget?.databaseName ?? 'ransora_devtrace_test',
      devDbName: env.devDbTarget.databaseName,
      nodeEnv: 'test',
    });

    const repeatSeed = await seedInitialData(testPool);
    assert.deepEqual(repeatSeed, {
      projectsInserted: 0,
      projectsSkipped: BASELINE_PROJECTS.length,
      tasksInserted: 0,
      tasksSkipped: BASELINE_TASKS.length,
    });
  });

  it('returns DATE columns as exact YYYY-MM-DD strings via OID 1082 parser without timezone drift', async () => {
    const testPool = getPool();
    const result = await testPool.query<{ due_date: unknown }>(
      `SELECT due_date
       FROM tasks
       WHERE due_date = '2026-12-15'
       LIMIT 1;`,
    );

    const row = result.rows[0];
    assert.ok(row);
    assert.equal(typeof row.due_date, 'string');
    assert.equal(row.due_date, '2026-12-15');
  });

  it('enforces case-insensitive unique project names (23505) and FK ON DELETE RESTRICT (23503)', async () => {
    const testPool = getPool();

    // Case-insensitive duplicate project name must fail with PostgreSQL unique_violation 23505
    await assert.rejects(
      () =>
        testPool.query(
          `INSERT INTO projects (name, description, status)
           VALUES ($1, $2, $3);`,
          ['ransora devtrace', 'Lowercase duplicate test', 'active'],
        ),
      (err: unknown) =>
        typeof err === 'object' &&
        err !== null &&
        'code' in err &&
        err.code === '23505',
    );

    // Deleting a project that owns tasks must fail with foreign_key_violation 23503 (ON DELETE RESTRICT)
    await assert.rejects(
      () =>
        testPool.query(
          'DELETE FROM projects WHERE LOWER(name) = LOWER($1);',
          ['Ransora DevTrace'],
        ),
      (err: unknown) =>
        typeof err === 'object' &&
        err !== null &&
        'code' in err &&
        err.code === '23503',
    );
  });
});
