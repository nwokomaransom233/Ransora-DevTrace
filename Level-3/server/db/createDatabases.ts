import path from 'node:path';
import { pathToFileURL } from 'node:url';

import { createDatabasePool } from '../src/config/db.ts';
import {
  buildMaintenanceDatabaseUrl,
  DatabaseSafetyError,
  LEVEL3_DEV_DATABASE_NAME,
  LEVEL3_TEST_DATABASE_NAME,
  loadServerEnv,
} from '../src/config/env.ts';

const SAFE_PG_IDENTIFIER_PATTERN = /^[a-z][a-z0-9_]{1,62}$/;

function assertSafeLevel3Identifier(dbName: string): string {
  if (!SAFE_PG_IDENTIFIER_PATTERN.test(dbName)) {
    throw new DatabaseSafetyError(
      `Database name "${dbName}" must contain only lowercase letters, digits, and underscores.`,
    );
  }
  if (dbName !== LEVEL3_DEV_DATABASE_NAME && dbName !== LEVEL3_TEST_DATABASE_NAME) {
    throw new DatabaseSafetyError(
      `Refusing to create non-Level-3 database "${dbName}". Permitted: ${LEVEL3_DEV_DATABASE_NAME}, ${LEVEL3_TEST_DATABASE_NAME}.`,
    );
  }
  return `"${dbName}"`;
}

/**
 * Non-destructive Level 3 database creator: queries `pg_database` on the
 * maintenance connection and runs `CREATE DATABASE` ONLY if `ransora_devtrace_l3`
 * or `ransora_devtrace_l3_test` does not yet exist. Never drops, alters, or
 * touches any existing or protected database.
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
      const quotedIdent = assertSafeLevel3Identifier(dbName);
      const existsResult = await adminPool.query<{ exists: boolean }>(
        'SELECT EXISTS (SELECT 1 FROM pg_database WHERE datname = $1) AS exists;',
        [dbName],
      );

      if (existsResult.rows[0]?.exists) {
        console.log(
          `[db:create] Database "${dbName}" already exists — leaving untouched.`,
        );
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
    const message =
      error instanceof Error ? error.message : 'Unknown database creation error.';
    console.error(`[db:create] Failed: ${message}`);
    process.exitCode = 1;
  });
}
