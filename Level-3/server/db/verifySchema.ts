import path from 'node:path';
import { pathToFileURL } from 'node:url';

import { checkDatabaseHealth, createDatabasePool } from '../src/config/db.ts';
import {
  DatabaseSafetyError,
  loadServerEnv,
  type SafeDatabaseTarget,
  type ServerEnvConfig,
} from '../src/config/env.ts';
import {
  resolveInjectedNodeEnv,
  verifyOperatorDatabaseTarget,
} from './operatorDbSafety.ts';

async function inspectSchemaState(
  label: string,
  connectionString: string,
  target: SafeDatabaseTarget,
  envSource: NodeJS.ProcessEnv,
  allowTestDatabase: boolean,
): Promise<void> {
  const pool = createDatabasePool(connectionString, { max: 1 });

  try {
    const client = await pool.connect();
    try {
      await verifyOperatorDatabaseTarget(client, {
        envSource,
        allowTestDatabase,
        operationName: 'Schema verification',
      });
    } finally {
      client.release();
    }

    const health = await checkDatabaseHealth(pool);
    if (!health.connected) {
      throw new Error(
        `Database connectivity check failed on "${target.databaseName}" (${health.errorCode ?? 'DB_CONNECTION_ERROR'}).`,
      );
    }
    if (health.schemaReady === false) {
      throw new Error(
        `Schema verification failed on "${target.databaseName}": required Level 3 tables or applied migrations are missing.`,
      );
    }
    const tablesResult = await pool.query<{ table_name: string }>(
      `SELECT table_name
       FROM information_schema.tables
       WHERE table_schema = current_schema()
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
       WHERE nsp.nspname = current_schema()
       ORDER BY rel.relname ASC, con.conname ASC;`,
    );

    const triggersResult = await pool.query<{
      table_name: string;
      tgname: string;
      tgdeferrable: boolean;
      tginitdeferred: boolean;
    }>(
      `SELECT
         rel.relname AS table_name,
         tg.tgname,
         tg.tgdeferrable,
         tg.tginitdeferred
       FROM pg_trigger tg
       INNER JOIN pg_class rel ON rel.oid = tg.tgrelid
       INNER JOIN pg_namespace nsp ON nsp.oid = rel.relnamespace
       WHERE nsp.nspname = current_schema() AND NOT tg.tgisinternal
       ORDER BY rel.relname ASC, tg.tgname ASC;`,
    );

    const indexesResult = await pool.query<{
      tablename: string;
      indexname: string;
    }>(
      `SELECT tablename, indexname
       FROM pg_indexes
       WHERE schemaname = current_schema()
       ORDER BY tablename ASC, indexname ASC;`,
    );

    const migrationsResult = await pool.query<{ filename: string; checksum: string }>(
      'SELECT filename, checksum FROM schema_migrations ORDER BY filename ASC;',
    );

    const countsResult = await pool.query<{
      users_count: number;
      refresh_tokens_count: number;
      projects_count: number;
      members_count: number;
      tasks_count: number;
      notifications_count: number;
    }>(
      `SELECT
         (SELECT COUNT(*)::int FROM users) AS users_count,
         (SELECT COUNT(*)::int FROM refresh_tokens) AS refresh_tokens_count,
         (SELECT COUNT(*)::int FROM projects) AS projects_count,
         (SELECT COUNT(*)::int FROM project_members) AS members_count,
         (SELECT COUNT(*)::int FROM tasks) AS tasks_count,
         (SELECT COUNT(*)::int FROM notifications) AS notifications_count;`,
    );

    const counts = countsResult.rows[0] ?? {
      users_count: 0,
      refresh_tokens_count: 0,
      projects_count: 0,
      members_count: 0,
      tasks_count: 0,
      notifications_count: 0,
    };

    console.log(`=== ${label} ("${target.databaseName}") ===`);
    console.log(
      `Health: connected=${String(health.connected)}, current_database=${health.databaseName ?? 'n/a'}, latency=${health.latencyMs}ms`,
    );
    console.log(
      `Tables (${tablesResult.rows.length}): ${tablesResult.rows.map((r) => r.table_name).join(', ')}`,
    );
    console.log(
      `Applied Migrations (${migrationsResult.rows.length}): ${migrationsResult.rows.map((r) => `${r.filename} (${r.checksum.slice(0, 8)}...)`).join(', ')}`,
    );
    console.log(
      `Constraints (${constraintsResult.rows.length}): ${constraintsResult.rows.map((r) => `${r.table_name}.${r.conname} [${r.definition}]`).join(' | ')}`,
    );
    console.log(
      `Triggers (${triggersResult.rows.length}): ${triggersResult.rows.map((r) => `${r.table_name}.${r.tgname} (deferrable=${String(r.tgdeferrable)}, initDeferred=${String(r.tginitdeferred)})`).join(', ')}`,
    );
    console.log(
      `Indexes (${indexesResult.rows.length}): ${indexesResult.rows.map((r) => `${r.tablename}.${r.indexname}`).join(', ')}`,
    );
    console.log(
      `Row Counts: users=${counts.users_count}, refresh_tokens=${counts.refresh_tokens_count}, projects=${counts.projects_count}, project_members=${counts.members_count}, tasks=${counts.tasks_count}, notifications=${counts.notifications_count}`,
    );
  } finally {
    await pool.end();
  }
}

/**
 * Loads validated environment settings for `db:verify`, permitting single-database
 * inspection of `DATABASE_URL` in production without web JWT/CORS secrets or
 * `TEST_DATABASE_URL`, while still enforcing `TEST_DATABASE_URL` isolation in dev/test.
 */
export function loadVerifySchemaCliEnv(
  envSource: NodeJS.ProcessEnv = process.env,
): ServerEnvConfig {
  const nodeEnv = resolveInjectedNodeEnv(envSource);
  if (nodeEnv === 'production') {
    if (envSource.TEST_DATABASE_URL && envSource.TEST_DATABASE_URL.trim().length > 0) {
      throw new DatabaseSafetyError(
        'Production schema verification forbids setting TEST_DATABASE_URL.',
      );
    }
    return loadServerEnv(envSource, {
      requireTestDatabase: false,
      requireAuthSecrets: false,
      requireCorsOrigins: false,
    });
  }

  return loadServerEnv(envSource, {
    requireTestDatabase: true,
    requireAuthSecrets: false,
    requireCorsOrigins: false,
  });
}

export async function verifyDatabases(
  envSource: NodeJS.ProcessEnv = process.env,
): Promise<void> {
  const env = loadVerifySchemaCliEnv(envSource);

  if (env.nodeEnv === 'production') {
    await inspectSchemaState(
      'Production Database',
      env.databaseUrl,
      env.devDbTarget,
      envSource,
      false,
    );
    return;
  }

  if (!env.testDatabaseUrl || !env.testDbTarget) {
    throw new Error('TEST_DATABASE_URL is required for non-production verification.');
  }

  await inspectSchemaState(
    'Development Database',
    env.databaseUrl,
    env.devDbTarget,
    envSource,
    false,
  );
  await inspectSchemaState(
    'Test Database',
    env.testDatabaseUrl,
    env.testDbTarget,
    envSource,
    true,
  );
}

export async function verifyBothDatabases(): Promise<void> {
  await verifyDatabases(process.env);
}

const isExecutedDirectly =
  process.argv[1] !== undefined &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;

if (isExecutedDirectly) {
  verifyDatabases().catch((error: unknown) => {
    const message =
      error instanceof Error ? error.message : 'Unknown verification error.';
    console.error(`[db:verify] Failed: ${message}`);
    process.exitCode = 1;
  });
}
