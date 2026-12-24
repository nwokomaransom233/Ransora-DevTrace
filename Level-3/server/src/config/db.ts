import pg from 'pg';

import {
  assertDistinctDatabaseTargets,
  DatabaseSafetyError,
  FORBIDDEN_PREVIOUS_DATABASES,
  LEVEL3_DEV_DATABASE_NAME,
  LEVEL3_TEST_DATABASE_NAME,
  loadServerEnv,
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

export interface Queryable {
  query<R extends pg.QueryResultRow = pg.QueryResultRow>(
    queryText: string,
    values?: unknown[],
  ): Promise<pg.QueryResult<R>>;
}

export interface DatabaseHealthCheckResult {
  readonly connected: boolean;
  readonly databaseName?: string;
  readonly latencyMs: number;
  readonly errorCode?: string;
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
export function getPool(): pg.Pool {
  if (sharedPool) {
    return sharedPool;
  }

  const config = loadServerEnv();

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

/**
 * Executes a lightweight read-only connectivity probe against PostgreSQL.
 */
export async function checkDatabaseHealth(
  queryable?: Queryable,
): Promise<DatabaseHealthCheckResult> {
  const startTime = performance.now();

  try {
    const target = queryable ?? getPool();
    const result = await target.query<{ database_name: string; ok: number }>(
      'SELECT current_database() AS database_name, 1 AS ok;',
    );
    const latencyMs = Math.round((performance.now() - startTime) * 100) / 100;
    const row = result.rows[0];

    if (!row || row.ok !== 1) {
      return {
        connected: false,
        latencyMs,
        errorCode: 'INVALID_PROBE_RESULT',
      };
    }

    return {
      connected: true,
      databaseName: row.database_name,
      latencyMs,
    };
  } catch (error) {
    const latencyMs = Math.round((performance.now() - startTime) * 100) / 100;
    const pgCode =
      typeof error === 'object' &&
      error !== null &&
      'code' in error &&
      typeof error.code === 'string'
        ? error.code
        : 'DB_CONNECTION_ERROR';

    return {
      connected: false,
      latencyMs,
      errorCode: pgCode,
    };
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
