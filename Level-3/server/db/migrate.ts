import { createHash } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

import {
  createDatabasePool,
  PROTECTED_NON_TEST_DATABASES,
  type Queryable,
  verifySafeTestDatabase,
  type VerifyTestDatabaseOptions,
} from '../src/config/db.ts';
import {
  assertDistinctDatabaseTargets,
  DatabaseSafetyError,
  FORBIDDEN_PREVIOUS_DATABASES,
  LEVEL3_DEV_DATABASE_NAME,
  LEVEL3_TEST_DATABASE_NAME,
  loadServerEnv,
  type NodeEnvironment,
  resolveWorkspaceRoot,
  type ServerEnvConfig,
} from '../src/config/env.ts';
import { resolveInjectedNodeEnv } from './operatorDbSafety.ts';

export interface MigrationClient extends Queryable {
  release(): void;
}

export interface MigrationPool {
  connect(): Promise<MigrationClient>;
}

export interface MigrationRunOptions {
  readonly expectedDatabaseName?: string;
  readonly nodeEnv?: NodeEnvironment;
}

export interface MigrationRunResult {
  readonly databaseName: string;
  readonly applied: readonly string[];
  readonly skipped: readonly string[];
}

export class MigrationIntegrityError extends Error {
  public constructor(message: string) {
    super(message);
    this.name = 'MigrationIntegrityError';
  }
}

export const MIGRATION_ADVISORY_LOCK_ID = 84729303;

export function getDefaultMigrationsDirectory(): string {
  return path.join(resolveWorkspaceRoot(), 'server', 'db', 'migrations');
}

export function getDefaultDownMigrationsDirectory(): string {
  return path.join(resolveWorkspaceRoot(), 'server', 'db', 'migrations', 'down');
}

/**
 * Normalizes line endings (`\r\n` -> `\n`) so SHA-256 migration checksums stay
 * identical across Windows development and Linux CI environments.
 */
export function computeNormalizedSqlChecksum(sqlContent: string): string {
  const normalized = sqlContent.replace(/\r\n/g, '\n');
  return createHash('sha256').update(normalized, 'utf8').digest('hex');
}

function compareAsciiLexicographical(a: string, b: string): number {
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}

async function readOrderedSqlFiles(directoryPath: string): Promise<
  Array<{
    readonly filename: string;
    readonly sqlContent: string;
    readonly checksum: string;
  }>
> {
  const entries = await readdir(directoryPath, { withFileTypes: true });
  const filenames = entries
    .filter((entry) => entry.isFile() && entry.name.endsWith('.sql'))
    .map((entry) => entry.name)
    .sort(compareAsciiLexicographical);

  const files: Array<{
    readonly filename: string;
    readonly sqlContent: string;
    readonly checksum: string;
  }> = [];

  for (const filename of filenames) {
    const filePath = path.join(directoryPath, filename);
    const sqlContent = await readFile(filePath, 'utf8');
    files.push({
      filename,
      sqlContent,
      checksum: computeNormalizedSqlChecksum(sqlContent),
    });
  }

  return files;
}

/**
 * Executes pending SQL migrations following the 8-step bootstrap lifecycle on ONE
 * dedicated PostgreSQL client connection (`pool.connect()`):
 * 1. Verify live `SELECT current_database()` (forbid Level 1/2/system/unexpected DBs).
 * 2. Acquire session-level `pg_advisory_lock(84729303)` on that same connection.
 * 3. Safely create `schema_migrations` (`IF NOT EXISTS`) on that same connection.
 * 4. Read applied migrations + compute normalized SHA-256 digests on disk.
 * 5. Verify historical SHA-256 checksums — hard-fail immediately on any mismatch or missing file.
 * 6. Execute each pending migration inside its own explicit `BEGIN ... COMMIT` transaction.
 * 7. Insert `schema_migrations (filename, checksum)` inside that same transaction.
 * 8. Release `pg_advisory_unlock(84729303)` and release the client in `finally`.
 */
