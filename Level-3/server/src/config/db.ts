import pg from 'pg';

import {
  assertDistinctDatabaseTargets,
  DatabaseSafetyError,
  FORBIDDEN_PREVIOUS_DATABASES,
  LEVEL3_DEV_DATABASE_NAME,
  LEVEL3_TEST_DATABASE_NAME,
  loadServerEnv,
  type ServerEnvConfig,
} from './env.ts';

/**
 * PostgreSQL OID 1082 corresponds to the DATE column type.
 * Overriding pg's default parser prevents local-timezone Date conversion shifts
 * and returns exact 'YYYY-MM-DD' calendar strings directly from PostgreSQL.
 */
export const PG_DATE_OID = 1082;

export function parsePgDateValue(value: string): string {
  return value;
}

let dateParserRegistered = false;

export function registerPgTypeParsers(): void {
  if (!dateParserRegistered) {
    pg.types.setTypeParser(PG_DATE_OID, parsePgDateValue);
    dateParserRegistered = true;
  }
}

registerPgTypeParsers();

export const DEFAULT_HEALTH_CHECK_TIMEOUT_MS = 5_000;
export const DEFAULT_STARTUP_HEALTH_CHECK_TIMEOUT_MS = 10_000;

export const REQUIRED_SCHEMA_TABLES = [
  'schema_migrations',
  'users',
  'refresh_tokens',
  'projects',
  'project_members',
  'tasks',
  'notifications',
] as const;

export const REQUIRED_MIGRATION_FILENAMES = [
  '001_create_users.sql',
  '002_create_refresh_tokens.sql',
  '003_create_projects_and_members.sql',
  '004_create_tasks.sql',
  '005_create_notifications.sql',
  '006_add_super_admin_role.sql',
] as const;

export interface Queryable {
  query<R extends pg.QueryResultRow = pg.QueryResultRow>(
    queryText: string,
    values?: unknown[],
  ): Promise<pg.QueryResult<R>>;
}

export interface DatabaseHealthCheckResult {
  readonly connected: boolean;
  readonly schemaReady?: boolean;
  readonly databaseName?: string;
  readonly latencyMs: number;
  readonly errorCode?: string;
}

export interface DatabaseHealthCheckOptions {
  readonly timeoutMs?: number;
  readonly signal?: AbortSignal;
}

export interface VerifyTestDatabaseOptions {
  readonly expectedTestDbName?: string;
  readonly devDbName?: string;
  readonly nodeEnv?: string;
}

/**
 * Databases that must NEVER be truncated, seeded as test targets, or modified
 * by automated test helpers. Includes PostgreSQL system DBs, Level 1/2 DBs
 * (`ransora_devtrace`, `ransora_devtrace_test`), and Level 3's dev DB.
 */
export const PROTECTED_NON_TEST_DATABASES: ReadonlySet<string> = new Set([
  ...FORBIDDEN_PREVIOUS_DATABASES,
  LEVEL3_DEV_DATABASE_NAME,
]);

let sharedPool: pg.Pool | null = null;
let sharedPoolTargetDb: string | null = null;

/**
 * Creates a configured pg.Pool instance with safe timeouts and idle client
 * error handling that never logs connection credentials.
 */
export function createDatabasePool(
  connectionString: string,
  overrides: Omit<pg.PoolConfig, 'connectionString'> = {},
): pg.Pool {
  registerPgTypeParsers();

  const pool = new pg.Pool({
    connectionString,
    max: 10,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 15_000,
    ...overrides,
  });

  pool.on('error', (err: Error & { code?: string }) => {
    const code = err.code ?? 'UNKNOWN_PG_IDLE_ERROR';
    console.error(
      `[postgres-pool] Unexpected error on idle PostgreSQL client (${code}).`,
    );
  });

  return pool;
}

/**
 * Returns the active Level 3 application pg.Pool singleton, selecting
 * TEST_DATABASE_URL strictly when NODE_ENV === 'test' and DATABASE_URL otherwise.
 */
