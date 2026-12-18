import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';

import {
  type MigrationClient,
  type MigrationPool,
  runMigrations,
} from '../../server/db/migrate.ts';
import {
  BASELINE_PROJECTS,
  BASELINE_TASKS,
  resetAndSeedTestDatabase,
  seedInitialData,
  type SeedPool,
} from '../../server/db/seeds/seedInitialData.ts';
import {
  checkDatabaseHealth,
  parsePgDateValue,
  PG_DATE_OID,
  type Queryable,
  verifySafeTestDatabase,
} from '../../server/src/config/db.ts';
import {
  assertDistinctDatabaseTargets,
  DatabaseSafetyError,
  EnvConfigurationError,
  loadServerEnv,
  parseSafeDbTarget,
} from '../../server/src/config/env.ts';

describe('Phase 2 — env.ts & db.ts safety safeguards', () => {
  it('parses non-sensitive DB target metadata and blocks .env.example placeholders without leaking secrets', () => {
    const target = parseSafeDbTarget(
      'postgresql://local_role:super_secret_pw@localhost:5432/ransora_devtrace',
      'DATABASE_URL',
    );
    assert.deepEqual(target, {
      host: 'localhost',
      port: 5432,
      databaseName: 'ransora_devtrace',
    });

    assert.throws(
      () =>
        parseSafeDbTarget(
          'postgresql://your_db_user:your_db_password@localhost:5432/ransora_devtrace',
          'DATABASE_URL',
        ),
      (err: unknown) =>
        err instanceof EnvConfigurationError &&
        err.message.includes('placeholder') &&
        !err.message.includes('your_db_password'),
    );

    assert.throws(
      () => parseSafeDbTarget('not-a-valid-uri-with-secret-pw', 'DATABASE_URL'),
      (err: unknown) =>
        err instanceof EnvConfigurationError &&
        !err.message.includes('not-a-valid-uri-with-secret-pw'),
    );
  });

  it('enforces distinct dev/test databases including localhost vs 127.0.0.1 alias detection and *_test suffix', () => {
    const validPair = assertDistinctDatabaseTargets(
      'postgresql://dev_u:pw@localhost:5432/ransora_devtrace',
      'postgresql://dev_u:pw@localhost:5432/ransora_devtrace_test',
    );
    assert.equal(validPair.devTarget.databaseName, 'ransora_devtrace');
    assert.equal(validPair.testTarget.databaseName, 'ransora_devtrace_test');

    // Same DB accessed via 127.0.0.1 vs localhost must be rejected
    assert.throws(
      () =>
        assertDistinctDatabaseTargets(
          'postgresql://dev_u:pw@localhost:5432/ransora_devtrace',
          'postgresql://dev_u:pw@127.0.0.1:5432/ransora_devtrace',
        ),
      DatabaseSafetyError,
    );

    // Test DB missing _test suffix must be rejected
    assert.throws(
      () =>
        assertDistinctDatabaseTargets(
          'postgresql://dev_u:pw@localhost:5432/ransora_devtrace',
          'postgresql://dev_u:pw@localhost:5432/ransora_devtrace_staging',
        ),
      DatabaseSafetyError,
    );
  });

  it('preserves exact YYYY-MM-DD calendar strings via OID 1082 DATE parser', () => {
    assert.equal(PG_DATE_OID, 1082);
    assert.equal(parsePgDateValue('2026-12-15'), '2026-12-15');
  });

  it('verifies live current_database() before destructive test operations (Correction 3)', async () => {
    const makeMockQueryable = (liveDbName: string): Queryable => ({
      query: async <R>() =>
        ({
          rows: [{ current_db: liveDbName } as unknown as R],
          rowCount: 1,
          command: 'SELECT',
          oid: 0,
          fields: [],
        }),
    });

    // Positive match in NODE_ENV=test succeeds
    const verified = await verifySafeTestDatabase(
      makeMockQueryable('ransora_devtrace_test'),
      {
        expectedTestDbName: 'ransora_devtrace_test',
        devDbName: 'ransora_devtrace',
        nodeEnv: 'test',
      },
    );
    assert.equal(verified, 'ransora_devtrace_test');

    // Refuses if NODE_ENV !== 'test'
    await assert.rejects(
      () =>
        verifySafeTestDatabase(makeMockQueryable('ransora_devtrace_test'), {
          expectedTestDbName: 'ransora_devtrace_test',
          devDbName: 'ransora_devtrace',
          nodeEnv: 'development',
        }),
      DatabaseSafetyError,
    );

    // Refuses if live PostgreSQL connection actually points to ransora_devtrace!
    await assert.rejects(
      () =>
        verifySafeTestDatabase(makeMockQueryable('ransora_devtrace'), {
          expectedTestDbName: 'ransora_devtrace_test',
          devDbName: 'ransora_devtrace',
          nodeEnv: 'test',
        }),
      DatabaseSafetyError,
    );

    // Refuses if live PostgreSQL connection points to postgres system DB
    await assert.rejects(
      () =>
        verifySafeTestDatabase(makeMockQueryable('postgres'), {
          expectedTestDbName: 'ransora_devtrace_test',
          devDbName: 'ransora_devtrace',
          nodeEnv: 'test',
        }),
      DatabaseSafetyError,
    );
  });

  it('checks database health cleanly on healthy and failing queryables', async () => {
    const healthyResult = await checkDatabaseHealth({
      query: async <R>() => ({
        rows: [{ database_name: 'ransora_devtrace', ok: 1 } as unknown as R],
        rowCount: 1,
        command: 'SELECT',
        oid: 0,
        fields: [],
      }),
    });
    assert.equal(healthyResult.connected, true);
    assert.equal(healthyResult.databaseName, 'ransora_devtrace');

    const failedResult = await checkDatabaseHealth({
      query: async () => {
        const err = new Error('Connection refused') as Error & { code?: string };
        err.code = 'ECONNREFUSED';
        throw err;
      },
    });
    assert.equal(failedResult.connected, false);
    assert.equal(failedResult.errorCode, 'ECONNREFUSED');
  });

  it('validates loadServerEnv with isolated custom environment dictionary', () => {
    const config = loadServerEnv({
      NODE_ENV: 'test',
      PORT: '5050',
      CORS_ORIGIN: 'http://localhost:5173, http://localhost:4173',
      DATABASE_URL: 'postgresql://u:p@localhost:5432/ransora_devtrace',
      TEST_DATABASE_URL: 'postgresql://u:p@localhost:5432/ransora_devtrace_test',
    });

    assert.equal(config.nodeEnv, 'test');
    assert.equal(config.port, 5050);
    assert.deepEqual(config.corsOrigins, [
      'http://localhost:5173',
      'http://localhost:4173',
    ]);
  });
});

