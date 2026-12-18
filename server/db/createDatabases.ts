import path from 'node:path';
import { pathToFileURL } from 'node:url';

import { createDatabasePool } from '../src/config/db.ts';
import { buildMaintenanceDatabaseUrl, loadServerEnv } from '../src/config/env.ts';

const SAFE_PG_IDENTIFIER_PATTERN = /^[a-z][a-z0-9_]{1,62}$/;

function assertSafeIdentifier(dbName: string): string {
  if (!SAFE_PG_IDENTIFIER_PATTERN.test(dbName)) {
    throw new Error(
      `Database name "${dbName}" must contain only lowercase letters, digits, and underscores.`,
    );
  }
  return `"${dbName}"`;
}

/**
 * Non-destructive database creator: checks pg_database and issues
 * CREATE DATABASE only for missing target databases. Never drops, resets,
 * or modifies an existing database.
 */
export async function ensureDatabasesExist(): Promise<void> {
  const env = loadServerEnv(process.env, { requireTestDatabase: true });
  const testDbTarget = env.testDbTarget;

  if (!testDbTarget) {
    throw new Error('TEST_DATABASE_URL is required.');
  }

  const maintenanceUrl = buildMaintenanceDatabaseUrl(env.databaseUrl, 'postgres');
  const adminPool = createDatabasePool(maintenanceUrl, { max: 1 });

  try {
    const targetNames = [env.devDbTarget.databaseName, testDbTarget.databaseName];

    for (const dbName of targetNames) {
      const quotedIdent = assertSafeIdentifier(dbName);
      const existsResult = await adminPool.query<{ exists: boolean }>(
        'SELECT EXISTS (SELECT 1 FROM pg_database WHERE datname = $1) AS exists;',
        [dbName],
      );

      if (existsResult.rows[0]?.exists) {
        console.log(`[db:create] Database "${dbName}" already exists — leaving untouched.`);
        continue;
      }

      await adminPool.query(`CREATE DATABASE ${quotedIdent};`);
      console.log(`[db:create] Created database "${dbName}".`);
    }
  } finally {
    await adminPool.end();
  }
}

const isExecutedDirectly =
  process.argv[1] !== undefined &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;

if (isExecutedDirectly) {
  ensureDatabasesExist().catch((error: unknown) => {
    const message = error instanceof Error ? error.message : 'Unknown database creation error.';
    console.error(`[db:create] Failed: ${message}`);
    process.exitCode = 1;
  });
}