export function getPool(envConfig?: ServerEnvConfig): pg.Pool {
  if (sharedPool) {
    return sharedPool;
  }

  const config = envConfig ?? loadServerEnv();

  if (config.nodeEnv === 'test') {
    if (!config.testDatabaseUrl || !config.testDbTarget) {
      throw new DatabaseSafetyError(
        'Cannot initialize PostgreSQL pool in test mode without a verified TEST_DATABASE_URL.',
      );
    }
    assertDistinctDatabaseTargets(config.databaseUrl, config.testDatabaseUrl, {
      nodeEnv: config.nodeEnv,
    });
    sharedPool = createDatabasePool(config.testDatabaseUrl);
    sharedPoolTargetDb = config.testDbTarget.databaseName;
    return sharedPool;
  }

  sharedPool = createDatabasePool(config.databaseUrl);
  sharedPoolTargetDb = config.devDbTarget.databaseName;
  return sharedPool;
}

export function getActivePoolTargetDatabaseName(): string | null {
  return sharedPoolTargetDb;
}

/**
 * Gracefully drains and closes the singleton PostgreSQL pool.
 */
export async function closePool(): Promise<void> {
  if (!sharedPool) {
    return;
  }

  const poolToClose = sharedPool;
  sharedPool = null;
  sharedPoolTargetDb = null;
  await poolToClose.end();
}

class HealthCheckTimeoutError extends Error {
  public constructor(timeoutMs: number) {
    super(`Database readiness check exceeded ${timeoutMs}ms timeout.`);
    this.name = 'HealthCheckTimeoutError';
  }
}

class HealthCheckAbortedError extends Error {
  public constructor() {
    super('Database readiness check aborted.');
    this.name = 'HealthCheckAbortedError';
  }
}

const READINESS_PROBE_SQL = `
  SELECT
    current_database() AS database_name,
    1 AS ok,
    (
      to_regclass('schema_migrations') IS NOT NULL AND
      to_regclass('users') IS NOT NULL AND
      to_regclass('refresh_tokens') IS NOT NULL AND
      to_regclass('projects') IS NOT NULL AND
      to_regclass('project_members') IS NOT NULL AND
      to_regclass('tasks') IS NOT NULL AND
      to_regclass('notifications') IS NOT NULL
    ) AS tables_ready,
    (
      SELECT COUNT(*)::int
      FROM schema_migrations
      WHERE filename = ANY($1::text[])
    ) AS applied_required_migrations;
`;

interface ReadinessProbeOutcome {
  readonly databaseName?: string;
  readonly schemaReady: boolean;
  readonly rolledBack?: boolean;
}

function isUndefinedTableError(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    error.code === '42P01'
  );
}

async function runReadinessQueries(
  queryable: Queryable,
  options: {
    readonly inTransaction: boolean;
    readonly timeoutMs: number;
    readonly isCancelled: () => boolean;
  },
): Promise<ReadinessProbeOutcome | null> {
  try {
    const result = await queryable.query<{
      database_name: string;
      ok: number;
      tables_ready?: boolean;
      applied_required_migrations?: number | string;
    }>(READINESS_PROBE_SQL, [[...REQUIRED_MIGRATION_FILENAMES]]);
    const row = result.rows[0];

    if (!row || row.ok !== 1) {
      return null;
    }

    const appliedCount =
      typeof row.applied_required_migrations === 'number'
        ? row.applied_required_migrations
        : Number(row.applied_required_migrations ?? 0);

    return {
      databaseName: row.database_name,
      schemaReady:
        row.tables_ready === true && appliedCount === REQUIRED_MIGRATION_FILENAMES.length,
    };
  } catch (error: unknown) {
    if (!isUndefinedTableError(error)) {
      throw error;
    }

    if (options.isCancelled()) {
      return null;
    }

    if (options.inTransaction) {
      try {
        await queryable.query(
          `ROLLBACK; BEGIN READ ONLY; SET LOCAL statement_timeout = ${options.timeoutMs};`,
        );
      } catch {
        return null;
      }
    }

    if (options.isCancelled()) {
      return null;
    }

    const dbResult = await queryable.query<{ database_name?: string; ok?: number }>(
      'SELECT current_database() AS database_name, 1 AS ok;',
    );
    const dbRow = dbResult.rows[0];
    if (!dbRow || dbRow.ok !== 1) {
      return null;
    }

    return {
      databaseName: dbRow.database_name,
      schemaReady: false,
      rolledBack: false,
    };
  }
}

/**
 * Executes a bounded read-only connectivity and schema-readiness probe against
 * PostgreSQL (verifying live DB connectivity, all 7 required tables on active
 * `search_path`, and that all authoritative migrations 001..006 are recorded in
 * `schema_migrations`). Supports timeout and `AbortSignal` cancellation while
 * ensuring any acquired `pg.PoolClient` is destroyed/released at most once.
 */
