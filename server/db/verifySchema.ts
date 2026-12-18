import path from 'node:path';
import { pathToFileURL } from 'node:url';

import { checkDatabaseHealth, createDatabasePool } from '../src/config/db.ts';
import { loadServerEnv, type SafeDatabaseTarget } from '../src/config/env.ts';

async function inspectSchemaState(
  label: string,
  connectionString: string,
  target: SafeDatabaseTarget,
): Promise<void> {
  const pool = createDatabasePool(connectionString, { max: 1 });

  try {
    const health = await checkDatabaseHealth(pool);
    const tablesResult = await pool.query<{ table_name: string }>(
      `SELECT table_name
       FROM information_schema.tables
       WHERE table_schema = 'public'
       ORDER BY table_name ASC;`,
    );

    const constraintsResult = await pool.query<{
      table_name: string;
      conname: string;
      contype: string;
      definition: string;
    }>(
      `SELECT
         rel.relname AS table_name,
         con.conname,
         con.contype::text AS contype,
         pg_get_constraintdef(con.oid) AS definition
       FROM pg_constraint con
       INNER JOIN pg_class rel ON rel.oid = con.conrelid
       INNER JOIN pg_namespace nsp ON nsp.oid = con.connamespace
       WHERE nsp.nspname = 'public'
       ORDER BY rel.relname ASC, con.conname ASC;`,
    );

    const indexesResult = await pool.query<{
      tablename: string;
      indexname: string;
    }>(
      `SELECT tablename, indexname
       FROM pg_indexes
       WHERE schemaname = 'public'
       ORDER BY tablename ASC, indexname ASC;`,
    );

    const migrationsResult = await pool.query<{ filename: string }>(
      'SELECT filename FROM schema_migrations ORDER BY filename ASC;',
    );

    const countsResult = await pool.query<{
      projects_count: number;
      tasks_count: number;
    }>(
      `SELECT
         (SELECT COUNT(*)::int FROM projects) AS projects_count,
         (SELECT COUNT(*)::int FROM tasks) AS tasks_count;`,
    );

    const counts = countsResult.rows[0] ?? { projects_count: 0, tasks_count: 0 };

    console.log(`=== ${label} ("${target.databaseName}") ===`);
    console.log(
      `Health: connected=${String(health.connected)}, current_database=${health.databaseName ?? 'n/a'}, latency=${health.latencyMs}ms`,
    );
    console.log(
      `Tables (${tablesResult.rows.length}): ${tablesResult.rows.map((r) => r.table_name).join(', ')}`,
    );
    console.log(
      `Applied Migrations (${migrationsResult.rows.length}): ${migrationsResult.rows.map((r) => r.filename).join(', ')}`,
    );
    console.log(
      `Constraints (${constraintsResult.rows.length}): ${constraintsResult.rows.map((r) => `${r.table_name}.${r.conname} [${r.definition}]`).join(' | ')}`,
    );
    console.log(
      `Indexes (${indexesResult.rows.length}): ${indexesResult.rows.map((r) => `${r.tablename}.${r.indexname}`).join(', ')}`,
    );
    console.log(
      `Row Counts: projects=${counts.projects_count}, tasks=${counts.tasks_count}`,
    );
  } finally {
    await pool.end();
  }
}

export async function verifyBothDatabases(): Promise<void> {
  const env = loadServerEnv(process.env, { requireTestDatabase: true });
  if (!env.testDatabaseUrl || !env.testDbTarget) {
    throw new Error('TEST_DATABASE_URL is required for full verification.');
  }

  await inspectSchemaState('Development Database', env.databaseUrl, env.devDbTarget);
  await inspectSchemaState('Test Database', env.testDatabaseUrl, env.testDbTarget);
}

const isExecutedDirectly =
  process.argv[1] !== undefined &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;

if (isExecutedDirectly) {
  verifyBothDatabases().catch((error: unknown) => {
    const message = error instanceof Error ? error.message : 'Unknown verification error.';
    console.error(`[db:verify] Failed: ${message}`);
    process.exitCode = 1;
  });
}
