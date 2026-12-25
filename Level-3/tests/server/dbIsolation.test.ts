import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';

import pg from 'pg';
import { parse as parsePgConnectionString } from 'pg-connection-string';

import { loadBootstrapSuperAdminCliEnv } from '../../server/db/bootstrapSuperAdmin.ts';
import {
  assertSafeMigrationConnectionHost,
  assertSafeMigrationConnectionUrl,
  assertSafeMigrationOptionsValue,
  assertSafeMigrationProcessOptions,
  loadMigrationCliEnv,
  MIGRATION_ADVISORY_LOCK_ID,
  type MigrationClient,
  type MigrationPool,
  normalizeMigrationHostname,
  resolveEffectivePgPoolParameters,
  runMigrations,
} from '../../server/db/migrate.ts';
import { resolveInjectedNodeEnv } from '../../server/db/operatorDbSafety.ts';
import { loadRecoverSuperAdminCliEnv } from '../../server/db/recoverSuperAdmin.ts';
import { loadVerifySchemaCliEnv } from '../../server/db/verifySchema.ts';
import {
  assertDistinctDatabaseTargets,
  DatabaseSafetyError,
  EnvConfigurationError,
  LEVEL3_DEV_DATABASE_NAME,
  LEVEL3_TEST_DATABASE_NAME,
  loadServerEnv,
  loadWorkspaceEnvFile,
  parseSafeDbTarget,
} from '../../server/src/config/env.ts';
import {
  checkDatabaseHealth,
  closePool,
  getActivePoolTargetDatabaseName,
  getPool,
  parsePgDateValue,
  PG_DATE_OID,
  PROTECTED_NON_TEST_DATABASES,
  type Queryable,
  REQUIRED_MIGRATION_FILENAMES,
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

function inspectPgClientParameters(config: pg.ClientConfig): {
  readonly host: string | undefined;
  readonly port: number | undefined;
  readonly database: string | undefined;
  readonly options: string | undefined;
} {
  const client = new pg.Client(config);
  const params = (
    client as unknown as {
      connectionParameters: {
        host?: string;
        port?: number;
        database?: string;
        options?: string;
      };
    }
  ).connectionParameters;
  return {
    host: params.host,
    port: params.port,
    database: params.database,
    options: params.options,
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

  void it('preserves OID 1082 DATE strings and verifies connectivity, schema readiness, and timeouts', async () => {
    assert.equal(PG_DATE_OID, 1082);
    assert.equal(parsePgDateValue('2026-12-21'), '2026-12-21');

    const ok = await checkDatabaseHealth({
      query: <R>() =>
        Promise.resolve({
          rows: [
            {
              database_name: 'ransora_devtrace_l3_test',
              ok: 1,
              tables_ready: true,
              applied_required_migrations: REQUIRED_MIGRATION_FILENAMES.length,
            } as unknown as R,
          ],
          rowCount: 1,
          command: 'SELECT',
          oid: 0,
          fields: [],
        }),
    });
    assert.equal(ok.connected, true);
    assert.equal(ok.schemaReady, true);
    assert.equal(ok.databaseName, 'ransora_devtrace_l3_test');

    // Empty DB where schema_migrations table does not exist (42P01) -> schemaReady: false
    const emptyDb = await checkDatabaseHealth({
      query: <R>(sql: string) => {
        if (sql.includes('FROM schema_migrations')) {
          return Promise.reject(
            Object.assign(new Error('relation "schema_migrations" does not exist'), {
              code: '42P01',
            }),
          );
        }
        return Promise.resolve({
          rows: [{ database_name: 'ransora_devtrace_l3_test', ok: 1 } as unknown as R],
          rowCount: 1,
          command: 'SELECT',
          oid: 0,
          fields: [],
        });
      },
    });
    assert.equal(emptyDb.connected, true);
    assert.equal(emptyDb.schemaReady, false);
    assert.equal(emptyDb.databaseName, 'ransora_devtrace_l3_test');
    assert.equal(emptyDb.errorCode, 'SCHEMA_NOT_READY');

    // Connected but missing application tables -> schemaReady: false
    const unmigratedTables = await checkDatabaseHealth({
      query: <R>() =>
        Promise.resolve({
          rows: [
            {
              database_name: 'ransora_devtrace_l3_test',
              ok: 1,
              tables_ready: false,
              applied_required_migrations: REQUIRED_MIGRATION_FILENAMES.length,
            } as unknown as R,
          ],
          rowCount: 1,
          command: 'SELECT',
          oid: 0,
          fields: [],
        }),
    });
    assert.equal(unmigratedTables.connected, true);
    assert.equal(unmigratedTables.schemaReady, false);
    assert.equal(unmigratedTables.errorCode, 'SCHEMA_NOT_READY');

    // Only migrations 001..005 applied (missing 006_add_super_admin_role.sql) -> schemaReady: false
    const partialMigrations = await checkDatabaseHealth({
      query: <R>() =>
        Promise.resolve({
          rows: [
            {
              database_name: 'ransora_devtrace_l3_test',
              ok: 1,
              tables_ready: true,
              applied_required_migrations: REQUIRED_MIGRATION_FILENAMES.length - 1,
            } as unknown as R,
          ],
          rowCount: 1,
          command: 'SELECT',
          oid: 0,
          fields: [],
        }),
    });
    assert.equal(partialMigrations.connected, true);
    assert.equal(partialMigrations.schemaReady, false);
    assert.equal(partialMigrations.errorCode, 'SCHEMA_NOT_READY');

    // Tables exist but schema_migrations is empty -> schemaReady: false
    const emptyMigrations = await checkDatabaseHealth({
      query: <R>() =>
        Promise.resolve({
          rows: [
            {
              database_name: 'ransora_devtrace_l3_test',
              ok: 1,
              tables_ready: true,
              applied_required_migrations: 0,
            } as unknown as R,
          ],
          rowCount: 1,
          command: 'SELECT',
          oid: 0,
          fields: [],
        }),
    });
    assert.equal(emptyMigrations.connected, true);
    assert.equal(emptyMigrations.schemaReady, false);
    assert.equal(emptyMigrations.errorCode, 'SCHEMA_NOT_READY');

    // Bounded timeout prevents stalled queries from blocking readiness checks indefinitely
    const timedOut = await checkDatabaseHealth(
      {
        query: () => new Promise(() => undefined),
      },
      { timeoutMs: 25 },
    );
    assert.equal(timedOut.connected, false);
    assert.equal(timedOut.schemaReady, false);
    assert.equal(timedOut.errorCode, 'HEALTH_CHECK_TIMEOUT');

    const failing = await checkDatabaseHealth({
      query: () => {
        const err = new Error('Connection refused') as Error & { code?: string };
        err.code = 'ECONNREFUSED';
        return Promise.reject(err);
      },
    });
    assert.equal(failing.connected, false);
    assert.equal(failing.schemaReady, false);
    assert.equal(failing.errorCode, 'ECONNREFUSED');
  });

  void it('releases pg.Pool clients at most once without unhandled rejections when pool.connect() or SQL queries time out', async () => {
    class DelayedConnectPool extends pg.Pool {
      public readonly destroyArgs: Array<boolean | Error | undefined> = [];
      public releaseCalls = 0;

      public constructor() {
        super({ max: 1 });
      }

      public override connect(): never {
        const releaseFn = (err?: boolean | Error): void => {
          this.releaseCalls += 1;
          this.destroyArgs.push(err);
        };
        return new Promise((resolve) => {
          setTimeout(() => {
            resolve({
              query: () => Promise.resolve({ rows: [], rowCount: 0 }),
              release: releaseFn,
            });
          }, 60);
        }) as never;
      }
    }

    const slowConnectPool = new DelayedConnectPool();
    const slowConnectResult = await checkDatabaseHealth(slowConnectPool, {
      timeoutMs: 15,
    });
    assert.equal(slowConnectResult.connected, false);
    assert.equal(slowConnectResult.schemaReady, false);
    assert.equal(slowConnectResult.errorCode, 'HEALTH_CHECK_TIMEOUT');

    // Allow delayed connect() to settle and ensure release(true) fired once without double release
    await new Promise<void>((resolve) => {
      setTimeout(resolve, 90);
    });
    assert.equal(slowConnectPool.releaseCalls, 1);
    assert.deepEqual(slowConnectPool.destroyArgs, [true]);

    class SlowQueryPool extends pg.Pool {
      public readonly destroyArgs: Array<boolean | Error | undefined> = [];
      public readonly executedSql: string[] = [];
      public releaseCalls = 0;

      public constructor() {
        super({ max: 1 });
      }

      public override connect(): never {
        const executedSql = this.executedSql;
        const releaseFn = (err?: boolean | Error): void => {
          this.releaseCalls += 1;
          this.destroyArgs.push(err);
        };
        return Promise.resolve({
          query: (sql: string) => {
            executedSql.push(sql);
            if (sql.includes('FROM schema_migrations')) {
              return new Promise(() => undefined);
            }
            return Promise.resolve({ rows: [], rowCount: 0 });
          },
          release: releaseFn,
        }) as never;
      }
    }

    const slowQueryPool = new SlowQueryPool();
    const slowQueryResult = await checkDatabaseHealth(slowQueryPool, { timeoutMs: 15 });
    assert.equal(slowQueryResult.connected, false);
    assert.equal(slowQueryResult.schemaReady, false);
    assert.equal(slowQueryResult.errorCode, 'HEALTH_CHECK_TIMEOUT');

    await new Promise<void>((resolve) => {
      setTimeout(resolve, 40);
    });
    assert.equal(slowQueryPool.releaseCalls, 1);
    assert.deepEqual(slowQueryPool.destroyArgs, [true]);
    assert.equal(
      slowQueryPool.executedSql.some((sql) => sql.startsWith('ROLLBACK')),
      false,
    );

    // Pre-aborted AbortSignal returns HEALTH_CHECK_ABORTED without connecting
    let preAbortedConnectCalls = 0;
    const preAbortedController = new AbortController();
    preAbortedController.abort();
    const preAbortedPool = new (class extends pg.Pool {
      public constructor() {
        super({ max: 1 });
      }
      public override connect(): never {
        preAbortedConnectCalls += 1;
        return Promise.reject(new Error('Should not connect')) as never;
      }
    })();
    const preAbortedResult = await checkDatabaseHealth(preAbortedPool, {
      signal: preAbortedController.signal,
    });
    assert.equal(preAbortedResult.connected, false);
    assert.equal(preAbortedResult.schemaReady, false);
    assert.equal(preAbortedResult.errorCode, 'HEALTH_CHECK_ABORTED');
    assert.equal(preAbortedConnectCalls, 0);

    // Mid-flight AbortSignal on slow connect & slow query releases client once with destroy=true
    const midConnectAbort = new AbortController();
    const delayedAbortPool = new DelayedConnectPool();
    setTimeout(() => midConnectAbort.abort(), 15);
    const abortedConnectResult = await checkDatabaseHealth(delayedAbortPool, {
      timeoutMs: 10_000,
      signal: midConnectAbort.signal,
    });
    assert.equal(abortedConnectResult.errorCode, 'HEALTH_CHECK_ABORTED');
    await new Promise<void>((resolve) => {
      setTimeout(resolve, 80);
    });
    assert.equal(delayedAbortPool.releaseCalls, 1);
    assert.deepEqual(delayedAbortPool.destroyArgs, [true]);

    const midQueryAbort = new AbortController();
    const queryAbortPool = new SlowQueryPool();
    setTimeout(() => midQueryAbort.abort(), 15);
    const abortedQueryResult = await checkDatabaseHealth(queryAbortPool, {
      timeoutMs: 10_000,
      signal: midQueryAbort.signal,
    });
    assert.equal(abortedQueryResult.errorCode, 'HEALTH_CHECK_ABORTED');
    await new Promise<void>((resolve) => {
      setTimeout(resolve, 40);
    });
    assert.equal(queryAbortPool.releaseCalls, 1);
    assert.deepEqual(queryAbortPool.destroyArgs, [true]);

    // 42P01 empty-DB fallback reopens read-only tx with SET LOCAL statement_timeout and commits cleanly
    class EmptyDatabasePool extends pg.Pool {
      public readonly destroyArgs: Array<boolean | Error | undefined> = [];
      public readonly executedSql: string[] = [];
      public releaseCalls = 0;

      public constructor() {
        super({ max: 1 });
      }

      public override connect(): never {
        const executedSql = this.executedSql;
        const releaseFn = (err?: boolean | Error): void => {
          this.releaseCalls += 1;
          this.destroyArgs.push(err);
        };
        return Promise.resolve({
          query: (sql: string) => {
            executedSql.push(sql);
            if (sql.includes('FROM schema_migrations')) {
              const err = new Error(
                'relation "schema_migrations" does not exist',
              ) as Error & {
                code: string;
              };
              err.code = '42P01';
              return Promise.reject(err);
            }
            if (sql.startsWith('SELECT current_database() AS database_name')) {
              return Promise.resolve({
                rows: [{ database_name: LEVEL3_TEST_DATABASE_NAME, ok: 1 }],
                rowCount: 1,
              });
            }
            return Promise.resolve({ rows: [], rowCount: 0 });
          },
          release: releaseFn,
        }) as never;
      }
    }

    const emptyPool = new EmptyDatabasePool();
    const emptyPoolHealth = await checkDatabaseHealth(emptyPool, { timeoutMs: 2_500 });
    assert.equal(emptyPoolHealth.connected, true);
    assert.equal(emptyPoolHealth.schemaReady, false);
    assert.equal(emptyPoolHealth.databaseName, LEVEL3_TEST_DATABASE_NAME);
    assert.equal(emptyPoolHealth.errorCode, 'SCHEMA_NOT_READY');
    assert.equal(emptyPool.releaseCalls, 1);
    assert.deepEqual(emptyPool.destroyArgs, [false]);
    assert.deepEqual(emptyPool.executedSql.slice(0, 4), [
      'BEGIN READ ONLY; SET LOCAL statement_timeout = 2500;',
      emptyPool.executedSql[1],
      'ROLLBACK; BEGIN READ ONLY; SET LOCAL statement_timeout = 2500;',
      'SELECT current_database() AS database_name, 1 AS ok;',
    ]);
    assert.equal(emptyPool.executedSql[4], 'COMMIT;');
  });

  void it('isolates NODE_ENV=production from local .env files, honors requireAuthSecrets: false, and validates TRUST_PROXY_HOPS', () => {
    const tempDir = mkdtempSync(path.join(os.tmpdir(), 'ransora-l3-env-iso-'));
    const tempEnvFile = path.join(tempDir, '.env');
    writeFileSync(
      tempEnvFile,
      [
        `DATABASE_URL=postgresql://devuser:devpass@localhost:5432/${LEVEL3_DEV_DATABASE_NAME}`,
        `TEST_DATABASE_URL=postgresql://devuser:devpass@localhost:5432/${LEVEL3_TEST_DATABASE_NAME}`,
        'JWT_ACCESS_SECRET=replace_with_min_32_char_random_access_secret',
        'JWT_REFRESH_SECRET=replace_with_min_32_char_random_refresh_secret',
        'CORS_ORIGIN=http://localhost:5173',
        'TRUST_PROXY=true',
        'TRUST_PROXY_HOPS=2',
      ].join('\n'),
      'utf8',
    );

    try {
      // 1. Production ignores local .env containing TEST_DATABASE_URL and placeholder JWT secrets
      const prodOperatorEnv = loadServerEnv(
        {
          NODE_ENV: 'production',
          DATABASE_URL:
            'postgresql://u:p@ep-direct.neon.tech:5432/neondb?sslmode=verify-full',
        },
        {
          requireAuthSecrets: false,
          requireCorsOrigins: false,
          dotenvFilePath: tempEnvFile,
        },
      );
      assert.equal(prodOperatorEnv.nodeEnv, 'production');
      assert.equal(prodOperatorEnv.testDatabaseUrl, undefined);
      assert.equal(prodOperatorEnv.jwt.accessSecret, undefined);
      assert.equal(prodOperatorEnv.jwt.refreshSecret, undefined);
      assert.deepEqual(prodOperatorEnv.corsOrigins, []);
      assert.equal(prodOperatorEnv.trustProxy, false);
      assert.equal(prodOperatorEnv.trustProxyHops, 0);

      // 2. Production web startup also ignores local .env (must fail on missing JWT secrets rather than reading placeholder .env)
      assert.throws(
        () =>
          loadServerEnv(
            {
              NODE_ENV: 'production',
              DATABASE_URL: 'postgresql://u:p@ep-direct.neon.tech:5432/neondb',
              CORS_ORIGIN: 'https://app.ransora.dev',
            },
            { dotenvFilePath: tempEnvFile },
          ),
        (err: unknown) =>
          err instanceof EnvConfigurationError &&
          err.message.includes('JWT_ACCESS_SECRET is required'),
      );

      // 3. Explicit TEST_DATABASE_URL in production is always rejected with DatabaseSafetyError
      assert.throws(
        () =>
          loadServerEnv(
            {
              NODE_ENV: 'production',
              DATABASE_URL: 'postgresql://u:p@ep-direct.neon.tech:5432/neondb',
              TEST_DATABASE_URL: `postgresql://u:p@localhost:5432/${LEVEL3_TEST_DATABASE_NAME}`,
            },
            { requireAuthSecrets: false, requireCorsOrigins: false },
          ),
        DatabaseSafetyError,
      );

      // 4. requireAuthSecrets: false skips validating leftover placeholder JWT strings in process env
      const ignoredPlaceholderJwt = loadServerEnv(
        {
          NODE_ENV: 'production',
          DATABASE_URL: 'postgresql://u:p@ep-direct.neon.tech:5432/neondb',
          JWT_ACCESS_SECRET: 'replace_with_min_32_char_random_access_secret',
          JWT_REFRESH_SECRET: 'short',
        },
        { requireAuthSecrets: false, requireCorsOrigins: false },
      );
      assert.equal(ignoredPlaceholderJwt.jwt.accessSecret, undefined);
      assert.equal(ignoredPlaceholderJwt.jwt.refreshSecret, undefined);

      // 5. Development/test environments still load local .env via loadWorkspaceEnvFile/loadServerEnv
      const devProcessCopy: NodeJS.ProcessEnv = { NODE_ENV: 'development' };
      const devEnv = loadServerEnv(devProcessCopy, {
        requireAuthSecrets: false,
        dotenvFilePath: tempEnvFile,
      });
      assert.equal(devEnv.devDbTarget.databaseName, LEVEL3_DEV_DATABASE_NAME);
      assert.equal(devEnv.testDbTarget?.databaseName, LEVEL3_TEST_DATABASE_NAME);
      assert.equal(devEnv.trustProxy, true);
      assert.equal(devEnv.trustProxyHops, 2);

      const directProdAttempt: NodeJS.ProcessEnv = { NODE_ENV: 'production' };
      loadWorkspaceEnvFile(tempEnvFile, directProdAttempt);
      assert.equal(directProdAttempt.DATABASE_URL, undefined);
      assert.equal(directProdAttempt.TEST_DATABASE_URL, undefined);

      // 6. TRUST_PROXY_HOPS validation bounds (1..5)
      for (const badHops of ['0', '6', '1.5', 'abc']) {
        assert.throws(
          () =>
            loadServerEnv(
              {
                NODE_ENV: 'production',
                DATABASE_URL: 'postgresql://u:p@ep-direct.neon.tech:5432/neondb',
                TRUST_PROXY: 'true',
                TRUST_PROXY_HOPS: badHops,
              },
              { requireAuthSecrets: false, requireCorsOrigins: false },
            ),
          EnvConfigurationError,
        );
      }
    } finally {
      rmSync(tempDir, { recursive: true, force: true });
    }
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
    const verifyProdEnv = loadVerifySchemaCliEnv(prodDbOnlyEnv);
    for (const cliConfig of [migrationEnv, bootstrapEnv, recoverEnv, verifyProdEnv]) {
      assert.equal(cliConfig.nodeEnv, 'production');
      assert.equal(cliConfig.devDbTarget.databaseName, 'ransora_managed_prod');
      assert.equal(cliConfig.testDatabaseUrl, undefined);
      assert.equal(cliConfig.jwt.accessSecret, undefined);
      assert.equal(cliConfig.jwt.refreshSecret, undefined);
      assert.deepEqual(cliConfig.corsOrigins, []);
    }

    // verifySchema requires TEST_DATABASE_URL in non-prod and forbids TEST_DATABASE_URL in prod
    assert.throws(
      () =>
        loadVerifySchemaCliEnv({
          NODE_ENV: 'development',
          DATABASE_URL: `postgresql://user:pass@localhost:5432/${LEVEL3_DEV_DATABASE_NAME}`,
        }),
      EnvConfigurationError,
    );
    assert.throws(
      () =>
        loadVerifySchemaCliEnv({
          ...prodDbOnlyEnv,
          TEST_DATABASE_URL: `postgresql://user:pass@localhost:5432/${LEVEL3_TEST_DATABASE_NAME}`,
        }),
      DatabaseSafetyError,
    );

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

  void it('isolates resolveInjectedNodeEnv from ambient process.env.NODE_ENV and honors injected ServerEnvConfig in getPool()', async () => {
    const previousNodeEnv = process.env.NODE_ENV;
    process.env.NODE_ENV = 'production';
    try {
      assert.equal(resolveInjectedNodeEnv({}), 'development');
      assert.equal(resolveInjectedNodeEnv({ NODE_ENV: 'test' }), 'test');
      assert.equal(resolveInjectedNodeEnv({ NODE_ENV: 'production' }), 'production');
    } finally {
      if (previousNodeEnv === undefined) {
        delete process.env.NODE_ENV;
      } else {
        process.env.NODE_ENV = previousNodeEnv;
      }
    }

    await closePool();
    try {
      const injectedEnv = loadServerEnv({
        NODE_ENV: 'test',
        DATABASE_URL: `postgresql://user:pass@localhost:5432/${LEVEL3_DEV_DATABASE_NAME}`,
        TEST_DATABASE_URL: `postgresql://user:pass@localhost:5432/${LEVEL3_TEST_DATABASE_NAME}`,
        JWT_ACCESS_SECRET: 'injected-env-access-secret-min-32bytes!',
        JWT_REFRESH_SECRET: 'injected-env-refresh-secret-min-32bytes!',
      });
      const pool = getPool(injectedEnv);
      assert.ok(pool instanceof pg.Pool);
      assert.equal(getActivePoolTargetDatabaseName(), LEVEL3_TEST_DATABASE_NAME);
    } finally {
      await closePool();
    }
  });

  void it('enforces Neon direct vs -pooler endpoint separation and safe advisory-lock cleanup across failures', async () => {
    const tempDir = mkdtempSync(path.join(os.tmpdir(), 'ransora-l3-neon-lock-'));
    writeFileSync(
      path.join(tempDir, '001_ddl_probe.sql'),
      'CREATE TABLE should_not_apply (id INT PRIMARY KEY);\n',
      'utf8',
    );

    try {
      // 1. Direct Neon hostnames accepted for migrations; normal app runtime still accepts -pooler
      const directHost = 'ep-cool-darkness-123456.us-east-2.aws.neon.tech';
      const directUrl = `postgresql://neon_user:SecretPass123@${directHost}:5432/neondb?sslmode=verify-full`;
      assert.equal(parsePgConnectionString(directUrl).host, directHost);
      assert.doesNotThrow(() => assertSafeMigrationConnectionHost(directHost));
      const directTarget = assertSafeMigrationConnectionUrl(directUrl);
      assert.equal(directTarget.host, directHost);

      const directCliEnv = loadMigrationCliEnv({
        NODE_ENV: 'production',
        DATABASE_URL: directUrl,
      });
      assert.equal(directCliEnv.devDbTarget.host, directHost);

      const pooledHost = 'ep-cool-darkness-123456-pooler.us-east-2.aws.neon.tech';
      const pooledUrl = `postgresql://neon_user:SecretPass123@${pooledHost}:5432/neondb?sslmode=verify-full`;
      assert.equal(parsePgConnectionString(pooledUrl).host, pooledHost);
      const appRuntimePoolerEnv = loadServerEnv({
        NODE_ENV: 'production',
        DATABASE_URL: pooledUrl,
        JWT_ACCESS_SECRET: 'prod-runtime-access-secret-key-32bytes!',
        JWT_REFRESH_SECRET: 'prod-runtime-refresh-secret-key-32bytes',
        CORS_ORIGIN: 'https://app.ransora.dev',
      });
      assert.equal(appRuntimePoolerEnv.devDbTarget.host, pooledHost);

      // 2. Known Neon -pooler hostnames rejected fail-closed for migrations (zero connect() or DDL)
      for (const blockedHost of [
        pooledHost,
        'ep-foo-pooler.c-2.eu-central-1.aws.neon.tech.',
        'EP-FOO-POOLER.us-east-1.aws.neon.tech',
        'pooler.ep-foo.us-east-2.aws.neon.tech',
      ]) {
        const blockedUrl = `postgresql://neon_user:SecretPass123@${blockedHost}:5432/neondb`;
        assert.equal(
          parsePgConnectionString(blockedUrl).host?.toLowerCase().replace(/\.+$/, ''),
          blockedHost.toLowerCase().replace(/\.+$/, ''),
        );
        assert.throws(
          () => assertSafeMigrationConnectionHost(blockedHost),
          DatabaseSafetyError,
        );
        assert.throws(
          () => assertSafeMigrationConnectionUrl(blockedUrl),
          DatabaseSafetyError,
        );
        assert.throws(
          () =>
            loadMigrationCliEnv({
              NODE_ENV: 'production',
              DATABASE_URL: blockedUrl,
            }),
          DatabaseSafetyError,
        );

        let connectCalls = 0;
        let ddlCalls = 0;
        const rejectConnectPool: MigrationPool = {
          options: { host: directHost },
          connect: () => {
            connectCalls += 1;
            ddlCalls += 1;
            return Promise.reject(new Error('Should never connect'));
          },
        };
        await assert.rejects(
          () =>
            runMigrations(rejectConnectPool, tempDir, {
              nodeEnv: 'production',
              expectedDatabaseName: 'neondb',
              connectionUrl: blockedUrl,
              connectionHost: blockedHost,
            }),
          DatabaseSafetyError,
        );
        assert.equal(connectCalls, 0);
        assert.equal(ddlCalls, 0);
      }

      // 3. pg-connection-string parser differentials (%2D, ?host=, ?hostaddr=, multi-host, options endpoint=-pooler)
      // must fail closed BEFORE pool.connect(), proving real driver destinations cannot bypass validation.
      const percentEncodedPoolerUrl =
        'postgresql://neon_user:SecretPass123@ep-cool-darkness-123456%2Dpooler.us-east-2.aws.neon.tech:5432/neondb';
      assert.equal(
        parsePgConnectionString(percentEncodedPoolerUrl).host,
        'ep-cool-darkness-123456-pooler.us-east-2.aws.neon.tech',
      );

      const queryHostLowerUrl = `postgresql://neon_user:SecretPass123@${directHost}:5432/neondb?host=${pooledHost}`;
      assert.equal(parsePgConnectionString(queryHostLowerUrl).host, pooledHost);

      const queryHostUpperUrl = `postgresql://neon_user:SecretPass123@${directHost}:5432/neondb?HOST=${pooledHost}`;
      assert.equal(parsePgConnectionString(queryHostUpperUrl).HOST, pooledHost);

      const queryHostAddrLowerUrl = `postgresql://neon_user:SecretPass123@${directHost}:5432/neondb?hostaddr=198.51.100.10`;
      assert.equal(
        parsePgConnectionString(queryHostAddrLowerUrl).hostaddr,
        '198.51.100.10',
      );

      const queryHostAddrUpperUrl = `postgresql://neon_user:SecretPass123@${directHost}:5432/neondb?HOSTADDR=198.51.100.10`;
      assert.equal(
        parsePgConnectionString(queryHostAddrUpperUrl).HOSTADDR,
        '198.51.100.10',
      );

      const multiHostUrl = `postgresql://neon_user:SecretPass123@${directHost},${pooledHost}:5432/neondb`;
      assert.equal(
        parsePgConnectionString(multiHostUrl).host,
        `${directHost},${pooledHost}`,
      );

      const optionsPoolerUrl = `postgresql://neon_user:SecretPass123@${directHost}:5432/neondb?options=endpoint%3Dep-cool-pooler`;
      assert.equal(
        parsePgConnectionString(optionsPoolerUrl).options,
        'endpoint=ep-cool-pooler',
      );

      for (const differentialBypassUrl of [
        percentEncodedPoolerUrl,
        queryHostLowerUrl,
        queryHostUpperUrl,
        queryHostAddrLowerUrl,
        queryHostAddrUpperUrl,
        multiHostUrl,
        optionsPoolerUrl,
      ]) {
        assert.throws(
          () => assertSafeMigrationConnectionUrl(differentialBypassUrl),
          DatabaseSafetyError,
        );
        assert.throws(
          () =>
            loadMigrationCliEnv({
              NODE_ENV: 'production',
              DATABASE_URL: differentialBypassUrl,
            }),
          DatabaseSafetyError,
        );

        let bypassConnectCalls = 0;
        let bypassDdlCalls = 0;
        const rejectBypassPool: MigrationPool = {
          options: { host: directHost },
          connect: () => {
            bypassConnectCalls += 1;
            bypassDdlCalls += 1;
            return Promise.reject(new Error('Should never connect'));
          },
        };
        await assert.rejects(
          () =>
            runMigrations(rejectBypassPool, tempDir, {
              nodeEnv: 'production',
              expectedDatabaseName: 'neondb',
              connectionUrl: differentialBypassUrl,
            }),
          DatabaseSafetyError,
        );
        assert.equal(bypassConnectCalls, 0);
        assert.equal(bypassDdlCalls, 0);
      }

      // 4. Invalid or empty database hostnames rejected safely before pool.connect()
      for (const badHost of [
        '',
        '   ',
        'ep-foo%2Dpooler.us-east-2.aws.neon.tech',
        `${directHost},${pooledHost}`,
      ]) {
        assert.throws(
          () => assertSafeMigrationConnectionHost(badHost),
          DatabaseSafetyError,
        );
      }
      for (const badUrl of [
        '',
        'postgresql://u:p@:5432/neondb',
        'postgresql:///neondb',
        'not-a-uri',
      ]) {
        assert.throws(
          () => assertSafeMigrationConnectionUrl(badUrl),
          EnvConfigurationError,
        );
      }

      // 5. Startup options / endpoint-routing validation against pg-connection-string & pg@8.23.1 ConnectionParameters
      const unsafeOptionsVectors = [
        'endpoint=ep-example-pooler',
        '-c endpoint=ep-example-pooler',
        '--endpoint=ep-example-pooler',
        '-cendpoint=ep-example-pooler',
        'project=ep-example-pooler',
        "-c endpoint='ep-example-pooler'",
        '-c endpoint="ep-example-pooler"',
        'endpoint=ep-a endpoint=ep-example-pooler',
        'endpoint=ep-a endpoint=ep-b',
        '--endpoint',
        '-c',
        "-c endpoint='ep-example-pooler",
      ] as const;

      for (const rawOpt of unsafeOptionsVectors) {
        assert.throws(() => assertSafeMigrationOptionsValue(rawOpt), DatabaseSafetyError);
      }

      const unsafeOptionUrls = [
        `postgresql://neon_user:SecretPass123@${directHost}:5432/neondb?options=endpoint=ep-example-pooler`,
        `postgresql://neon_user:SecretPass123@${directHost}:5432/neondb?options=-c%20endpoint%3Dep-example-pooler`,
        `postgresql://neon_user:SecretPass123@${directHost}:5432/neondb?options=-c+endpoint%3Dep-example-pooler`,
        `postgresql://neon_user:SecretPass123@${directHost}:5432/neondb?options=--endpoint%3Dep-example-pooler`,
        `postgresql://neon_user:SecretPass123@${directHost}:5432/neondb?options=-cendpoint%3Dep-example-pooler`,
        `postgresql://neon_user:SecretPass123@${directHost}:5432/neondb?options=project%3Dep-example-pooler`,
        `postgresql://neon_user:SecretPass123@${directHost}:5432/neondb?options=-c%20endpoint%3D%27ep-example-pooler%27`,
        `postgresql://neon_user:SecretPass123@${directHost}:5432/neondb?options=endpoint%3Dep-a&options=project%3Dep-b`,
        `postgresql://neon_user:SecretPass123@${directHost}:5432/neondb?options=search_path%3Dpublic&options=endpoint%3Dep-example-pooler`,
      ] as const;

      for (const optUrl of unsafeOptionUrls) {
        const parsedOpt = inspectPgClientParameters({ connectionString: optUrl });
        assert.equal(parsedOpt.host, directHost);
        assert.equal(typeof parsedOpt.options, 'string');
        assert.throws(
          () => assertSafeMigrationConnectionUrl(optUrl),
          DatabaseSafetyError,
        );
        assert.throws(
          () =>
            loadMigrationCliEnv({
              NODE_ENV: 'production',
              DATABASE_URL: optUrl,
            }),
          DatabaseSafetyError,
        );

        let connectCalls = 0;
        let ddlCalls = 0;
        const rejectOptPool: MigrationPool = {
          options: { connectionString: optUrl },
          connect: () => {
            connectCalls += 1;
            ddlCalls += 1;
            return Promise.reject(new Error('Should never connect'));
          },
        };
        await assert.rejects(
          () =>
            runMigrations(rejectOptPool, tempDir, {
              nodeEnv: 'production',
              expectedDatabaseName: 'neondb',
              connectionUrl: optUrl,
            }),
          DatabaseSafetyError,
        );
        assert.equal(connectCalls, 0);
        assert.equal(ddlCalls, 0);
      }

      // Safe PostgreSQL GUCs (search_path, statement_timeout) and direct Neon endpoint options remain allowed
      for (const safeOptUrl of [
        `postgresql://neon_user:SecretPass123@${directHost}:5432/neondb?options=-c%20search_path%3Dpublic`,
        `postgresql://neon_user:SecretPass123@${directHost}:5432/neondb?options=-c%20search_path%3Dpublic,app%20-c%20statement_timeout%3D5000`,
        `postgresql://neon_user:SecretPass123@${directHost}:5432/neondb?options=endpoint%3Dep-cool-darkness-123456`,
        `postgresql://neon_user:SecretPass123@${directHost}:5432/neondb?options=-c%20endpoint%3Dep-cool-darkness-123456`,
        `postgresql://neon_user:SecretPass123@${directHost}:5432/neondb?options=--endpoint%3Dep-cool-darkness-123456`,
      ]) {
        assert.doesNotThrow(() => assertSafeMigrationConnectionUrl(safeOptUrl));
      }

      // 6. Ambient process.env.PGOPTIONS vs injected envSource isolation against real pg@8.23.1 ConnectionParameters
      const savedPgOptions = process.env.PGOPTIONS;
      try {
        // Direct URL with no PGOPTIONS -> accepted
        delete process.env.PGOPTIONS;
        assert.equal(
          inspectPgClientParameters({ connectionString: directUrl }).options,
          undefined,
        );
        assert.equal(assertSafeMigrationProcessOptions(undefined), null);
        assert.doesNotThrow(() =>
          loadMigrationCliEnv({ NODE_ENV: 'production', DATABASE_URL: directUrl }),
        );

        // Direct URL with empty / whitespace-only PGOPTIONS -> accepted
        for (const blankOpt of ['', '   ']) {
          process.env.PGOPTIONS = blankOpt;
          assert.doesNotThrow(() =>
            loadMigrationCliEnv({
              NODE_ENV: 'production',
              DATABASE_URL: directUrl,
              PGOPTIONS: blankOpt,
            }),
          );
        }

        // Direct URL with safe PGOPTIONS -> accepted
        for (const safeEnvOpt of [
          '-c search_path=public',
          'endpoint=ep-cool-darkness-123456',
        ]) {
          process.env.PGOPTIONS = safeEnvOpt;
          assert.equal(
            inspectPgClientParameters({ connectionString: directUrl }).options,
            safeEnvOpt,
          );
          assert.doesNotThrow(() =>
            loadMigrationCliEnv({
              NODE_ENV: 'production',
              DATABASE_URL: directUrl,
              PGOPTIONS: safeEnvOpt,
            }),
          );
        }

        // Direct URL with unsafe ambient PGOPTIONS -> proven inherited by pg@8.23.1 and rejected pre-connect
        for (const unsafeAmbientOpt of [
          'endpoint=ep-example-pooler',
          '--endpoint=ep-example-pooler',
          '-cendpoint=ep-example-pooler',
          'project=ep-example-pooler',
          "-c endpoint='ep-example-pooler'",
        ]) {
          process.env.PGOPTIONS = unsafeAmbientOpt;
          assert.equal(
            inspectPgClientParameters({ connectionString: directUrl }).options,
            unsafeAmbientOpt,
          );
          assert.throws(
            () =>
              loadMigrationCliEnv({
                NODE_ENV: 'production',
                DATABASE_URL: directUrl,
              }),
            DatabaseSafetyError,
          );

          let connectCalls = 0;
          let ddlCalls = 0;
          const rejectAmbientPool: MigrationPool = {
            options: { connectionString: directUrl },
            connect: () => {
              connectCalls += 1;
              ddlCalls += 1;
              return Promise.reject(new Error('Should never connect'));
            },
          };
          await assert.rejects(
            () =>
              runMigrations(rejectAmbientPool, tempDir, {
                nodeEnv: 'production',
                expectedDatabaseName: 'neondb',
                connectionUrl: directUrl,
                envSource: {
                  NODE_ENV: 'production',
                  DATABASE_URL: directUrl,
                  PGOPTIONS: '-c search_path=public',
                },
              }),
            DatabaseSafetyError,
          );
          assert.equal(connectCalls, 0);
          assert.equal(ddlCalls, 0);
        }

        // Omitted injected PGOPTIONS permits safe ambient PGOPTIONS (search_path, statement_timeout)
        process.env.PGOPTIONS = '-c search_path=public -c statement_timeout=5000';
        assert.doesNotThrow(() =>
          loadMigrationCliEnv({
            NODE_ENV: 'production',
            DATABASE_URL: directUrl,
          }),
        );

        // Explicitly blank injected PGOPTIONS conflicts with non-empty safe ambient PGOPTIONS -> rejected pre-connect
        for (const explicitBlank of ['', '   ']) {
          assert.throws(
            () =>
              loadMigrationCliEnv({
                NODE_ENV: 'production',
                DATABASE_URL: directUrl,
                PGOPTIONS: explicitBlank,
              }),
            DatabaseSafetyError,
          );

          let blankConflictConnectCalls = 0;
          let blankConflictDdlCalls = 0;
          const blankConflictPool: MigrationPool = {
            options: { connectionString: directUrl },
            connect: () => {
              blankConflictConnectCalls += 1;
              blankConflictDdlCalls += 1;
              return Promise.reject(new Error('Should never connect'));
            },
          };
          await assert.rejects(
            () =>
              runMigrations(blankConflictPool, tempDir, {
                nodeEnv: 'production',
                expectedDatabaseName: 'neondb',
                connectionUrl: directUrl,
                envSource: {
                  NODE_ENV: 'production',
                  DATABASE_URL: directUrl,
                  PGOPTIONS: explicitBlank,
                },
              }),
            DatabaseSafetyError,
          );
          assert.equal(blankConflictConnectCalls, 0);
          assert.equal(blankConflictDdlCalls, 0);
        }

        // Explicitly blank injected PGOPTIONS with unsafe ambient PGOPTIONS -> always rejected
        process.env.PGOPTIONS = 'endpoint=ep-example-pooler';
        assert.throws(
          () =>
            loadMigrationCliEnv({
              NODE_ENV: 'production',
              DATABASE_URL: directUrl,
              PGOPTIONS: '',
            }),
          DatabaseSafetyError,
        );

        // Safe injected PGOPTIONS that conflicts with different safe ambient PGOPTIONS -> fails closed
        process.env.PGOPTIONS = '-c search_path=public';
        assert.throws(
          () =>
            loadMigrationCliEnv({
              NODE_ENV: 'production',
              DATABASE_URL: directUrl,
              PGOPTIONS: '-c search_path=app',
            }),
          DatabaseSafetyError,
        );

        let conflictConnectCalls = 0;
        let conflictDdlCalls = 0;
        const rejectConflictPool: MigrationPool = {
          options: { connectionString: directUrl },
          connect: () => {
            conflictConnectCalls += 1;
            conflictDdlCalls += 1;
            return Promise.reject(new Error('Should never connect'));
          },
        };
        await assert.rejects(
          () =>
            runMigrations(rejectConflictPool, tempDir, {
              nodeEnv: 'production',
              expectedDatabaseName: 'neondb',
              connectionUrl: directUrl,
              envSource: {
                NODE_ENV: 'production',
                DATABASE_URL: directUrl,
                PGOPTIONS: '-c search_path=app',
              },
            }),
          DatabaseSafetyError,
        );
        assert.equal(conflictConnectCalls, 0);
        assert.equal(conflictDdlCalls, 0);

        // Unsafe injected PGOPTIONS with unset ambient process.env.PGOPTIONS -> rejected in both CLI env and runMigrations
        delete process.env.PGOPTIONS;
        assert.throws(
          () =>
            loadMigrationCliEnv({
              NODE_ENV: 'production',
              DATABASE_URL: directUrl,
              PGOPTIONS: '--endpoint=ep-example-pooler',
            }),
          DatabaseSafetyError,
        );
        {
          let unsafeInjConnectCalls = 0;
          let unsafeInjDdlCalls = 0;
          const unsafeInjPool: MigrationPool = {
            options: { connectionString: directUrl },
            connect: () => {
              unsafeInjConnectCalls += 1;
              unsafeInjDdlCalls += 1;
              return Promise.reject(new Error('Should never connect'));
            },
          };
          await assert.rejects(
            () =>
              runMigrations(unsafeInjPool, tempDir, {
                nodeEnv: 'production',
                expectedDatabaseName: 'neondb',
                connectionUrl: directUrl,
                envSource: {
                  NODE_ENV: 'production',
                  DATABASE_URL: directUrl,
                  PGOPTIONS: '--endpoint=ep-example-pooler',
                },
              }),
            DatabaseSafetyError,
          );
          assert.equal(unsafeInjConnectCalls, 0);
          assert.equal(unsafeInjDdlCalls, 0);
        }
      } finally {
        if (savedPgOptions === undefined) {
          delete process.env.PGOPTIONS;
        } else {
          process.env.PGOPTIONS = savedPgOptions;
        }
      }

      // 7. connectionUrl / connectionHost / actual pg.Pool & ambient PGHOST/PGPORT/PGDATABASE consistency enforcement
      assert.equal(
        normalizeMigrationHostname(` ${directHost.toUpperCase()}. `),
        directHost,
      );

      // Matching direct URL and normalized connectionHost passes pre-connection validation
      {
        let connectCalls = 0;
        const precheckPassPool: MigrationPool = {
          options: { connectionString: directUrl },
          connect: () => {
            connectCalls += 1;
            return Promise.reject(new Error('PRECHECK_PASSED_REACHED_CONNECT'));
          },
        };
        await assert.rejects(
          () =>
            runMigrations(precheckPassPool, tempDir, {
              nodeEnv: 'production',
              expectedDatabaseName: 'neondb',
              connectionUrl: directUrl,
              connectionHost: `${directHost.toUpperCase()}.`,
            }),
          /PRECHECK_PASSED_REACHED_CONNECT/,
        );
        assert.equal(connectCalls, 1);
      }

      // Unconfigured custom wrapper omitting pool.options cannot bypass even when caller metadata is direct
      {
        let wrapperConnectCalls = 0;
        let wrapperDdlCalls = 0;
        const unconfiguredWrapper: MigrationPool = {
          connect: () => {
            wrapperConnectCalls += 1;
            wrapperDdlCalls += 1;
            return Promise.reject(new Error('Should never connect'));
          },
        };
        await assert.rejects(
          () =>
            runMigrations(unconfiguredWrapper, tempDir, {
              nodeEnv: 'production',
              expectedDatabaseName: 'neondb',
              connectionUrl: directUrl,
              connectionHost: directHost,
            }),
          DatabaseSafetyError,
        );
        assert.equal(wrapperConnectCalls, 0);
        assert.equal(wrapperDdlCalls, 0);
      }

      // Mismatched or omitted connection details fail closed before pool.connect()
      const otherDirectHost = 'ep-other-direct-999999.us-east-2.aws.neon.tech';
      const otherDirectUrl = `postgresql://neon_user:SecretPass123@${otherDirectHost}:5432/neondb?sslmode=verify-full`;
      for (const inconsistentOpts of [
        {
          connectionUrl: directUrl,
          connectionHost: otherDirectHost,
        },
        {
          connectionUrl: directUrl,
          connectionHost: pooledHost,
        },
        {
          connectionUrl: pooledUrl,
          connectionHost: directHost,
        },
        {
          connectionUrl: '',
          connectionHost: directHost,
        },
        {
          connectionUrl: directUrl,
          connectionHost: '   ',
        },
      ]) {
        let connectCalls = 0;
        let ddlCalls = 0;
        const rejectConsistencyPool: MigrationPool = {
          options: { connectionString: directUrl },
          connect: () => {
            connectCalls += 1;
            ddlCalls += 1;
            return Promise.reject(new Error('Should never connect'));
          },
        };
        await assert.rejects(
          () =>
            runMigrations(rejectConsistencyPool, tempDir, {
              nodeEnv: 'production',
              expectedDatabaseName: 'neondb',
              ...inconsistentOpts,
            }),
          (err: unknown) =>
            err instanceof DatabaseSafetyError || err instanceof EnvConfigurationError,
        );
        assert.equal(connectCalls, 0);
        assert.equal(ddlCalls, 0);
      }

      // Real pg.Pool instances: effective driver precedence (PGHOST, PGPORT, PGDATABASE, PGUSER, ?port= overrides)
      const savedPgHost = process.env.PGHOST;
      const savedPgPort = process.env.PGPORT;
      const savedPgDatabase = process.env.PGDATABASE;
      const savedPgUser = process.env.PGUSER;
      const pooledPgPool = new pg.Pool({ connectionString: pooledUrl });
      const emptyPgPool = new pg.Pool({});
      const matchingDirectPgPool = new pg.Pool({ connectionString: directUrl });
      const mismatchedUrlPgPool = new pg.Pool({ connectionString: otherDirectUrl });
      const mismatchedHostPgPool = new pg.Pool({
        host: otherDirectHost,
        database: 'neondb',
      });
      const noPortDirectUrl = `postgresql://neon_user:SecretPass123@${directHost}/neondb?sslmode=verify-full`;
      const noPortPgPool = new pg.Pool({ connectionString: noPortDirectUrl });
      const noPortExplicit5432Pool = new pg.Pool({
        connectionString: noPortDirectUrl,
        port: 5432,
      });
      const noDbHostPgPool = new pg.Pool({ host: directHost });
      const hostOnlyExplicit5432Pool = new pg.Pool({
        host: directHost,
        port: 5432,
      });
      const hostOnlyExplicitFullPool = new pg.Pool({
        host: directHost,
        port: 5432,
        database: 'neondb',
      });
      const queryPortOverrideUrls = [
        `${directUrl}&port=6432`,
        `${directUrl}&port=5432&port=6432`,
        `${directUrl}&%70ort=6432`,
        `${directUrl}&%50ORT=6432`,
      ] as const;
      const queryPortPools = queryPortOverrideUrls.map(
        (u) => new pg.Pool({ connectionString: u }),
      );
      try {
        for (const realPool of [
          pooledPgPool,
          emptyPgPool,
          mismatchedUrlPgPool,
          mismatchedHostPgPool,
        ]) {
          let connectCalls = 0;
          const origConnect = realPool.connect.bind(realPool);
          realPool.connect = ((...args: Parameters<typeof origConnect>) => {
            connectCalls += 1;
            return origConnect(...args);
          }) as typeof realPool.connect;

          await assert.rejects(
            () =>
              runMigrations(realPool, tempDir, {
                nodeEnv: 'production',
                expectedDatabaseName: 'neondb',
                ...(realPool === mismatchedUrlPgPool || realPool === mismatchedHostPgPool
                  ? { connectionUrl: directUrl, connectionHost: directHost }
                  : {}),
              }),
            DatabaseSafetyError,
          );
          assert.equal(connectCalls, 0);
        }

        // Phase 7.5K Finding 3 regression: query-string ?port= overrides (including repeated & percent-encoded) fail closed pre-connect
        assert.equal(parsePgConnectionString(queryPortOverrideUrls[0]).port, '6432');
        assert.equal(parsePgConnectionString(queryPortOverrideUrls[2]).port, '6432');
        for (let idx = 0; idx < queryPortOverrideUrls.length; idx += 1) {
          const qpUrl = queryPortOverrideUrls[idx]!;
          const qpPool = queryPortPools[idx]!;
          assert.equal(
            resolveEffectivePgPoolParameters(qpPool).port,
            idx < 3 ? 6432 : 5432,
          );
          assert.throws(
            () => assertSafeMigrationConnectionUrl(qpUrl),
            DatabaseSafetyError,
          );
          assert.throws(
            () =>
              loadMigrationCliEnv({
                NODE_ENV: 'production',
                DATABASE_URL: qpUrl,
              }),
            DatabaseSafetyError,
          );

          let qpPoolConnectCalls = 0;
          qpPool.connect = (() => {
            qpPoolConnectCalls += 1;
            return Promise.reject(new Error('Should never connect'));
          }) as typeof qpPool.connect;
          await assert.rejects(
            () =>
              runMigrations(qpPool, tempDir, {
                nodeEnv: 'production',
                expectedDatabaseName: 'neondb',
                connectionUrl: qpUrl,
              }),
            DatabaseSafetyError,
          );
          assert.equal(qpPoolConnectCalls, 0);

          let qpMockConnectCalls = 0;
          let qpMockDdlCalls = 0;
          const qpMockPool: MigrationPool = {
            options: { connectionString: directUrl },
            connect: () => {
              qpMockConnectCalls += 1;
              qpMockDdlCalls += 1;
              return Promise.reject(new Error('Should never connect'));
            },
          };
          await assert.rejects(
            () =>
              runMigrations(qpMockPool, tempDir, {
                nodeEnv: 'production',
                expectedDatabaseName: 'neondb',
                connectionUrl: qpUrl,
              }),
            DatabaseSafetyError,
          );
          assert.equal(qpMockConnectCalls, 0);
          assert.equal(qpMockDdlCalls, 0);
        }

        // Phase 7.5I Finding 1 regression: real pg.Pool({}) with ambient pooled PGHOST + direct caller metadata MUST fail closed
        process.env.PGHOST = pooledHost;
        assert.equal(inspectPgClientParameters(emptyPgPool.options).host, pooledHost);
        {
          let emptyPoolConnectCalls = 0;
          emptyPgPool.connect = (() => {
            emptyPoolConnectCalls += 1;
            return Promise.reject(new Error('Should never connect'));
          }) as typeof emptyPgPool.connect;

          await assert.rejects(
            () =>
              runMigrations(emptyPgPool, tempDir, {
                nodeEnv: 'production',
                expectedDatabaseName: 'neondb',
                connectionUrl: directUrl,
                connectionHost: directHost,
              }),
            DatabaseSafetyError,
          );
          assert.equal(emptyPoolConnectCalls, 0);
        }

        // Real pg.Pool({}) with ambient direct PGHOST + different caller metadata MUST also fail closed
        process.env.PGHOST = directHost;
        assert.equal(inspectPgClientParameters(emptyPgPool.options).host, directHost);
        {
          let emptyDirectCalls = 0;
          emptyPgPool.connect = (() => {
            emptyDirectCalls += 1;
            return Promise.reject(new Error('Should never connect'));
          }) as typeof emptyPgPool.connect;

          await assert.rejects(
            () =>
              runMigrations(emptyPgPool, tempDir, {
                nodeEnv: 'production',
                expectedDatabaseName: 'neondb',
                connectionUrl: otherDirectUrl,
                connectionHost: otherDirectHost,
              }),
            DatabaseSafetyError,
          );
          assert.equal(emptyDirectCalls, 0);
        }
        delete process.env.PGHOST;

        // Real pg.Pool configured with validated direct connectionString & matching metadata passes pre-checks
        {
          let matchConnectCalls = 0;
          matchingDirectPgPool.connect = (() => {
            matchConnectCalls += 1;
            return Promise.reject(new Error('REAL_DIRECT_POOL_PRECHECK_PASSED'));
          }) as typeof matchingDirectPgPool.connect;

          await assert.rejects(
            () =>
              runMigrations(matchingDirectPgPool, tempDir, {
                nodeEnv: 'production',
                expectedDatabaseName: 'neondb',
                connectionUrl: directUrl,
                connectionHost: directHost,
              }),
            /REAL_DIRECT_POOL_PRECHECK_PASSED/,
          );
          assert.equal(matchConnectCalls, 1);
        }

        // Phase 7.5K Finding 1 regression: missing URL port + separate pool.options.port: 5432 is overwritten by pg-connection-string and inherits PGPORT=6432
        process.env.PGPORT = '6432';
        assert.equal(resolveEffectivePgPoolParameters(noPortExplicit5432Pool).port, 6432);
        assert.equal(
          inspectPgClientParameters(noPortExplicit5432Pool.options).port,
          6432,
        );
        assert.equal(inspectPgClientParameters(noPortPgPool.options).port, 6432);
        assert.equal(inspectPgClientParameters(matchingDirectPgPool.options).port, 5432);
        {
          let overwritePortCalls = 0;
          noPortExplicit5432Pool.connect = (() => {
            overwritePortCalls += 1;
            return Promise.reject(new Error('Should never connect'));
          }) as typeof noPortExplicit5432Pool.connect;

          await assert.rejects(
            () =>
              runMigrations(noPortExplicit5432Pool, tempDir, {
                nodeEnv: 'production',
                expectedDatabaseName: 'neondb',
                connectionUrl: noPortDirectUrl,
              }),
            DatabaseSafetyError,
          );
          assert.equal(overwritePortCalls, 0);

          let noPortCalls = 0;
          noPortPgPool.connect = (() => {
            noPortCalls += 1;
            return Promise.reject(new Error('Should never connect'));
          }) as typeof noPortPgPool.connect;

          await assert.rejects(
            () =>
              runMigrations(noPortPgPool, tempDir, {
                nodeEnv: 'production',
                expectedDatabaseName: 'neondb',
                connectionUrl: noPortDirectUrl,
              }),
            DatabaseSafetyError,
          );
          assert.equal(noPortCalls, 0);

          // Invalid non-numeric PGPORT resolves to NaN and is rejected pre-connect
          process.env.PGPORT = 'not-a-port';
          await assert.rejects(
            () =>
              runMigrations(noPortPgPool, tempDir, {
                nodeEnv: 'production',
                expectedDatabaseName: 'neondb',
                connectionUrl: noPortDirectUrl,
              }),
            DatabaseSafetyError,
          );
          assert.equal(noPortCalls, 0);

          // Explicit :5432 in connectionString prevents PGPORT fallback cleanly
          process.env.PGPORT = '6432';
          let explicitPortCalls = 0;
          matchingDirectPgPool.connect = (() => {
            explicitPortCalls += 1;
            return Promise.reject(new Error('EXPLICIT_PORT_PASSED_PRECHECK'));
          }) as typeof matchingDirectPgPool.connect;

          await assert.rejects(
            () =>
              runMigrations(matchingDirectPgPool, tempDir, {
                nodeEnv: 'production',
                expectedDatabaseName: 'neondb',
                connectionUrl: directUrl,
                connectionHost: directHost,
              }),
            /EXPLICIT_PORT_PASSED_PRECHECK/,
          );
          assert.equal(explicitPortCalls, 1);
        }
        delete process.env.PGPORT;

        // Real pg.Pool omitting database inherits ambient PGDATABASE and rejects protected / mismatched targets pre-connect
        for (const forbiddenOrMismatchDb of ['ransora_devtrace', 'other_db']) {
          process.env.PGDATABASE = forbiddenOrMismatchDb;
          assert.equal(
            inspectPgClientParameters(noDbHostPgPool.options).database,
            forbiddenOrMismatchDb,
          );
          let noDbCalls = 0;
          noDbHostPgPool.connect = (() => {
            noDbCalls += 1;
            return Promise.reject(new Error('Should never connect'));
          }) as typeof noDbHostPgPool.connect;

          await assert.rejects(
            () =>
              runMigrations(noDbHostPgPool, tempDir, {
                nodeEnv: 'production',
                expectedDatabaseName: 'neondb',
                connectionHost: directHost,
              }),
            DatabaseSafetyError,
          );
          assert.equal(noDbCalls, 0);
        }
        delete process.env.PGDATABASE;

        // Phase 7.5K Finding 2 regression: host-only pool omitting database inherits protected/test DB from PGUSER and rejects pre-connect
        for (const badFallbackUser of ['ransora_devtrace', 'custom_app_test']) {
          process.env.PGUSER = badFallbackUser;
          assert.equal(
            resolveEffectivePgPoolParameters(hostOnlyExplicit5432Pool).database,
            badFallbackUser,
          );
          assert.equal(
            inspectPgClientParameters(hostOnlyExplicit5432Pool.options).database,
            badFallbackUser,
          );
          let pgUserFallbackCalls = 0;
          hostOnlyExplicit5432Pool.connect = (() => {
            pgUserFallbackCalls += 1;
            return Promise.reject(new Error('Should never connect'));
          }) as typeof hostOnlyExplicit5432Pool.connect;

          await assert.rejects(
            () =>
              runMigrations(hostOnlyExplicit5432Pool, tempDir, {
                nodeEnv: 'production',
                expectedDatabaseName:
                  badFallbackUser === 'custom_app_test' ? 'custom_app_test' : 'neondb',
                connectionHost: directHost,
              }),
            DatabaseSafetyError,
          );
          assert.equal(pgUserFallbackCalls, 0);
        }

        // Legitimate host-only pool with explicit host/port/database resists conflicting PG* env overrides and passes pre-checks
        process.env.PGHOST = pooledHost;
        process.env.PGPORT = '6432';
        process.env.PGDATABASE = 'ransora_devtrace';
        process.env.PGUSER = 'ransora_devtrace';
        assert.deepEqual(resolveEffectivePgPoolParameters(hostOnlyExplicitFullPool), {
          host: directHost,
          port: 5432,
          database: 'neondb',
          options: undefined,
        });
        {
          let hostOnlyFullCalls = 0;
          hostOnlyExplicitFullPool.connect = (() => {
            hostOnlyFullCalls += 1;
            return Promise.reject(new Error('HOST_ONLY_EXPLICIT_FULL_PASSED'));
          }) as typeof hostOnlyExplicitFullPool.connect;

          await assert.rejects(
            () =>
              runMigrations(hostOnlyExplicitFullPool, tempDir, {
                nodeEnv: 'production',
                expectedDatabaseName: 'neondb',
                connectionHost: directHost,
              }),
            /HOST_ONLY_EXPLICIT_FULL_PASSED/,
          );
          assert.equal(hostOnlyFullCalls, 1);
        }
      } finally {
        if (savedPgHost === undefined) {
          delete process.env.PGHOST;
        } else {
          process.env.PGHOST = savedPgHost;
        }
        if (savedPgPort === undefined) {
          delete process.env.PGPORT;
        } else {
          process.env.PGPORT = savedPgPort;
        }
        if (savedPgDatabase === undefined) {
          delete process.env.PGDATABASE;
        } else {
          process.env.PGDATABASE = savedPgDatabase;
        }
        if (savedPgUser === undefined) {
          delete process.env.PGUSER;
        } else {
          process.env.PGUSER = savedPgUser;
        }
        await pooledPgPool.end();
        await emptyPgPool.end();
        await matchingDirectPgPool.end();
        await mismatchedUrlPgPool.end();
        await mismatchedHostPgPool.end();
        await noPortPgPool.end();
        await noPortExplicit5432Pool.end();
        await noDbHostPgPool.end();
        await hostOnlyExplicit5432Pool.end();
        await hostOnlyExplicitFullPool.end();
        for (const qpPool of queryPortPools) {
          await qpPool.end();
        }
      }

      // 7b. Phase 7.5N regressions: custom Client overrides, explicit production DB identity,
      //     TOCTOU drift across file read, pre-warmed production pools, and acquired client checks.
      class CustomMigrationClient extends pg.Client {}
      const customOptionClientPool = new pg.Pool({
        connectionString: directUrl,
        Client: CustomMigrationClient,
      });
      const customPropertyClientPool = new pg.Pool({
        connectionString: directUrl,
      });
      (customPropertyClientPool as unknown as { Client: unknown }).Client =
        CustomMigrationClient;
      const toctouPgPool = new pg.Pool({ connectionString: directUrl });
      const prewarmedProdPgPool = new pg.Pool({ connectionString: directUrl });
      const prewarmedTestPgPool = new pg.Pool({
        connectionString: `postgresql://user:pass@localhost:5432/${LEVEL3_TEST_DATABASE_NAME}`,
      });
      const prodHostOnlyNoDbPool = new pg.Pool({ host: directHost, port: 5432 });

      const savedPgUser75n = process.env.PGUSER;
      const savedPgDb75n = process.env.PGDATABASE;

      try {
        // 7b.1 Custom pg.Client subclass via pool options or mutated pool.Client property rejected pre-connect
        for (const customPool of [customOptionClientPool, customPropertyClientPool]) {
          let customConnectCalls = 0;
          customPool.connect = (() => {
            customConnectCalls += 1;
            return Promise.reject(new Error('Should never connect custom Client pool'));
          }) as typeof customPool.connect;

          await assert.rejects(
            () =>
              runMigrations(customPool, tempDir, {
                nodeEnv: 'production',
                expectedDatabaseName: 'neondb',
                connectionUrl: directUrl,
              }),
            DatabaseSafetyError,
          );
          assert.equal(customConnectCalls, 0);
        }

        // Custom non-pg.Pool wrapper carrying custom Client reference also rejected pre-connect
        for (const wrapperWithCustomClient of [
          {
            options: {
              host: directHost,
              Client: CustomMigrationClient,
            },
            connect: () => Promise.reject(new Error('Should never connect')),
          } satisfies MigrationPool,
          {
            Client: CustomMigrationClient,
            options: {
              host: directHost,
            },
            connect: () => Promise.reject(new Error('Should never connect')),
          } satisfies MigrationPool,
        ]) {
          let wrapperClientConnects = 0;
          wrapperWithCustomClient.connect = () => {
            wrapperClientConnects += 1;
            return Promise.reject(new Error('Should never connect'));
          };
          await assert.rejects(
            () =>
              runMigrations(wrapperWithCustomClient, tempDir, {
                nodeEnv: 'production',
                expectedDatabaseName: 'neondb',
              }),
            DatabaseSafetyError,
          );
          assert.equal(wrapperClientConnects, 0);
        }

        // 7b.2 Production host-only pool omitting explicit DB identity fails closed even with non-protected PGUSER/PGDATABASE
        delete process.env.PGDATABASE;
        process.env.PGUSER = 'ops_user';
        {
          let hostOnlyNoDbConnects = 0;
          prodHostOnlyNoDbPool.connect = (() => {
            hostOnlyNoDbConnects += 1;
            return Promise.reject(new Error('Should never connect'));
          }) as typeof prodHostOnlyNoDbPool.connect;

          await assert.rejects(
            () =>
              runMigrations(prodHostOnlyNoDbPool, tempDir, {
                nodeEnv: 'production',
                connectionHost: directHost,
              }),
            DatabaseSafetyError,
          );
          assert.equal(hostOnlyNoDbConnects, 0);

          process.env.PGDATABASE = 'neondb';
          await assert.rejects(
            () =>
              runMigrations(prodHostOnlyNoDbPool, tempDir, {
                nodeEnv: 'production',
                connectionHost: directHost,
              }),
            DatabaseSafetyError,
          );
          assert.equal(hostOnlyNoDbConnects, 0);
        }
        delete process.env.PGUSER;
        delete process.env.PGDATABASE;

        // Custom non-pg.Pool omitting expectedDatabaseName in production or carrying protected DB fails closed pre-connect
        for (const badCustomCase of [
          {
            poolOptions: { host: directHost },
            runOpts: { nodeEnv: 'production' as const },
          },
          {
            poolOptions: { host: directHost, database: 'ransora_devtrace' },
            runOpts: { nodeEnv: 'production' as const },
          },
          {
            poolOptions: { host: directHost, database: 'custom_app_test' },
            runOpts: { nodeEnv: 'production' as const },
          },
        ]) {
          let customCaseConnects = 0;
          const customCasePool: MigrationPool = {
            options: badCustomCase.poolOptions,
            connect: () => {
              customCaseConnects += 1;
              return Promise.reject(new Error('Should never connect'));
            },
          };
          await assert.rejects(
            () => runMigrations(customCasePool, tempDir, badCustomCase.runOpts),
            DatabaseSafetyError,
          );
          assert.equal(customCaseConnects, 0);
        }

        // 7b.3 TOCTOU drift across readOrderedSqlFiles() async I/O boundary fails closed before pool.connect()
        {
          let optionsReadCount = 0;
          Object.defineProperty(toctouPgPool.options, 'options', {
            configurable: true,
            enumerable: true,
            get() {
              optionsReadCount += 1;
              return optionsReadCount === 1
                ? '-c search_path=public'
                : '-c search_path=app';
            },
          });
          let toctouConnects = 0;
          toctouPgPool.connect = (() => {
            toctouConnects += 1;
            return Promise.reject(new Error('Should never connect after TOCTOU drift'));
          }) as typeof toctouPgPool.connect;

          await assert.rejects(
            () =>
              runMigrations(toctouPgPool, tempDir, {
                nodeEnv: 'production',
                expectedDatabaseName: 'neondb',
                connectionUrl: directUrl,
              }),
            DatabaseSafetyError,
          );
          assert.equal(toctouConnects, 0);
          assert.equal(optionsReadCount, 2);
        }

        // 7b.4 Pre-warmed pg.Pool rejected in production, while permitted for test-pool reuse
        {
          const prodInternals = prewarmedProdPgPool as unknown as {
            _clients: unknown[];
          };
          prodInternals._clients.push({});
          let prodWarmConnects = 0;
          prewarmedProdPgPool.connect = (() => {
            prodWarmConnects += 1;
            return Promise.reject(new Error('Should never connect prewarmed prod pool'));
          }) as typeof prewarmedProdPgPool.connect;

          try {
            assert.equal(prewarmedProdPgPool.totalCount, 1);
            await assert.rejects(
              () =>
                runMigrations(prewarmedProdPgPool, tempDir, {
                  nodeEnv: 'production',
                  expectedDatabaseName: 'neondb',
                  connectionUrl: directUrl,
                }),
              DatabaseSafetyError,
            );
            assert.equal(prodWarmConnects, 0);
          } finally {
            prodInternals._clients.pop();
          }

          const testInternals = prewarmedTestPgPool as unknown as {
            _clients: unknown[];
          };
          testInternals._clients.push({});
          let testWarmConnects = 0;
          prewarmedTestPgPool.connect = (() => {
            testWarmConnects += 1;
            return Promise.reject(new Error('TEST_POOL_REUSE_ALLOWED_REACHED_CONNECT'));
          }) as typeof prewarmedTestPgPool.connect;

          try {
            await assert.rejects(
              () =>
                runMigrations(prewarmedTestPgPool, tempDir, {
                  nodeEnv: 'test',
                  expectedDatabaseName: LEVEL3_TEST_DATABASE_NAME,
                }),
              /TEST_POOL_REUSE_ALLOWED_REACHED_CONNECT/,
            );
            assert.equal(testWarmConnects, 1);
          } finally {
            testInternals._clients.pop();
          }
        }

        // 7b.5 Acquired real pg.Client connectionParameters verification runs BEFORE any SQL query
        for (const mismatchedClientConfig of [
          { host: pooledHost, port: 5432, database: 'neondb' },
          { host: directHost, port: 6432, database: 'neondb' },
          { host: directHost, port: 5432, database: 'ransora_devtrace' },
          {
            host: directHost,
            port: 5432,
            database: 'neondb',
            options: 'endpoint=ep-example-pooler',
          },
        ]) {
          const mismatchPgClient = new pg.Client(mismatchedClientConfig);
          assert.equal(mismatchPgClient instanceof pg.Client, true);

          let clientQueryCalls = 0;
          let clientReleaseCalls = 0;
          const mutableClient = mismatchPgClient as unknown as {
            query: () => Promise<never>;
            release: () => void;
          };
          mutableClient.query = () => {
            clientQueryCalls += 1;
            return Promise.reject(new Error('Should never query mismatched pg.Client'));
          };
          mutableClient.release = () => {
            clientReleaseCalls += 1;
          };

          const acquiredMismatchPool: MigrationPool = {
            options: { connectionString: directUrl },
            connect: () =>
              Promise.resolve(mismatchPgClient as unknown as MigrationClient),
          };

          await assert.rejects(
            () =>
              runMigrations(acquiredMismatchPool, tempDir, {
                nodeEnv: 'production',
                expectedDatabaseName: 'neondb',
                connectionUrl: directUrl,
              }),
            DatabaseSafetyError,
          );
          assert.equal(clientQueryCalls, 0);
          assert.equal(clientReleaseCalls, 1);
        }

        // Matching real pg.Client passes parameter check and proceeds to live SQL Step 1
        {
          const matchingPgClient = new pg.Client({
            host: directHost,
            port: 5432,
            database: 'neondb',
          });
          let matchQueryCalls = 0;
          let matchReleaseCalls = 0;
          const mutableMatchClient = matchingPgClient as unknown as {
            query: () => Promise<never>;
            release: () => void;
          };
          mutableMatchClient.query = () => {
            matchQueryCalls += 1;
            return Promise.reject(new Error('ACQUIRED_CLIENT_PARAM_CHECK_PASSED'));
          };
          mutableMatchClient.release = () => {
            matchReleaseCalls += 1;
          };

          const matchingClientPool: MigrationPool = {
            options: { connectionString: directUrl },
            connect: () =>
              Promise.resolve(matchingPgClient as unknown as MigrationClient),
          };

          await assert.rejects(
            () =>
              runMigrations(matchingClientPool, tempDir, {
                nodeEnv: 'production',
                expectedDatabaseName: 'neondb',
                connectionUrl: directUrl,
              }),
            /ACQUIRED_CLIENT_PARAM_CHECK_PASSED/,
          );
          assert.equal(matchQueryCalls, 1);
          assert.equal(matchReleaseCalls, 1);
        }
      } finally {
        if (savedPgUser75n === undefined) {
          delete process.env.PGUSER;
        } else {
          process.env.PGUSER = savedPgUser75n;
        }
        if (savedPgDb75n === undefined) {
          delete process.env.PGDATABASE;
        } else {
          process.env.PGDATABASE = savedPgDb75n;
        }
        await customOptionClientPool.end();
        await customPropertyClientPool.end();
        await toctouPgPool.end();
        await prewarmedProdPgPool.end();
        await prewarmedTestPgPool.end();
        await prodHostOnlyNoDbPool.end();
      }

      // 8. Advisory-lock acquisition failure: zero DDL, NEVER calls pg_advisory_unlock, releases client
      {
        let unlockCalls = 0;
        let releaseCalls = 0;
        let ddlCalls = 0;
        const lockAcquireFailPool: MigrationPool = {
          options: { host: directHost },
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
                if (sql.includes('pg_advisory_lock')) {
                  return Promise.reject(new Error('advisory lock acquisition failed'));
                }
                if (sql.includes('pg_advisory_unlock')) {
                  unlockCalls += 1;
                }
                if (sql.includes('should_not_apply') || sql.includes('CREATE TABLE')) {
                  ddlCalls += 1;
                }
                return Promise.resolve({
                  rows: [] as R[],
                  rowCount: 0,
                  command: 'SELECT',
                  oid: 0,
                  fields: [],
                });
              },
              release: () => {
                releaseCalls += 1;
              },
            }),
        };

        await assert.rejects(
          () =>
            runMigrations(lockAcquireFailPool, tempDir, {
              nodeEnv: 'production',
              expectedDatabaseName: 'ransora_managed_prod',
              connectionHost: directHost,
            }),
          /advisory lock acquisition failed/,
        );
        assert.equal(ddlCalls, 0);
        assert.equal(unlockCalls, 0);
        assert.equal(releaseCalls, 1);
      }

      // 9. Advisory-lock verification failures (false, empty row, error): zero DDL, unlocks acquired lock, releases client
      for (const verificationMode of ['false', 'empty', 'error'] as const) {
        let unlockCalls = 0;
        let releaseCalls = 0;
        let ddlCalls = 0;
        const verifyFailPool: MigrationPool = {
          options: { host: directHost },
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
                  if (verificationMode === 'error') {
                    return Promise.reject(new Error('pg_locks lookup error'));
                  }
                  return Promise.resolve({
                    rows: (verificationMode === 'false'
                      ? [{ lock_held: false }]
                      : []) as unknown as R[],
                    rowCount: verificationMode === 'false' ? 1 : 0,
                    command: 'SELECT',
                    oid: 0,
                    fields: [],
                  });
                }
                if (sql.includes('pg_advisory_unlock')) {
                  unlockCalls += 1;
                }
                if (sql.includes('should_not_apply') || sql.includes('CREATE TABLE')) {
                  ddlCalls += 1;
                }
                return Promise.resolve({
                  rows: [] as R[],
                  rowCount: 0,
                  command: 'SELECT',
                  oid: 0,
                  fields: [],
                });
              },
              release: () => {
                releaseCalls += 1;
              },
            }),
        };

        await assert.rejects(() =>
          runMigrations(verifyFailPool, tempDir, {
            nodeEnv: 'production',
            expectedDatabaseName: 'ransora_managed_prod',
            connectionHost: directHost,
          }),
        );
        assert.equal(ddlCalls, 0);
        assert.equal(unlockCalls, 1);
        assert.equal(releaseCalls, 1);
      }

      // 10. Failed migration SQL executes ROLLBACK and releases acquired advisory lock without leaking
      {
        const executedSql: string[] = [];
        let unlockCalls = 0;
        let releaseCalls = 0;
        const failingDdlPool: MigrationPool = {
          options: { host: directHost },
          connect: () =>
            Promise.resolve({
              query: <R>(sql: string) => {
                executedSql.push(sql);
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
                    rows: [{ lock_held: true } as unknown as R],
                    rowCount: 1,
                    command: 'SELECT',
                    oid: 0,
                    fields: [],
                  });
                }
                if (sql.includes('should_not_apply')) {
                  return Promise.reject(new Error('simulated DDL syntax failure'));
                }
                if (sql.includes('pg_advisory_unlock')) {
                  unlockCalls += 1;
                }
                return Promise.resolve({
                  rows: [] as R[],
                  rowCount: 0,
                  command: 'SELECT',
                  oid: 0,
                  fields: [],
                });
              },
              release: () => {
                releaseCalls += 1;
              },
            }),
        };

        await assert.rejects(
          () =>
            runMigrations(failingDdlPool, tempDir, {
              nodeEnv: 'production',
              expectedDatabaseName: 'ransora_managed_prod',
              connectionHost: directHost,
            }),
          /simulated DDL syntax failure/,
        );
        assert.equal(executedSql.includes('ROLLBACK'), true);
        assert.equal(unlockCalls, 1);
        assert.equal(releaseCalls, 1);
      }

      // Verify lock constant remains positive non-zero integer matching migration runner contract
      assert.equal(Number.isInteger(MIGRATION_ADVISORY_LOCK_ID), true);
      assert.ok(MIGRATION_ADVISORY_LOCK_ID > 0);
    } finally {
      rmSync(tempDir, { recursive: true, force: true });
    }
  });
});