export async function runMigrations(
  pool: MigrationPool,
  migrationsDir: string = getDefaultMigrationsDirectory(),
  options: MigrationRunOptions = {},
): Promise<MigrationRunResult> {
  const diskFiles = await readOrderedSqlFiles(migrationsDir);
  const diskByName = new Map(diskFiles.map((file) => [file.filename, file]));

  const client = await pool.connect();
  let lockAcquired = false;

  try {
    // Step 1: Verified database connection
    const verifyResult = await client.query<{ current_db: string; ok: number }>(
      'SELECT current_database() AS current_db, 1 AS ok;',
    );
    const liveRow = verifyResult.rows[0];
    const currentDb = liveRow?.current_db?.trim();

    if (!liveRow || liveRow.ok !== 1 || !currentDb) {
      throw new DatabaseSafetyError(
        'Migration aborted: failed to verify live current_database() from PostgreSQL.',
      );
    }

    if (FORBIDDEN_PREVIOUS_DATABASES.has(currentDb.toLowerCase())) {
      throw new DatabaseSafetyError(
        `Migration aborted: connection targets protected/previous-level database "${currentDb}".`,
      );
    }

    const effectiveNodeEnv = options.nodeEnv ?? resolveInjectedNodeEnv();

    if (effectiveNodeEnv === 'production') {
      if (currentDb.toLowerCase().endsWith('_test')) {
        throw new DatabaseSafetyError(
          `Migration aborted: production migrations cannot target "*_test" database "${currentDb}".`,
        );
      }
    } else if (
      currentDb !== LEVEL3_DEV_DATABASE_NAME &&
      currentDb !== LEVEL3_TEST_DATABASE_NAME
    ) {
      throw new DatabaseSafetyError(
        `Migration aborted: Level 3 migrations may only target "${LEVEL3_DEV_DATABASE_NAME}" or "${LEVEL3_TEST_DATABASE_NAME}" in ${effectiveNodeEnv} mode, received "${currentDb}".`,
      );
    }

    if (
      options.expectedDatabaseName !== undefined &&
      currentDb !== options.expectedDatabaseName
    ) {
      throw new DatabaseSafetyError(
        `Migration aborted: connected database "${currentDb}" does not match expected target "${options.expectedDatabaseName}".`,
      );
    }

    // Step 2: Session-level advisory lock on the SAME connection
    await client.query('SELECT pg_advisory_lock($1);', [MIGRATION_ADVISORY_LOCK_ID]);
    lockAcquired = true;

    // Step 3: Safe creation of schema_migrations on the SAME connection
    await client.query(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        filename VARCHAR(255) PRIMARY KEY,
        checksum CHAR(64) NOT NULL CHECK (checksum ~ '^[0-9a-f]{64}$'),
        applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
    `);

    // Step 4: Applied migration lookup on the SAME connection
    const appliedResult = await client.query<{
      filename: string;
      checksum: string;
      applied_at: Date;
    }>(
      'SELECT filename, checksum, applied_at FROM schema_migrations ORDER BY filename ASC;',
    );

    const appliedMap = new Map<string, string>();
    for (const row of appliedResult.rows) {
      appliedMap.set(row.filename, row.checksum.trim());
    }

    // Step 5: Historical SHA-256 checksum verification (hard failure on mismatch)
    for (const [appliedFilename, storedChecksum] of appliedMap.entries()) {
      const diskFile = diskByName.get(appliedFilename);
      if (!diskFile) {
        throw new MigrationIntegrityError(
          `Historical migration "${appliedFilename}" was previously applied in schema_migrations but is missing from disk (${migrationsDir}).`,
        );
      }

      if (diskFile.checksum !== storedChecksum) {
        throw new MigrationIntegrityError(
          `Checksum mismatch for previously applied migration "${appliedFilename}": expected ${storedChecksum}, found ${diskFile.checksum}. Historical migrations are immutable.`,
        );
      }
    }

    const applied: string[] = [];
    const skipped: string[] = [];

    // Steps 6 & 7: Individual transactional migration execution + tracking in same tx
    for (const file of diskFiles) {
      if (appliedMap.has(file.filename)) {
        skipped.push(file.filename);
        continue;
      }

      await client.query('BEGIN');
      try {
        await client.query(file.sqlContent);
        await client.query(
          'INSERT INTO schema_migrations (filename, checksum) VALUES ($1, $2);',
          [file.filename, file.checksum],
        );
        await client.query('COMMIT');
        applied.push(file.filename);
      } catch (migrationError) {
        try {
          await client.query('ROLLBACK');
        } catch {
          // Preserve original SQL failure if rollback fails on dropped socket
        }
        throw migrationError;
      }
    }

    return {
      databaseName: currentDb,
      applied,
      skipped,
    };
  } finally {
    // Step 8: Lock release on the SAME connection
    if (lockAcquired) {
      try {
        await client.query('SELECT pg_advisory_unlock($1);', [
          MIGRATION_ADVISORY_LOCK_ID,
        ]);
      } catch {
        // Ignore unlock errors if socket closed after migration failure
      }
    }
    client.release();
  }
}

/**
 * Test-only clean teardown helper using companion `migrations/down/*.sql` scripts.
 * Strictly refuses any target except verified `ransora_devtrace_l3_test` in `NODE_ENV=test`.
 */
export async function runDownMigrationsForTest(
  pool: MigrationPool,
  safetyOptions: VerifyTestDatabaseOptions,
  downDir: string = getDefaultDownMigrationsDirectory(),
  options: { dropMigrationTracking?: boolean } = {},
): Promise<readonly string[]> {
  const downFiles = await readOrderedSqlFiles(downDir);
  // Reverse order so 006_drop_* runs before 005_drop_* ... before 001_drop_*
  const orderedDown = [...downFiles].sort((a, b) =>
    compareAsciiLexicographical(b.filename, a.filename),
  );

  const client = await pool.connect();
  let lockAcquired = false;

  try {
    await verifySafeTestDatabase(client, safetyOptions);

    await client.query('SELECT pg_advisory_lock($1);', [MIGRATION_ADVISORY_LOCK_ID]);
    lockAcquired = true;

    const executed: string[] = [];

    await client.query('BEGIN');
    try {
      for (const file of orderedDown) {
        await client.query(file.sqlContent);
        executed.push(file.filename);
      }
      if (options.dropMigrationTracking !== false) {
        await client.query('DROP TABLE IF EXISTS schema_migrations;');
      }
      await client.query('COMMIT');
    } catch (error) {
      try {
        await client.query('ROLLBACK');
      } catch {
        // Preserve original teardown failure
      }
      throw error;
    }

    return executed;
  } finally {
    if (lockAcquired) {
      try {
        await client.query('SELECT pg_advisory_unlock($1);', [
          MIGRATION_ADVISORY_LOCK_ID,
        ]);
      } catch {
        // Ignore unlock errors if socket dropped
      }
    }
    client.release();
  }
}

/**
 * Loads validated environment settings for migration CLI execution without
 * requiring web-only JWT secrets or `CORS_ORIGIN`, while still enforcing
 * strict database target checks and blocking `--target=test` in production.
 */
export function loadMigrationCliEnv(
  envSource: NodeJS.ProcessEnv = process.env,
  isTestTarget = false,
): ServerEnvConfig {
  const env = loadServerEnv(envSource, {
    requireTestDatabase: isTestTarget,
    requireAuthSecrets: false,
    requireCorsOrigins: false,
  });

  if (isTestTarget && env.nodeEnv === 'production') {
    throw new DatabaseSafetyError(
      'Refusing "--target=test" migration execution in production mode.',
    );
  }

  return env;
}

async function runCli(): Promise<void> {
  const isTestTarget = process.argv.includes('--target=test');
  const env = loadMigrationCliEnv(process.env, isTestTarget);

  const targetUrl = isTestTarget ? env.testDatabaseUrl : env.databaseUrl;
  const targetMeta = isTestTarget ? env.testDbTarget : env.devDbTarget;

  if (!targetUrl || !targetMeta) {
    throw new Error('Target database configuration is missing.');
  }

  if (isTestTarget) {
    assertDistinctDatabaseTargets(env.databaseUrl, targetUrl, { nodeEnv: env.nodeEnv });
  } else if (
    env.nodeEnv !== 'production' &&
    PROTECTED_NON_TEST_DATABASES.has(targetMeta.databaseName.toLowerCase())
  ) {
    if (targetMeta.databaseName !== LEVEL3_DEV_DATABASE_NAME) {
      throw new DatabaseSafetyError(
        `Refusing CLI migration on protected database "${targetMeta.databaseName}".`,
      );
    }
  }

  const pool = createDatabasePool(targetUrl, { max: 2 });
  try {
    console.log(
      `[db:migrate] Running Level 3 SQL migrations on "${targetMeta.databaseName}" (${targetMeta.host}:${targetMeta.port})...`,
    );
    const result = await runMigrations(pool, getDefaultMigrationsDirectory(), {
      expectedDatabaseName: targetMeta.databaseName,
      nodeEnv: env.nodeEnv,
    });
    console.log(
      `[db:migrate] Complete on "${result.databaseName}": ${result.applied.length} applied (${result.applied.join(', ') || 'none'}), ${result.skipped.length} verified up-to-date.`,
    );
  } finally {
    await pool.end();
  }
}

const isExecutedDirectly =
  process.argv[1] !== undefined &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;

if (isExecutedDirectly) {
  runCli().catch((error: unknown) => {
    const message = error instanceof Error ? error.message : 'Unknown migration error.';
    console.error(`[db:migrate] Failed: ${message}`);
    process.exitCode = 1;
  });
}