export async function checkDatabaseHealth(
  queryable?: Queryable,
  options: DatabaseHealthCheckOptions = {},
): Promise<DatabaseHealthCheckResult> {
  if (options.signal?.aborted) {
    return {
      connected: false,
      schemaReady: false,
      latencyMs: 0,
      errorCode: 'HEALTH_CHECK_ABORTED',
    };
  }

  const startTime = performance.now();
  const rawTimeout = options.timeoutMs ?? DEFAULT_HEALTH_CHECK_TIMEOUT_MS;
  const timeoutMs =
    Number.isFinite(rawTimeout) && rawTimeout >= 10
      ? Math.trunc(rawTimeout)
      : DEFAULT_HEALTH_CHECK_TIMEOUT_MS;

  let timedOut = false;
  let aborted = false;
  const isCancelled = (): boolean => timedOut || aborted;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let onAbort: (() => void) | undefined;
  let activeClient: pg.PoolClient | null = null;
  let clientReleased = false;

  const releaseClientSafely = (destroyConnection: boolean): void => {
    if (!clientReleased && activeClient !== null) {
      clientReleased = true;
      activeClient.release(destroyConnection);
    }
  };

  try {
    const target = queryable ?? getPool();

    const probePromise: Promise<ReadinessProbeOutcome | null> =
      target instanceof pg.Pool
        ? (async () => {
            const client = await target.connect();
            activeClient = client;
            if (isCancelled()) {
              releaseClientSafely(true);
              return null;
            }

            try {
              await client.query(
                `BEGIN READ ONLY; SET LOCAL statement_timeout = ${timeoutMs};`,
              );
              if (isCancelled()) {
                return null;
              }
              const outcome = await runReadinessQueries(client, {
                inTransaction: true,
                timeoutMs,
                isCancelled,
              });
              if (!isCancelled() && !outcome?.rolledBack) {
                await client.query('COMMIT;');
              }
              return outcome;
            } catch (txError: unknown) {
              if (!isCancelled()) {
                try {
                  await client.query('ROLLBACK;');
                } catch {
                  // Ignore rollback failure if connection socket already dropped
                }
              }
              throw txError;
            } finally {
              releaseClientSafely(isCancelled());
            }
          })()
        : runReadinessQueries(target, {
            inTransaction: false,
            timeoutMs,
            isCancelled,
          });

    // Prevent late unhandled rejections when a stalled probe loses the timeout/abort race
    void probePromise.catch(() => undefined);

    const cancellationPromise = new Promise<never>((_resolve, reject) => {
      onAbort = (): void => {
        aborted = true;
        releaseClientSafely(true);
        reject(new HealthCheckAbortedError());
      };

      if (options.signal?.aborted) {
        onAbort();
        return;
      }

      options.signal?.addEventListener('abort', onAbort, { once: true });

      // Keep this bounded readiness timer referenced until cleared in `finally`
      // so stalled initial/health probes cannot exit Node's event loop early.
      timer = setTimeout(() => {
        timedOut = true;
        releaseClientSafely(true);
        reject(new HealthCheckTimeoutError(timeoutMs));
      }, timeoutMs);
    });

    const outcome = await Promise.race([probePromise, cancellationPromise]);
    const latencyMs = Math.round((performance.now() - startTime) * 100) / 100;

    if (!outcome) {
      return {
        connected: false,
        schemaReady: false,
        latencyMs,
        errorCode: 'INVALID_PROBE_RESULT',
      };
    }

    if (!outcome.schemaReady) {
      return {
        connected: true,
        schemaReady: false,
        databaseName: outcome.databaseName,
        latencyMs,
        errorCode: 'SCHEMA_NOT_READY',
      };
    }

    return {
      connected: true,
      schemaReady: true,
      databaseName: outcome.databaseName,
      latencyMs,
    };
  } catch (error) {
    const latencyMs = Math.round((performance.now() - startTime) * 100) / 100;
    if (error instanceof HealthCheckAbortedError) {
      return {
        connected: false,
        schemaReady: false,
        latencyMs,
        errorCode: 'HEALTH_CHECK_ABORTED',
      };
    }
    if (error instanceof HealthCheckTimeoutError) {
      return {
        connected: false,
        schemaReady: false,
        latencyMs,
        errorCode: 'HEALTH_CHECK_TIMEOUT',
      };
    }

    const pgCode =
      typeof error === 'object' &&
      error !== null &&
      'code' in error &&
      typeof error.code === 'string'
        ? error.code
        : 'DB_CONNECTION_ERROR';

    return {
      connected: false,
      schemaReady: false,
      latencyMs,
      errorCode: pgCode,
    };
  } finally {
    if (timer !== undefined) {
      clearTimeout(timer);
    }
    if (onAbort !== undefined) {
      options.signal?.removeEventListener('abort', onAbort);
    }
  }
}

