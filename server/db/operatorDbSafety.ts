import { type Queryable } from '../src/config/db.ts';
import {
  DatabaseSafetyError,
  EnvConfigurationError,
  FORBIDDEN_PREVIOUS_DATABASES,
  LEVEL3_DEV_DATABASE_NAME,
  LEVEL3_TEST_DATABASE_NAME,
  type NodeEnvironment,
} from '../src/config/env.ts';

export interface VerifyOperatorDatabaseOptions {
  readonly envSource?: NodeJS.ProcessEnv;
  readonly allowTestDatabase?: boolean;
  readonly operationName: string;
}

const PROHIBITED_SECRET_CLI_FLAGS = [
  '--password',
  '-p',
  '--secret',
  '--token',
  '--recovery-password',
] as const;

export function resolveInjectedNodeEnv(
  envSource: NodeJS.ProcessEnv = process.env,
): NodeEnvironment {
  const raw = envSource.NODE_ENV ?? process.env.NODE_ENV;
  if (!raw || raw.trim() === '') {
    return 'development';
  }

  const normalized = raw.trim().toLowerCase();
  if (
    normalized === 'development' ||
    normalized === 'test' ||
    normalized === 'production'
  ) {
    return normalized;
  }

  throw new EnvConfigurationError(
    `NODE_ENV must be one of: development, test, production (received "${raw}").`,
  );
}

/**
 * Ensures operator CLI scripts never accept passwords or secrets on command-line arguments
 * where they could leak via process listings (`ps`, shell history, or container logs).
 */
export function assertNoSecretCliArguments(argv: readonly string[]): void {
  for (const arg of argv) {
    const normalized = arg.trim().toLowerCase();
    for (const prefix of PROHIBITED_SECRET_CLI_FLAGS) {
      if (normalized === prefix || normalized.startsWith(`${prefix}=`)) {
        throw new EnvConfigurationError(
          `Passing secrets via CLI argument "${prefix}" is forbidden. Supply credentials strictly via environment variables.`,
        );
      }
    }
  }
}

/**
 * Verifies the live PostgreSQL connection database via `SELECT current_database()` against
 * Level 3 isolation rules using the caller's injected `envSource` consistently.
 */
export async function verifyOperatorDatabaseTarget(
  client: Queryable,
  options: VerifyOperatorDatabaseOptions,
): Promise<string> {
  const envSource = options.envSource ?? process.env;
  const allowTestDatabase = options.allowTestDatabase ?? false;
  const nodeEnv = resolveInjectedNodeEnv(envSource);

  const dbCheck = await client.query<{ current_db: string }>(
    'SELECT current_database() AS current_db;',
  );
  const currentDb = dbCheck.rows[0]?.current_db?.trim();

  if (!currentDb) {
    throw new DatabaseSafetyError(
      `${options.operationName} aborted: could not verify current_database() from PostgreSQL.`,
    );
  }

  if (FORBIDDEN_PREVIOUS_DATABASES.has(currentDb.toLowerCase())) {
    throw new DatabaseSafetyError(
      `${options.operationName} aborted: database "${currentDb}" is protected.`,
    );
  }

  const isDevTarget = currentDb === LEVEL3_DEV_DATABASE_NAME;
  const isPermittedTestTarget =
    allowTestDatabase &&
    nodeEnv !== 'production' &&
    currentDb === LEVEL3_TEST_DATABASE_NAME;

  if (currentDb.toLowerCase().endsWith('_test') && !isPermittedTestTarget) {
    throw new DatabaseSafetyError(
      `${options.operationName} aborted: test database "${currentDb}" is forbidden in ${nodeEnv} mode or requires explicit test authorization.`,
    );
  }

  if (nodeEnv !== 'production' && !isDevTarget && !isPermittedTestTarget) {
    throw new DatabaseSafetyError(
      `${options.operationName} aborted: database "${currentDb}" is not an authorized Level 3 target ("${LEVEL3_DEV_DATABASE_NAME}").`,
    );
  }

  return currentDb;
}
