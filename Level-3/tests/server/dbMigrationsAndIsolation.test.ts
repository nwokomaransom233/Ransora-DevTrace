import assert from 'node:assert/strict';
import { copyFile, mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';

import {
  computeNormalizedSqlChecksum,
  getDefaultDownMigrationsDirectory,
  getDefaultMigrationsDirectory,
  MIGRATION_ADVISORY_LOCK_ID,
  MigrationIntegrityError,
  type MigrationPool,
  runDownMigrationsForTest,
  runMigrations,
} from '../../server/db/migrate.ts';
import {
  BASELINE_NOTIFICATIONS,
  BASELINE_PROJECTS,
  BASELINE_TASKS,
  BASELINE_USERS,
  seedBaselineDataWithClient,
  seedDevelopmentDatabase,
} from '../../server/db/seeds/seedInitialData.ts';
import { checkDatabaseHealth } from '../../server/src/config/db.ts';
import {
  DatabaseSafetyError,
  LEVEL3_TEST_DATABASE_NAME,
} from '../../server/src/config/env.ts';
import { hashPassword, verifyPassword } from '../../server/src/security/passwordHash.ts';
import {
  type DevDatabaseSnapshot,
  readDevDatabaseSnapshot,
  resetVerifiedTestDatabaseTables,
  setupVerifiedTestDbContext,
  teardownTestDbContext,
  type TestDatabaseContext,
} from './helpers/testDbHarness.ts';

void describe('Phase 2 DB Integration — Migrations, Checksums, Advisory Locks, Seed Idempotency & Isolation', () => {
  let ctx: TestDatabaseContext;
  let initialDevSnapshot: DevDatabaseSnapshot;

  before(async () => {
    ctx = await setupVerifiedTestDbContext();
    initialDevSnapshot = await readDevDatabaseSnapshot(ctx.devUrl);
  });

  after(async () => {
    try {
      // Always restore clean schema 001..006 on ransora_devtrace_l3_test before exit
      await runMigrations(ctx.testPool, getDefaultMigrationsDirectory(), {
        expectedDatabaseName: LEVEL3_TEST_DATABASE_NAME,
      });
      await resetVerifiedTestDatabaseTables(ctx.testPool);
      const afterDevSnapshot = await readDevDatabaseSnapshot(ctx.devUrl);
      assert.deepEqual(afterDevSnapshot, initialDevSnapshot);
    } finally {
      await teardownTestDbContext(ctx);
    }
  });

  void it('executes down-migrations then fresh forward migrations 001..006 with tracking & safe idempotent re-run on ransora_devtrace_l3_test', async () => {
    const downResult = await runDownMigrationsForTest(
      ctx.testPool,
      { nodeEnv: 'test' },
      getDefaultDownMigrationsDirectory(),
      { dropMigrationTracking: true },
    );
    assert.deepEqual(downResult, [
      '006_drop_super_admin_role.sql',
      '005_drop_notifications.sql',
      '004_drop_tasks.sql',
      '003_drop_projects_and_members.sql',
      '002_drop_refresh_tokens.sql',
      '001_drop_users.sql',
    ]);

    const unmigratedHealth = await checkDatabaseHealth(ctx.testPool);
    assert.equal(unmigratedHealth.connected, true);
    assert.equal(unmigratedHealth.schemaReady, false);
    assert.equal(unmigratedHealth.errorCode, 'SCHEMA_NOT_READY');

    // Apply only 001..005 (missing 006_add_super_admin_role.sql) -> readiness MUST remain false
    const partialDir = await mkdtemp(path.join(os.tmpdir(), 'devtrace-l3-partial-005-'));
    try {
      const migrationsDir = getDefaultMigrationsDirectory();
      for (const file of [
        '001_create_users.sql',
        '002_create_refresh_tokens.sql',
        '003_create_projects_and_members.sql',
        '004_create_tasks.sql',
        '005_create_notifications.sql',
      ]) {
        await copyFile(path.join(migrationsDir, file), path.join(partialDir, file));
      }

      const partialRun = await runMigrations(ctx.testPool, partialDir, {
        expectedDatabaseName: LEVEL3_TEST_DATABASE_NAME,
      });
      assert.equal(partialRun.applied.length, 5);

      const partialHealth = await checkDatabaseHealth(ctx.testPool);
      assert.equal(partialHealth.connected, true);
      assert.equal(partialHealth.schemaReady, false);
      assert.equal(partialHealth.errorCode, 'SCHEMA_NOT_READY');
    } finally {
      await rm(partialDir, { recursive: true, force: true });
    }

    const firstRun = await runMigrations(ctx.testPool, getDefaultMigrationsDirectory(), {
      expectedDatabaseName: LEVEL3_TEST_DATABASE_NAME,
    });
    assert.equal(firstRun.databaseName, LEVEL3_TEST_DATABASE_NAME);

    const migratedHealth = await checkDatabaseHealth(ctx.testPool);
    assert.equal(migratedHealth.connected, true);
    assert.equal(migratedHealth.schemaReady, true);
    assert.deepEqual(firstRun.applied, ['006_add_super_admin_role.sql']);
    assert.deepEqual(firstRun.skipped, [
      '001_create_users.sql',
      '002_create_refresh_tokens.sql',
      '003_create_projects_and_members.sql',
      '004_create_tasks.sql',
      '005_create_notifications.sql',
    ]);

    // Missing migration tracking record (even when all 7 tables exist) -> SCHEMA_NOT_READY
    const deletedRow = await ctx.testPool.query<{ filename: string; checksum: string }>(
      "DELETE FROM schema_migrations WHERE filename = '006_add_super_admin_role.sql' RETURNING filename, checksum;",
    );
    assert.equal(deletedRow.rows.length, 1);
    const missingRecordHealth = await checkDatabaseHealth(ctx.testPool);
    assert.equal(missingRecordHealth.connected, true);
    assert.equal(missingRecordHealth.schemaReady, false);
    assert.equal(missingRecordHealth.errorCode, 'SCHEMA_NOT_READY');
    await ctx.testPool.query(
      'INSERT INTO schema_migrations (filename, checksum) VALUES ($1, $2);',
      [deletedRow.rows[0]?.filename, deletedRow.rows[0]?.checksum],
    );

    // Missing required application table (even when 6 tracking rows exist) -> SCHEMA_NOT_READY
    const client = await ctx.testPool.connect();
    try {
      await client.query('DROP TABLE notifications;');
      const missingTableHealth = await checkDatabaseHealth(ctx.testPool);
      assert.equal(missingTableHealth.connected, true);
      assert.equal(missingTableHealth.schemaReady, false);
      assert.equal(missingTableHealth.errorCode, 'SCHEMA_NOT_READY');
    } finally {
      client.release();
    }
    await runDownMigrationsForTest(
      ctx.testPool,
      { nodeEnv: 'test' },
      getDefaultDownMigrationsDirectory(),
      { dropMigrationTracking: true },
    );
    const restoredRun = await runMigrations(
      ctx.testPool,
      getDefaultMigrationsDirectory(),
      { expectedDatabaseName: LEVEL3_TEST_DATABASE_NAME },
    );
    assert.equal(restoredRun.applied.length, 6);
    assert.equal((await checkDatabaseHealth(ctx.testPool)).schemaReady, true);

    const trackingRows = await ctx.testPool.query<{ filename: string; checksum: string }>(
      'SELECT filename, checksum FROM schema_migrations ORDER BY filename ASC;',
    );
    assert.equal(trackingRows.rows.length, 6);
    for (const row of trackingRows.rows) {
      assert.match(row.checksum, /^[0-9a-f]{64}$/);
    }

    const secondRun = await runMigrations(ctx.testPool, getDefaultMigrationsDirectory(), {
      expectedDatabaseName: LEVEL3_TEST_DATABASE_NAME,
    });
    assert.deepEqual(secondRun.applied, []);
    assert.deepEqual(secondRun.skipped, restoredRun.applied);
  });

  void it('aborts with MigrationIntegrityError when historical migration checksum mismatches or file is missing', async () => {
    const tempDir = await mkdtemp(path.join(os.tmpdir(), 'devtrace-l3-checksum-'));
    try {
      const migrationsDir = getDefaultMigrationsDirectory();
      const files = [
        '001_create_users.sql',
        '002_create_refresh_tokens.sql',
        '003_create_projects_and_members.sql',
        '004_create_tasks.sql',
        '005_create_notifications.sql',
        '006_add_super_admin_role.sql',
      ];
      for (const file of files) {
        await copyFile(path.join(migrationsDir, file), path.join(tempDir, file));
      }

      // Mutate historical file 001 -> checksum verification must fail hard
      await writeFile(
        path.join(tempDir, '001_create_users.sql'),
        '-- tampered migration SQL\nCREATE TABLE users (id INT PRIMARY KEY);\n',
        'utf8',
      );
      await writeFile(
        path.join(tempDir, '007_never_applied.sql'),
        'CREATE TABLE should_never_exist (id INT PRIMARY KEY);\n',
        'utf8',
      );

      await assert.rejects(
        () =>
          runMigrations(ctx.testPool, tempDir, {
            expectedDatabaseName: LEVEL3_TEST_DATABASE_NAME,
          }),
        MigrationIntegrityError,
      );

      const existsCheck = await ctx.testPool.query<{ exists: boolean }>(
        "SELECT EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'should_never_exist') AS exists;",
      );
      assert.equal(existsCheck.rows[0]?.exists, false);

      // Missing historical file check
      await rm(path.join(tempDir, '005_create_notifications.sql'));
      await assert.rejects(
        () =>
          runMigrations(ctx.testPool, tempDir, {
            expectedDatabaseName: LEVEL3_TEST_DATABASE_NAME,
          }),
        MigrationIntegrityError,
      );
    } finally {
      await rm(tempDir, { recursive: true, force: true });
    }
  });

  void it('rolls back failed pending DDL migration atomically without partial table or tracking row, and normalizes CRLF checksums', async () => {
    assert.equal(
      computeNormalizedSqlChecksum('SELECT 1;\r\nSELECT 2;\r\n'),
      computeNormalizedSqlChecksum('SELECT 1;\nSELECT 2;\n'),
    );

    const tempDir = await mkdtemp(path.join(os.tmpdir(), 'devtrace-l3-rollback-'));
    try {
      const migrationsDir = getDefaultMigrationsDirectory();
      for (const file of [
        '001_create_users.sql',
        '002_create_refresh_tokens.sql',
        '003_create_projects_and_members.sql',
        '004_create_tasks.sql',
        '005_create_notifications.sql',
        '006_add_super_admin_role.sql',
      ]) {
        await copyFile(path.join(migrationsDir, file), path.join(tempDir, file));
      }

      // Valid DDL followed by invalid SQL inside the same migration file
      await writeFile(
        path.join(tempDir, '007_broken_partial.sql'),
        'CREATE TABLE rollback_probe_temp (id INT PRIMARY KEY);\nCREATE TABLE broken_ddl_syntax;',
        'utf8',
      );

      await assert.rejects(
        () =>
          runMigrations(ctx.testPool, tempDir, {
            expectedDatabaseName: LEVEL3_TEST_DATABASE_NAME,
          }),
        /syntax error/,
      );

      const probeTable = await ctx.testPool.query<{ exists: boolean }>(
        "SELECT EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'rollback_probe_temp') AS exists;",
      );
      assert.equal(probeTable.rows[0]?.exists, false);

      const recorded = await ctx.testPool.query<{ exists: boolean }>(
        "SELECT EXISTS (SELECT 1 FROM schema_migrations WHERE filename = '007_broken_partial.sql') AS exists;",
      );
      assert.equal(recorded.rows[0]?.exists, false);
    } finally {
      await rm(tempDir, { recursive: true, force: true });
    }
  });

  void it('serializes migration execution using session-level PostgreSQL advisory lock on the same connection and releases it cleanly', async () => {
    const holderClient = await ctx.testPool.connect();
    const probeClient = await ctx.testPool.connect();

    try {
      await holderClient.query('SELECT pg_advisory_lock($1);', [
        MIGRATION_ADVISORY_LOCK_ID,
      ]);

      // Another connection must observe the lock is currently held
      const lockedAttempt = await probeClient.query<{ acquired: boolean }>(
        'SELECT pg_try_advisory_lock($1) AS acquired;',
        [MIGRATION_ADVISORY_LOCK_ID],
      );
      assert.equal(lockedAttempt.rows[0]?.acquired, false);

      // Start migration runner on testPool; it must wait until holderClient releases lock
      let migrationFinished = false;
      const migrationPromise = runMigrations(
        ctx.testPool,
        getDefaultMigrationsDirectory(),
        { expectedDatabaseName: LEVEL3_TEST_DATABASE_NAME },
      ).then((res) => {
        migrationFinished = true;
        return res;
      });

      await new Promise((resolve) => setTimeout(resolve, 60));
      assert.equal(migrationFinished, false);

      await holderClient.query('SELECT pg_advisory_unlock($1);', [
        MIGRATION_ADVISORY_LOCK_ID,
      ]);
      const result = await migrationPromise;
      assert.equal(result.skipped.length, 6);

      // After runMigrations completes, lock must be released
      const postAttempt = await probeClient.query<{ acquired: boolean }>(
        'SELECT pg_try_advisory_lock($1) AS acquired;',
        [MIGRATION_ADVISORY_LOCK_ID],
      );
      assert.equal(postAttempt.rows[0]?.acquired, true);
      await probeClient.query('SELECT pg_advisory_unlock($1);', [
        MIGRATION_ADVISORY_LOCK_ID,
      ]);
    } finally {
      holderClient.release();
      probeClient.release();
    }
  });

  void it('blocks Level 1/2/system databases inside runMigrations & seedDevelopmentDatabase, and verifies baseline seed idempotency on _test DB', async () => {
    for (const forbidden of [
      'ransora_devtrace',
      'ransora_devtrace_test',
      'ransora_devtrace_lite',
      'postgres',
    ]) {
      const mockPool: MigrationPool = {
        options: { host: 'mock-db.internal' },
        connect: () =>
          Promise.resolve({
            query: <R>() =>
              Promise.resolve({
                rows: [{ current_db: forbidden, ok: 1 } as unknown as R],
                rowCount: 1,
                command: 'SELECT',
                oid: 0,
                fields: [],
              }),
            release: () => undefined,
          }),
      };
      await assert.rejects(
        () => runMigrations(mockPool, getDefaultMigrationsDirectory()),
        DatabaseSafetyError,
      );
    }

    // seedDevelopmentDatabase MUST refuse ransora_devtrace_l3_test!
    await assert.rejects(
      () => seedDevelopmentDatabase(ctx.testPool),
      DatabaseSafetyError,
    );

    // Seed baseline data twice inside a transaction on verified ransora_devtrace_l3_test to prove idempotency
    await resetVerifiedTestDatabaseTables(ctx.testPool);
    const seedClient = await ctx.testPool.connect();
    try {
      const testHash = await hashPassword('IntegrationSeedPass123!');

      await seedClient.query('BEGIN');
      const run1 = await seedBaselineDataWithClient(seedClient, {
        passwordHash: testHash,
        databaseName: LEVEL3_TEST_DATABASE_NAME,
      });
      await seedClient.query('COMMIT');
      assert.equal(run1.usersInserted, BASELINE_USERS.length);
      assert.equal(run1.projectsInserted, BASELINE_PROJECTS.length);
      assert.equal(run1.tasksInserted, BASELINE_TASKS.length);
      assert.equal(run1.notificationsInserted, BASELINE_NOTIFICATIONS.length);
      assert.equal(run1.usersSkipped, 0);

      await seedClient.query('BEGIN');
      const run2 = await seedBaselineDataWithClient(seedClient, {
        passwordHash: testHash,
        databaseName: LEVEL3_TEST_DATABASE_NAME,
      });
      await seedClient.query('COMMIT');
      assert.equal(run2.usersInserted, 0);
      assert.equal(run2.projectsInserted, 0);
      assert.equal(run2.membershipsInserted, 0);
      assert.equal(run2.tasksInserted, 0);
      assert.equal(run2.notificationsInserted, 0);
      assert.equal(run2.usersSkipped, BASELINE_USERS.length);
      assert.equal(run2.projectsSkipped, BASELINE_PROJECTS.length);
      assert.equal(run2.tasksSkipped, BASELINE_TASKS.length);
      assert.equal(run2.notificationsSkipped, BASELINE_NOTIFICATIONS.length);
    } finally {
      seedClient.release();
    }
  });

  void it('hashes and verifies passwords with Node crypto.scrypt unique per-user salts', async () => {
    const hashA = await hashPassword('StrongPass!2026');
    const hashB = await hashPassword('StrongPass!2026');

    assert.match(hashA, /^scrypt\$16384\$8\$1\$[0-9a-f]{32}\$[0-9a-f]{128}$/);
    assert.notEqual(hashA, hashB);
    assert.equal(await verifyPassword('StrongPass!2026', hashA), true);
    assert.equal(await verifyPassword('StrongPass!2026', hashB), true);
    assert.equal(await verifyPassword('WrongPassword!', hashA), false);
    assert.equal(await verifyPassword('StrongPass!2026', 'invalid$format'), false);
  });

  void it('validates production database targets strictly in runMigrations while permitting custom managed names', async () => {
    const emptyMigrationsDir = await mkdtemp(
      path.join(os.tmpdir(), 'ransora-l3-prod-mig-empty-'),
    );

    const makeMockMigrationPool = (liveDbName: string): MigrationPool => ({
      options: { host: 'mock-db.internal' },
      connect: () =>
        Promise.resolve({
          query: <R>(sql: string) => {
            if (sql.includes('SELECT current_database()')) {
              return Promise.resolve({
                rows: [{ current_db: liveDbName, ok: 1 } as unknown as R],
                rowCount: 1,
                command: 'SELECT',
                oid: 0,
                fields: [],
              });
            }
            if (sql.includes('FROM pg_locks')) {
              return Promise.resolve({
                rows: [{ lock_held: true } as unknown as R],
                rowCount: 1,
                command: 'SELECT',
                oid: 0,
                fields: [],
              });
            }
            return Promise.resolve({
              rows: [] as R[],
              rowCount: 0,
              command: 'SELECT',
              oid: 0,
              fields: [],
            });
          },
          release: () => undefined,
        }),
    });

    try {
      const allowedSummary = await runMigrations(
        makeMockMigrationPool('ransora_managed_prod'),
        emptyMigrationsDir,
        {
          nodeEnv: 'production',
          expectedDatabaseName: 'ransora_managed_prod',
        },
      );

      assert.equal(allowedSummary.databaseName, 'ransora_managed_prod');
      assert.deepEqual(allowedSummary.applied, []);
      assert.deepEqual(allowedSummary.skipped, []);

      for (const forbiddenName of [
        'ransora_devtrace_lite',
        'ransora_devtrace',
        'ransora_devtrace_test',
        'ransora_l3_test',
        'custom_app_test',
        'postgres',
        'template1',
      ]) {
        await assert.rejects(
          () =>
            runMigrations(makeMockMigrationPool(forbiddenName), emptyMigrationsDir, {
              nodeEnv: 'production',
              expectedDatabaseName: forbiddenName,
            }),
          DatabaseSafetyError,
          `Expected production migration to reject "${forbiddenName}"`,
        );
      }

      // Live identity mismatch must fail loudly even for legitimate custom production DB names
      await assert.rejects(
        () =>
          runMigrations(
            makeMockMigrationPool('wrong_live_database'),
            emptyMigrationsDir,
            {
              nodeEnv: 'production',
              expectedDatabaseName: 'ransora_managed_prod',
            },
          ),
        DatabaseSafetyError,
      );

      // Development mode must continue rejecting arbitrary non-Level-3 database names
      await assert.rejects(
        () =>
          runMigrations(
            makeMockMigrationPool('ransora_managed_prod'),
            emptyMigrationsDir,
            {
              nodeEnv: 'development',
              expectedDatabaseName: 'ransora_managed_prod',
            },
          ),
        DatabaseSafetyError,
      );

      // Abort when session-level advisory lock fails to persist (transaction-pooling guard)
      const transactionPooledMock: MigrationPool = {
        options: { host: 'mock-db.internal' },
        connect: () =>
          Promise.resolve({
            query: <R>(sql: string) => {
              if (sql.includes('SELECT current_database()')) {
                return Promise.resolve({
                  rows: [{ current_db: 'ransora_managed_prod', ok: 1 } as unknown as R],
                  rowCount: 1,
                  command: 'SELECT',
                  oid: 0,
                  fields: [],
                });
              }
              if (sql.includes('FROM pg_locks')) {
                return Promise.resolve({
                  rows: [{ lock_held: false } as unknown as R],
                  rowCount: 1,
                  command: 'SELECT',
                  oid: 0,
                  fields: [],
                });
              }
              return Promise.resolve({
                rows: [] as R[],
                rowCount: 0,
                command: 'SELECT',
                oid: 0,
                fields: [],
              });
            },
            release: () => undefined,
          }),
      };
      await assert.rejects(
        () =>
          runMigrations(transactionPooledMock, emptyMigrationsDir, {
            nodeEnv: 'production',
            expectedDatabaseName: 'ransora_managed_prod',
          }),
        (err: unknown) =>
          err instanceof DatabaseSafetyError &&
          err.message.includes('session-level PostgreSQL advisory lock did not persist'),
      );
    } finally {
      await rm(emptyMigrationsDir, { recursive: true, force: true });
    }
  });
});
