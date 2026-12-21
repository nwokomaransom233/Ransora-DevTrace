import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  assertDistinctDatabaseTargets,
  DatabaseSafetyError,
  EnvConfigurationError,
  LEVEL3_DEV_DATABASE_NAME,
  LEVEL3_TEST_DATABASE_NAME,
  loadServerEnv,
  parseSafeDbTarget,
} from '../../server/src/config/env.ts';
import {
  checkDatabaseHealth,
  parsePgDateValue,
  PG_DATE_OID,
  PROTECTED_NON_TEST_DATABASES,
  type Queryable,
  verifySafeTestDatabase,
} from '../../server/src/config/db.ts';

function createMockQueryable(liveDbName: string): Queryable {
  return {
    query: <R>() =>
      Promise.resolve({
        rows: [{ current_db: liveDbName } as unknown as R],
        rowCount: 1,
        command: 'SELECT',
        oid: 0,
        fields: [],
      }),
  };
}

void describe('Level 3 database isolation & environment safeguards', () => {
  void it('blocks Level 1/2 databases and system DBs inside parseSafeDbTarget without leaking credentials', () => {
    const valid = parseSafeDbTarget(
      'postgresql://l3_user:super_secret_pw@localhost:5432/ransora_devtrace_l3',
      'DATABASE_URL',
    );
    assert.deepEqual(valid, {
      host: 'localhost',
      port: 5432,
      databaseName: 'ransora_devtrace_l3',
    });

    for (const forbiddenDb of [
      'ransora_devtrace',
      'ransora_devtrace_test',
      'ransora_devtrace_lite',
      'postgres',
      'template0',
      'template1',
    ]) {
      assert.equal(PROTECTED_NON_TEST_DATABASES.has(forbiddenDb), true);
      assert.throws(
        () =>
          parseSafeDbTarget(
            `postgresql://u:secret_pw@localhost:5432/${forbiddenDb}`,
            'DATABASE_URL',
          ),
        (err: unknown) =>
          err instanceof DatabaseSafetyError && !err.message.includes('secret_pw'),
      );
    }

    assert.throws(
      () =>
        parseSafeDbTarget(
          'postgresql://your_db_user:your_db_password@localhost:5432/ransora_devtrace_l3',
          'DATABASE_URL',
        ),
      (err: unknown) =>
        err instanceof EnvConfigurationError && !err.message.includes('your_db_password'),
    );
  });

  void it('enforces distinct Level 3 dev/test targets including localhost vs 127.0.0.1 aliases', () => {
    const pair = assertDistinctDatabaseTargets(
      `postgresql://u:p@localhost:5432/${LEVEL3_DEV_DATABASE_NAME}`,
      `postgresql://u:p@localhost:5432/${LEVEL3_TEST_DATABASE_NAME}`,
    );
    assert.equal(pair.devTarget.databaseName, 'ransora_devtrace_l3');
    assert.equal(pair.testTarget.databaseName, 'ransora_devtrace_l3_test');

    assert.throws(
      () =>
        assertDistinctDatabaseTargets(
          'postgresql://u:p@localhost:5432/ransora_devtrace_l3',
          'postgresql://u:p@127.0.0.1:5432/ransora_devtrace_l3',
        ),
      DatabaseSafetyError,
    );

    assert.throws(
      () =>
        assertDistinctDatabaseTargets(
          'postgresql://u:p@localhost:5432/ransora_devtrace_l3',
          'postgresql://u:p@localhost:5432/ransora_devtrace_l3_staging',
        ),
      DatabaseSafetyError,
    );

    assert.throws(
      () =>
        assertDistinctDatabaseTargets(
          'postgresql://u:p@localhost:5432/ransora_devtrace_l3',
          'postgresql://u:p@localhost:5432/ransora_devtrace_test',
        ),
      DatabaseSafetyError,
    );
  });

  void it('validates JWT secret requirements, flags, and prevents test DBs in production', () => {
    const validDev = loadServerEnv({
      NODE_ENV: 'test',
      PORT: '5050',
      CORS_ORIGIN: 'http://localhost:5173',
      DATABASE_URL: 'postgresql://u:p@localhost:5432/ransora_devtrace_l3',
      TEST_DATABASE_URL: 'postgresql://u:p@localhost:5432/ransora_devtrace_l3_test',
      JWT_ACCESS_SECRET: 'a'.repeat(32),
      JWT_REFRESH_SECRET: 'b'.repeat(32),
    });

    assert.equal(validDev.nodeEnv, 'test');
    assert.equal(validDev.serveClient, false);
    assert.equal(validDev.jwt.accessExpiresIn, '15m');

    assert.throws(
      () =>
        loadServerEnv({
          NODE_ENV: 'production',
          DATABASE_URL: 'postgresql://u:p@db.prod.internal:5432/ransora_devtrace_l3',
          JWT_ACCESS_SECRET: 'short',
          JWT_REFRESH_SECRET: 'b'.repeat(32),
        }),
      EnvConfigurationError,
    );

    assert.throws(
      () =>
        loadServerEnv({
          NODE_ENV: 'production',
          DATABASE_URL: 'postgresql://u:p@db.prod.internal:5432/ransora_devtrace_l3',
          JWT_ACCESS_SECRET: 'x'.repeat(32),
          JWT_REFRESH_SECRET: 'x'.repeat(32),
        }),
      EnvConfigurationError,
    );

    assert.throws(
      () =>
        loadServerEnv({
          NODE_ENV: 'production',
          DATABASE_URL: 'postgresql://u:p@db.prod.internal:5432/ransora_devtrace_l3_test',
          JWT_ACCESS_SECRET: 'a'.repeat(32),
          JWT_REFRESH_SECRET: 'b'.repeat(32),
        }),
      DatabaseSafetyError,
    );
  });

  void it('verifies live current_database() via verifySafeTestDatabase and blocks all non-L3-test DBs', async () => {
    const verified = await verifySafeTestDatabase(
      createMockQueryable('ransora_devtrace_l3_test'),
      { nodeEnv: 'test' },
    );
    assert.equal(verified, 'ransora_devtrace_l3_test');

    for (const badLiveDb of [
      'ransora_devtrace',
      'ransora_devtrace_test',
      'ransora_devtrace_l3',
      'postgres',
      'other_db_test',
    ]) {
      await assert.rejects(
        () => verifySafeTestDatabase(createMockQueryable(badLiveDb), { nodeEnv: 'test' }),
        DatabaseSafetyError,
      );
    }

    await assert.rejects(
      () =>
        verifySafeTestDatabase(createMockQueryable('ransora_devtrace_l3_test'), {
          nodeEnv: 'development',
        }),
      DatabaseSafetyError,
    );
  });

  void it('preserves OID 1082 DATE strings and probes database health cleanly', async () => {
    assert.equal(PG_DATE_OID, 1082);
    assert.equal(parsePgDateValue('2026-12-21'), '2026-12-21');

    const ok = await checkDatabaseHealth({
      query: <R>() =>
        Promise.resolve({
          rows: [{ database_name: 'ransora_devtrace_l3_test', ok: 1 } as unknown as R],
          rowCount: 1,
          command: 'SELECT',
          oid: 0,
          fields: [],
        }),
    });
    assert.equal(ok.connected, true);
    assert.equal(ok.databaseName, 'ransora_devtrace_l3_test');

    const failing = await checkDatabaseHealth({
      query: () => {
        const err = new Error('Connection refused') as Error & { code?: string };
        err.code = 'ECONNREFUSED';
        return Promise.reject(err);
      },
    });
    assert.equal(failing.connected, false);
    assert.equal(failing.errorCode, 'ECONNREFUSED');
  });
});
