import pg from 'pg';

import {
  assertDistinctDatabaseTargets,
  DatabaseSafetyError,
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
  readonly expectedTestDbName: string;
  readonly devDbName: string;
  readonly nodeEnv?: string;
}

const PROTECTED_NON_TEST_DATABASES = new Set([
  'postgres',
  'template0',
  'template1',
  'ransora_devtrace',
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
    console.error(`[postgres-pool] Unexpected error on idle PostgreSQL client (${code}).`);
  });

  return pool;
}

/**
 * Returns the active application pg.Pool singleton, selecting TEST_DATABASE_URL
 * strictly when NODE_ENV === 'test' and DATABASE_URL otherwise.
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
    assertDistinctDatabaseTargets(config.databaseUrl, config.testDatabaseUrl);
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
 * Safe to invoke multiple times during SIGINT/SIGTERM or test teardown.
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
      typeof error === 'object' && error !== null && 'code' in error && typeof error.code === 'string'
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
 * Do NOT rely solely on comparing env strings: this queries the live PostgreSQL
 * session via SELECT current_database() to confirm the connection is bound to
 * the expected *_test database and never to development or system databases.
 */
export async function verifySafeTestDatabase(
  queryable: Queryable,
  options: VerifyTestDatabaseOptions,
): Promise<string> {
  const effectiveNodeEnv = options.nodeEnv ?? process.env.NODE_ENV;
  if (effectiveNodeEnv !== 'test') {
    throw new DatabaseSafetyError(
      `Refusing destructive test database operation because NODE_ENV is "${effectiveNodeEnv ?? 'unset'}" instead of "test".`,
    );
  }

  const expectedTestDb = options.expectedTestDbName.trim();
  const devDb = options.devDbName.trim();

  if (!expectedTestDb || !expectedTestDb.toLowerCase().endsWith('_test')) {
    throw new DatabaseSafetyError(
      `Refusing destructive test operation: expected test database name ("${expectedTestDb}") does not end with "_test".`,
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