describe('Phase 2 — Transactional migration runner & repeatable seeding guarantees', () => {
  it('executes migrations transactionally, skips applied migrations, and rolls back cleanly on SQL error (Correction 5)', async () => {
    const tempDir = await mkdtemp(path.join(os.tmpdir(), 'devtrace-migrations-'));
    try {
      await writeFile(
        path.join(tempDir, '001_valid.sql'),
        'CREATE TABLE sample_one (id INT PRIMARY KEY);',
        'utf8',
      );
      await writeFile(
        path.join(tempDir, '002_broken.sql'),
        'CREATE TABLE broken_syntax_here;',
        'utf8',
      );

      const recordedMigrations = new Set<string>();
      const executedStatements: string[] = [];

      const mockClient: MigrationClient = {
        query: async <R extends Record<string, unknown>>(sql: string, values?: unknown[]) => {
          const trimmed = sql.trim();
          executedStatements.push(trimmed);

          if (trimmed.startsWith('SELECT filename FROM schema_migrations')) {
            return {
              rows: Array.from(recordedMigrations).map(
                (filename) => ({ filename }) as unknown as R,
              ),
            };
          }

          if (trimmed.includes('broken_syntax_here')) {
            throw new Error('syntax error at or near ";"');
          }

          if (trimmed.startsWith('INSERT INTO schema_migrations')) {
            const filename = String(values?.[0] ?? '');
            recordedMigrations.add(filename);
          }

          return { rows: [] };
        },
        release: () => undefined,
      };

      const mockPool: MigrationPool = {
        connect: async () => mockClient,
      };

      // First run: 001 succeeds & commits, 002 fails & triggers ROLLBACK without recording 002
      await assert.rejects(() => runMigrations(mockPool, tempDir), /syntax error/);
      assert.equal(recordedMigrations.has('001_valid.sql'), true);
      assert.equal(recordedMigrations.has('002_broken.sql'), false);
      assert.equal(executedStatements.includes('ROLLBACK'), true);

      // Fix 002_broken.sql and re-run: 001 is skipped, 002 now applies & commits!
      await writeFile(
        path.join(tempDir, '002_broken.sql'),
        'CREATE TABLE sample_two (id INT PRIMARY KEY);',
        'utf8',
      );

      const retryResult = await runMigrations(mockPool, tempDir);
      assert.deepEqual(retryResult.skipped, ['001_valid.sql']);
      assert.deepEqual(retryResult.applied, ['002_broken.sql']);

      // Third run: 0 pending migrations
      const idempotentResult = await runMigrations(mockPool, tempDir);
      assert.deepEqual(idempotentResult.applied, []);
      assert.deepEqual(idempotentResult.skipped, ['001_valid.sql', '002_broken.sql']);
    } finally {
      await rm(tempDir, { recursive: true, force: true });
    }
  });

  it('seeds 3 projects and 6 tasks repeatably without duplicates and refuses test TRUNCATE on dev DB', async () => {
    assert.equal(BASELINE_PROJECTS.length, 3);
    assert.equal(BASELINE_TASKS.length, 6);

    const projectsStore = new Map<string, number>();
    const tasksStore = new Set<string>();
    let nextProjectId = 1;

    const createMockSeedPool = (liveDbName: string): SeedPool => ({
      connect: async () => ({
        release: () => undefined,
        query: async <R>(sql: string, values?: unknown[]) => {
          const trimmed = sql.trim();

          if (trimmed.startsWith('SELECT current_database()')) {
            return {
              rows: [{ current_db: liveDbName } as unknown as R],
              rowCount: 1,
              command: 'SELECT',
              oid: 0,
              fields: [],
            };
          }

          if (trimmed.startsWith('TRUNCATE TABLE tasks, projects')) {
            projectsStore.clear();
            tasksStore.clear();
            nextProjectId = 1;
            return { rows: [], rowCount: 0, command: 'TRUNCATE', oid: 0, fields: [] };
          }

          if (trimmed.startsWith('SELECT id FROM projects WHERE LOWER(name)')) {
            const nameKey = String(values?.[0] ?? '').toLowerCase();
            const existingId = projectsStore.get(nameKey);
            return {
              rows: existingId ? ([{ id: existingId }] as unknown as R[]) : [],
              rowCount: existingId ? 1 : 0,
              command: 'SELECT',
              oid: 0,
              fields: [],
            };
          }

          if (trimmed.startsWith('INSERT INTO projects')) {
            const nameKey = String(values?.[0] ?? '').toLowerCase();
            const id = nextProjectId++;
            projectsStore.set(nameKey, id);
            return {
              rows: [{ id } as unknown as R],
              rowCount: 1,
              command: 'INSERT',
              oid: 0,
              fields: [],
            };
          }

          if (trimmed.startsWith('SELECT id\n       FROM tasks')) {
            const key = `${String(values?.[0])}::${String(values?.[1] ?? '').toLowerCase()}`;
            const exists = tasksStore.has(key);
            return {
              rows: exists ? ([{ id: 1 }] as unknown as R[]) : [],
              rowCount: exists ? 1 : 0,
              command: 'SELECT',
              oid: 0,
              fields: [],
            };
          }

          if (trimmed.startsWith('INSERT INTO tasks')) {
            const key = `${String(values?.[0])}::${String(values?.[1] ?? '').toLowerCase()}`;
            tasksStore.add(key);
            return { rows: [], rowCount: 1, command: 'INSERT', oid: 0, fields: [] };
          }

          return { rows: [], rowCount: 0, command: 'SQL', oid: 0, fields: [] };
        },
      }),
    });

    const devPool = createMockSeedPool('ransora_devtrace');
    const firstSeed = await seedInitialData(devPool);
    assert.deepEqual(firstSeed, {
      projectsInserted: 3,
      projectsSkipped: 0,
      tasksInserted: 6,
      tasksSkipped: 0,
    });

    const secondSeed = await seedInitialData(devPool);
    assert.deepEqual(secondSeed, {
      projectsInserted: 0,
      projectsSkipped: 3,
      tasksInserted: 0,
      tasksSkipped: 6,
    });

    // Attempting destructive resetAndSeedTestDatabase on devPool MUST be refused!
    await assert.rejects(
      () =>
        resetAndSeedTestDatabase(devPool, {
          expectedTestDbName: 'ransora_devtrace_test',
          devDbName: 'ransora_devtrace',
          nodeEnv: 'test',
        }),
      DatabaseSafetyError,
    );
    assert.equal(projectsStore.size, 3);
    assert.equal(tasksStore.size, 6);
  });
});
