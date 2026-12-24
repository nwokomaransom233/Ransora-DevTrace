import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { loadBootstrapSuperAdminCliEnv } from '../../server/db/bootstrapSuperAdmin.ts';
import { loadMigrationCliEnv } from '../../server/db/migrate.ts';
import { loadRecoverSuperAdminCliEnv } from '../../server/db/recoverSuperAdmin.ts';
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

  void it('requires valid canonical HTTP/HTTPS CORS_ORIGIN values in production', () => {
    const prodBaseEnv: Record<string, string | undefined> = {
      NODE_ENV: 'production',
      DATABASE_URL: 'postgresql://user:pass@localhost:5432/ransora_prod_db',
      JWT_ACCESS_SECRET: 'production-test-access-secret-32bytes!',
      JWT_REFRESH_SECRET: 'production-test-refresh-secret-32bytes',
      SERVE_CLIENT: 'true',
    };

    assert.throws(
      () =>
        loadServerEnv({
          ...prodBaseEnv,
          CORS_ORIGIN: '   ',
        }),
      (error: unknown) =>
        error instanceof EnvConfigurationError &&
        error.message.includes(
          'CORS_ORIGIN must configure one or more canonical HTTP/HTTPS origins in production.',
        ),
    );

    for (const invalidOrigin of [
      '*',
      'null',
      'https://app.ransora.dev/',
      'https://app.ransora.dev/path',
      'https://app.ransora.dev?query=1',
      'https://app.ransora.dev#hash',
      'https://user:pass@app.ransora.dev',
      'ws://app.ransora.dev',
      'not-a-url',
    ]) {
      assert.throws(
        () =>
          loadServerEnv({
            ...prodBaseEnv,
            CORS_ORIGIN: invalidOrigin,
          }),
        EnvConfigurationError,
        `Expected CORS_ORIGIN="${invalidOrigin}" to be rejected`,
      );
    }

    const validProdEnv = loadServerEnv({
      ...prodBaseEnv,
      CORS_ORIGIN:
        'https://app.ransora.dev, https://admin.ransora.dev, https://app.ransora.dev',
    });

    assert.deepEqual(validProdEnv.corsOrigins, [
      'https://app.ransora.dev',
      'https://admin.ransora.dev',
    ]);
    assert.equal(validProdEnv.serveClient, true);

    const cliEnv = loadServerEnv(
      {
        NODE_ENV: 'production',
        DATABASE_URL: 'postgresql://user:pass@localhost:5432/ransora_prod_db',
      },
      { requireAuthSecrets: false, requireCorsOrigins: false },
    );
    assert.equal(cliEnv.nodeEnv, 'production');
    assert.equal(cliEnv.jwt.accessSecret, undefined);
    assert.equal(cliEnv.jwt.refreshSecret, undefined);
    assert.deepEqual(cliEnv.corsOrigins, []);
  });

  void it('enforces production JWT/CORS defaults while supporting explicit operator CLI opt-outs and DB guards', () => {
    const prodDbOnlyEnv: Record<string, string | undefined> = {
      NODE_ENV: 'production',
      DATABASE_URL: 'postgresql://user:pass@localhost:5432/ransora_managed_prod',
    };

    // 1. Production defaults still reject missing JWT secrets even when CORS_ORIGIN is configured
    assert.throws(
      () =>
        loadServerEnv({
          ...prodDbOnlyEnv,
          CORS_ORIGIN: 'https://app.ransora.dev',
        }),
      (error: unknown) =>
        error instanceof EnvConfigurationError &&
        error.message.includes('JWT_ACCESS_SECRET'),
    );

    assert.throws(
      () =>
        loadServerEnv({
          ...prodDbOnlyEnv,
          CORS_ORIGIN: 'https://app.ransora.dev',
          JWT_ACCESS_SECRET: 'production-test-access-secret-32bytes!',
        }),
      (error: unknown) =>
        error instanceof EnvConfigurationError &&
        error.message.includes('JWT_REFRESH_SECRET'),
    );

    // 2. Production defaults still reject missing CORS_ORIGIN even when JWT secrets are configured
    assert.throws(
      () =>
        loadServerEnv({
          ...prodDbOnlyEnv,
          JWT_ACCESS_SECRET: 'production-test-access-secret-32bytes!',
          JWT_REFRESH_SECRET: 'production-test-refresh-secret-32bytes',
        }),
      (error: unknown) =>
        error instanceof EnvConfigurationError && error.message.includes('CORS_ORIGIN'),
    );

    // 3. Explicit requireAuthSecrets: false succeeds in production without JWT secrets
    const noJwtEnv = loadServerEnv(
      {
        ...prodDbOnlyEnv,
        CORS_ORIGIN: 'https://app.ransora.dev',
      },
      { requireAuthSecrets: false },
    );
    assert.equal(noJwtEnv.jwt.accessSecret, undefined);
    assert.equal(noJwtEnv.jwt.refreshSecret, undefined);
    assert.deepEqual(noJwtEnv.corsOrigins, ['https://app.ransora.dev']);

    // 4. Explicit requireCorsOrigins: false succeeds in production without CORS_ORIGIN
    const noCorsEnv = loadServerEnv(
      {
        ...prodDbOnlyEnv,
        JWT_ACCESS_SECRET: 'production-test-access-secret-32bytes!',
        JWT_REFRESH_SECRET: 'production-test-refresh-secret-32bytes',
      },
      { requireCorsOrigins: false },
    );
    assert.equal(noCorsEnv.jwt.accessSecret, 'production-test-access-secret-32bytes!');
    assert.deepEqual(noCorsEnv.corsOrigins, []);

    // 5. Combined operator opt-out works with only NODE_ENV=production and valid DATABASE_URL
    const combinedOperatorEnv = loadServerEnv(prodDbOnlyEnv, {
      requireAuthSecrets: false,
      requireCorsOrigins: false,
    });
    assert.equal(combinedOperatorEnv.devDbTarget.databaseName, 'ransora_managed_prod');
    assert.equal(combinedOperatorEnv.jwt.accessSecret, undefined);
    assert.equal(combinedOperatorEnv.jwt.refreshSecret, undefined);
    assert.deepEqual(combinedOperatorEnv.corsOrigins, []);

    // 6. Explicit requireAuthSecrets: true enforces secrets in development mode (unchanged)
    assert.throws(
      () =>
        loadServerEnv(
          {
            NODE_ENV: 'development',
            DATABASE_URL: `postgresql://user:pass@localhost:5432/${LEVEL3_DEV_DATABASE_NAME}`,
          },
          { requireAuthSecrets: true },
        ),
      EnvConfigurationError,
    );

    // 7. Operator CLIs load production config without web JWT secrets or CORS_ORIGIN
    const migrationEnv = loadMigrationCliEnv(prodDbOnlyEnv, false);
    const bootstrapEnv = loadBootstrapSuperAdminCliEnv(prodDbOnlyEnv);
    const recoverEnv = loadRecoverSuperAdminCliEnv(prodDbOnlyEnv);
    for (const cliConfig of [migrationEnv, bootstrapEnv, recoverEnv]) {
      assert.equal(cliConfig.nodeEnv, 'production');
      assert.equal(cliConfig.devDbTarget.databaseName, 'ransora_managed_prod');
      assert.equal(cliConfig.jwt.accessSecret, undefined);
      assert.equal(cliConfig.jwt.refreshSecret, undefined);
      assert.deepEqual(cliConfig.corsOrigins, []);
    }

    // 8. Operator CLI database safety guards remain strictly enforced
    assert.throws(
      () =>
        loadMigrationCliEnv(
          {
            ...prodDbOnlyEnv,
            TEST_DATABASE_URL: `postgresql://user:pass@localhost:5432/${LEVEL3_TEST_DATABASE_NAME}`,
          },
          true,
        ),
      DatabaseSafetyError,
    );

    for (const blockedDb of ['ransora_devtrace', 'ransora_devtrace_lite', 'postgres']) {
      for (const loader of [
        (env: NodeJS.ProcessEnv) => loadMigrationCliEnv(env, false),
        loadBootstrapSuperAdminCliEnv,
        loadRecoverSuperAdminCliEnv,
      ]) {
        assert.throws(
          () =>
            loader({
              NODE_ENV: 'production',
              DATABASE_URL: `postgresql://user:pass@localhost:5432/${blockedDb}`,
            }),
          DatabaseSafetyError,
        );
      }
    }

    for (const loader of [
      (env: NodeJS.ProcessEnv) => loadMigrationCliEnv(env, false),
      loadBootstrapSuperAdminCliEnv,
      loadRecoverSuperAdminCliEnv,
    ]) {
      assert.throws(
        () =>
          loader({
            NODE_ENV: 'production',
            DATABASE_URL: 'postgresql://user:pass@localhost:5432/custom_app_test',
          }),
        DatabaseSafetyError,
      );
    }

    for (const loader of [loadBootstrapSuperAdminCliEnv, loadRecoverSuperAdminCliEnv]) {
      assert.throws(
        () =>
          loader({
            NODE_ENV: 'test',
            DATABASE_URL: `postgresql://user:pass@localhost:5432/${LEVEL3_DEV_DATABASE_NAME}`,
            TEST_DATABASE_URL: `postgresql://user:pass@localhost:5432/${LEVEL3_TEST_DATABASE_NAME}`,
          }),
        DatabaseSafetyError,
      );
    }
  });
});