/**
 * Multi-layer safeguard required before ANY destructive test operation (e.g. TRUNCATE).
 * Queries the live PostgreSQL connection via `SELECT current_database()` and refuses
 * unless bound strictly to `ransora_devtrace_l3_test` in `NODE_ENV=test` (never
 * `ransora_devtrace`, `ransora_devtrace_test`, `ransora_devtrace_l3`, or system DBs).
 */
export async function verifySafeTestDatabase(
  queryable: Queryable,
  options: VerifyTestDatabaseOptions = {},
): Promise<string> {
  const effectiveNodeEnv = options.nodeEnv ?? process.env.NODE_ENV;
  if (effectiveNodeEnv !== 'test') {
    throw new DatabaseSafetyError(
      `Refusing destructive test database operation because NODE_ENV is "${effectiveNodeEnv ?? 'unset'}" instead of "test".`,
    );
  }

  const expectedTestDb = (options.expectedTestDbName ?? LEVEL3_TEST_DATABASE_NAME).trim();
  const devDb = (options.devDbName ?? LEVEL3_DEV_DATABASE_NAME).trim();

  if (!expectedTestDb || !expectedTestDb.toLowerCase().endsWith('_test')) {
    throw new DatabaseSafetyError(
      `Refusing destructive test operation: expected test database name ("${expectedTestDb}") does not end with "_test".`,
    );
  }

  if (expectedTestDb !== LEVEL3_TEST_DATABASE_NAME) {
    throw new DatabaseSafetyError(
      `Refusing destructive test operation: Level 3 tests must target "${LEVEL3_TEST_DATABASE_NAME}", received "${expectedTestDb}".`,
    );
  }

  if (expectedTestDb.toLowerCase() === devDb.toLowerCase()) {
    throw new DatabaseSafetyError(
      `Refusing destructive test operation: test database ("${expectedTestDb}") matches development database ("${devDb}").`,
    );
  }

  if (PROTECTED_NON_TEST_DATABASES.has(expectedTestDb.toLowerCase())) {
    throw new DatabaseSafetyError(
      `Refusing destructive test operation against protected database "${expectedTestDb}".`,
    );
  }

  let liveDbName: string | undefined;
  try {
    const result = await queryable.query<{ current_db: string }>(
      'SELECT current_database() AS current_db;',
    );
    liveDbName = result.rows[0]?.current_db?.trim();
  } catch {
    throw new DatabaseSafetyError(
      'Refusing destructive test operation: failed to query live current_database() from PostgreSQL.',
    );
  }

  if (!liveDbName) {
    throw new DatabaseSafetyError(
      'Refusing destructive test operation: PostgreSQL returned an empty current_database() value.',
    );
  }

  if (PROTECTED_NON_TEST_DATABASES.has(liveDbName.toLowerCase())) {
    throw new DatabaseSafetyError(
      `Refusing destructive test operation: live connection is bound to protected database "${liveDbName}"!`,
    );
  }

  if (liveDbName.toLowerCase() === devDb.toLowerCase()) {
    throw new DatabaseSafetyError(
      `Refusing destructive test operation: live connection is bound to development database "${liveDbName}"!`,
    );
  }

  if (!liveDbName.toLowerCase().endsWith('_test')) {
    throw new DatabaseSafetyError(
      `Refusing destructive test operation: live PostgreSQL database "${liveDbName}" does not end with "_test".`,
    );
  }

  if (liveDbName !== expectedTestDb) {
    throw new DatabaseSafetyError(
      `Refusing destructive test operation: live PostgreSQL database "${liveDbName}" does not match expected test database "${expectedTestDb}".`,
    );
  }

  return liveDbName;
}
