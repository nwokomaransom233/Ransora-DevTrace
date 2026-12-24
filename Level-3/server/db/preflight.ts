import path from 'node:path';
import { pathToFileURL } from 'node:url';

import { createDatabasePool } from '../src/config/db.ts';
import {
  buildMaintenanceDatabaseUrl,
  loadServerEnv,
  type SafeDatabaseTarget,
} from '../src/config/env.ts';

interface InspectedDatabaseReport {
  readonly databaseName: string;
  readonly exists: boolean;
  readonly publicTables: readonly string[];
}

async function inspectSingleTargetDatabase(
  connectionString: string,
  target: SafeDatabaseTarget,
  exists: boolean,
): Promise<InspectedDatabaseReport> {
  if (!exists) {
    return {
      databaseName: target.databaseName,
      exists: false,
      publicTables: [],
    };
  }

  const pool = createDatabasePool(connectionString, { max: 1 });
  try {
    const tablesResult = await pool.query<{ table_name: string }>(
      `SELECT table_name
       FROM information_schema.tables
       WHERE table_schema = 'public'
       ORDER BY table_name ASC;`,
    );
    return {
      databaseName: target.databaseName,
      exists: true,
      publicTables: tablesResult.rows.map((row) => row.table_name),
    };
  } finally {
    await pool.end();
  }
}

export async function runDatabasePreflight(): Promise<void> {
  const env = loadServerEnv(process.env, { requireTestDatabase: true });
  const maintenanceUrl = buildMaintenanceDatabaseUrl(env.databaseUrl, 'postgres');
  const adminPool = createDatabasePool(maintenanceUrl, { max: 1 });

  let serverVersion = '';
  let existingDatabases: string[] = [];

  try {
    const versionResult = await adminPool.query<{ server_version: string }>(
      "SELECT current_setting('server_version') AS server_version;",
    );
    serverVersion = versionResult.rows[0]?.server_version ?? 'unknown';

    const dbListResult = await adminPool.query<{ datname: string }>(
      `SELECT datname
       FROM pg_database
       WHERE datistemplate = false
       ORDER BY datname ASC;`,
    );
    existingDatabases = dbListResult.rows.map((row) => row.datname);
  } finally {
    await adminPool.end();
  }

  const testDbTarget = env.testDbTarget;
  const testDatabaseUrl = env.testDatabaseUrl;

  if (!testDbTarget || !testDatabaseUrl) {
    throw new Error('TEST_DATABASE_URL is required for preflight inspection.');
  }

  const devExists = existingDatabases.includes(env.devDbTarget.databaseName);
  const testExists = existingDatabases.includes(testDbTarget.databaseName);

  const devInspection = await inspectSingleTargetDatabase(
    env.databaseUrl,
    env.devDbTarget,
    devExists,
  );
  const testInspection = await inspectSingleTargetDatabase(
    testDatabaseUrl,
    testDbTarget,
    testExists,
  );

  console.log('=== PostgreSQL 17 Level 3 Preflight Inspection Report ===');
  console.log(`Server Version: PostgreSQL ${serverVersion}`);
  console.log(`Host / Port: ${env.devDbTarget.host}:${env.devDbTarget.port}`);
  console.log(
    `Visible Cluster Databases (${existingDatabases.length}): ${existingDatabases.join(', ')}`,
  );
  console.log(
    `Development DB ("${devInspection.databaseName}"): ${
      devInspection.exists
        ? `EXISTS (public tables: ${devInspection.publicTables.join(', ') || 'none'})`
        : 'DOES NOT EXIST (ready for non-destructive creation)'
    }`,
  );
  console.log(
    `Test DB ("${testInspection.databaseName}"): ${
      testInspection.exists
        ? `EXISTS (public tables: ${testInspection.publicTables.join(', ') || 'none'})`
        : 'DOES NOT EXIST (ready for non-destructive creation)'
    }`,
  );
}

const isExecutedDirectly =
  process.argv[1] !== undefined &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;

if (isExecutedDirectly) {
  runDatabasePreflight().catch((error: unknown) => {
    const message = error instanceof Error ? error.message : 'Unknown preflight error.';
    console.error(`[db:preflight] Failed: ${message}`);
    process.exitCode = 1;
  });
}
