import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

import { createDatabasePool } from '../src/config/db.ts';
import {
  assertDistinctDatabaseTargets,
  loadServerEnv,
  resolveWorkspaceRoot,
} from '../src/config/env.ts';

export interface MigrationClient {
  query<R extends Record<string, unknown> = Record<string, unknown>>(
    queryText: string,
    values?: unknown[],
  ): Promise<{ rows: R[] }>;
  release(): void;
}

export interface MigrationPool {
  connect(): Promise<MigrationClient>;
}

export interface MigrationRunResult {
  readonly applied: readonly string[];
  readonly skipped: readonly string[];
}

const MIGRATION_ADVISORY_LOCK_ID = 84729102;

export function getDefaultMigrationsDirectory(): string {
  return path.join(resolveWorkspaceRoot(), 'server', 'db', 'migrations');
}

/**
 * Executes pending SQL migration files in lexicographical order.
 * Every individual migration runs inside an explicit BEGIN ... COMMIT transaction
 * and is recorded in schema_migrations ONLY after its SQL succeeds. Any error
 * triggers ROLLBACK so failed migrations leave zero partial schema state.
 */
export async function runMigrations(
  pool: MigrationPool,
  migrationsDir: string = getDefaultMigrationsDirectory(),
): Promise<MigrationRunResult> {
  const entries = await readdir(migrationsDir, { withFileTypes: true });
  const sqlFiles = entries
    .filter((entry) => entry.isFile() && entry.name.endsWith('.sql'))
    .map((entry) => entry.name)
    .sort((a, b) => a.localeCompare(b));

  const client = await pool.connect();
  let lockAcquired = false;

  try {
    await client.query('SELECT pg_advisory_lock($1);', [MIGRATION_ADVISORY_LOCK_ID]);
    lockAcquired = true;

    await client.query(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        filename VARCHAR(255) PRIMARY KEY,
        applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
    `);

    const existingResult = await client.query<{ filename: string }>(
      'SELECT filename FROM schema_migrations ORDER BY filename ASC;',
    );
    const appliedSet = new Set(existingResult.rows.map((row) => row.filename));

    const applied: string[] = [];
    const skipped: string[] = [];

    for (const filename of sqlFiles) {
      if (appliedSet.has(filename)) {
        skipped.push(filename);
        continue;
      }

      const filePath = path.join(migrationsDir, filename);
      const sqlContent = await readFile(filePath, 'utf8');

      await client.query('BEGIN');
      try {
        await client.query(sqlContent);
        await client.query(
          'INSERT INTO schema_migrations (filename) VALUES ($1);',
          [filename],
        );
        await client.query('COMMIT');
        applied.push(filename);
      } catch (migrationError) {
        await client.query('ROLLBACK');
        throw migrationError;
      }
    }

    return { applied, skipped };
  } finally {
    if (lockAcquired) {
      try {
        await client.query('SELECT pg_advisory_unlock($1);', [MIGRATION_ADVISORY_LOCK_ID]);
      } catch {
        // Ignore unlock errors if connection already dropped
      }
    }
    client.release();
  }
}

async function runCli(): Promise<void> {
  const isTestTarget = process.argv.includes('--target=test');
  const env = loadServerEnv(process.env, { requireTestDatabase: isTestTarget });

  const targetUrl = isTestTarget ? env.testDatabaseUrl : env.databaseUrl;
  const targetMeta = isTestTarget ? env.testDbTarget : env.devDbTarget;

  if (!targetUrl || !targetMeta) {
    throw new Error('Target database configuration is missing.');
  }

  if (isTestTarget) {
    assertDistinctDatabaseTargets(env.databaseUrl, targetUrl);
  }

  const pool = createDatabasePool(targetUrl, { max: 2 });
  try {
    console.log(
      `[db:migrate] Running migrations on "${targetMeta.databaseName}" (${targetMeta.host}:${targetMeta.port})...`,
    );
    const result = await runMigrations(pool);
    console.log(
      `[db:migrate] Complete on "${targetMeta.databaseName}": ${result.applied.length} applied (${result.applied.join(', ') || 'none'}), ${result.skipped.length} already up-to-date.`,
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
