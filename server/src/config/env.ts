import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import dotenv from 'dotenv';

export type NodeEnvironment = 'development' | 'test' | 'production';

export interface SafeDatabaseTarget {
  readonly host: string;
  readonly port: number;
  readonly databaseName: string;
}

export interface ServerEnvConfig {
  readonly nodeEnv: NodeEnvironment;
  readonly port: number;
  readonly corsOrigins: readonly string[];
  readonly databaseUrl: string;
  readonly testDatabaseUrl: string | undefined;
  readonly devDbTarget: SafeDatabaseTarget;
  readonly testDbTarget: SafeDatabaseTarget | undefined;
}

export class EnvConfigurationError extends Error {
  public constructor(message: string) {
    super(message);
    this.name = 'EnvConfigurationError';
  }
}

export class DatabaseSafetyError extends Error {
  public constructor(message: string) {
    super(message);
    this.name = 'DatabaseSafetyError';
  }
}

const PLACEHOLDER_TOKENS = [
  'your_db_user',
  'your_db_password',
  '<db_user>',
  '<db_password>',
] as const;

let dotenvLoaded = false;

/**
 * Walks upward from this module's location to find the monorepo root
 * (identified by tsconfig.base.json) regardless of whether running from
 * TypeScript source (server/src/...) or compiled JS (server/dist/src/...).
 */
export function resolveWorkspaceRoot(): string {
  let currentDir = path.dirname(fileURLToPath(import.meta.url));

  for (let depth = 0; depth < 6; depth += 1) {
    if (existsSync(path.join(currentDir, 'tsconfig.base.json'))) {
      return currentDir;
    }
    const parentDir = path.dirname(currentDir);
    if (parentDir === currentDir) {
      break;
    }
    currentDir = parentDir;
  }

  return process.cwd();
}

export function loadWorkspaceEnvFile(): string {
  const rootEnvPath = path.join(resolveWorkspaceRoot(), '.env');
  if (!dotenvLoaded && existsSync(rootEnvPath)) {
    dotenv.config({ path: rootEnvPath, quiet: true });
    dotenvLoaded = true;
  }
  return rootEnvPath;
}

function normalizeHostForComparison(hostname: string): string {
  const lowered = hostname.trim().toLowerCase();
  if (lowered === '127.0.0.1' || lowered === '::1' || lowered === '[::1]') {
    return 'localhost';
  }
  return lowered;
}

function containsPlaceholderCredentials(rawUrl: string): boolean {
  const lowered = rawUrl.toLowerCase();
  return PLACEHOLDER_TOKENS.some((token) => lowered.includes(token));
}

/**
 * Validates a PostgreSQL connection URL and extracts non-sensitive target
 * metadata (host, port, databaseName). Never includes credentials in errors
 * or return values.
 */
export function parseSafeDbTarget(
  connectionString: string | undefined,
  variableName: string,
): SafeDatabaseTarget {
  if (!connectionString || connectionString.trim() === '') {
    throw new EnvConfigurationError(
      `${variableName} is missing. Configure ${variableName} in your local untracked .env file (see .env.example).`,
    );
  }

  const trimmed = connectionString.trim();

  if (containsPlaceholderCredentials(trimmed)) {
    throw new EnvConfigurationError(
      `${variableName} still contains placeholder credentials from .env.example. Update your local untracked .env file with real local PostgreSQL credentials.`,
    );
  }

  let parsedUrl: URL;
  try {
    parsedUrl = new URL(trimmed);
  } catch {
    throw new EnvConfigurationError(
      `${variableName} is not a valid PostgreSQL connection URI (expected postgresql://<user>:<password>@<host>:<port>/<database>).`,
    );
  }

  if (parsedUrl.protocol !== 'postgresql:' && parsedUrl.protocol !== 'postgres:') {
    throw new EnvConfigurationError(
      `${variableName} must use the postgresql:// or postgres:// protocol.`,
    );
  }

  const databaseName = decodeURIComponent(parsedUrl.pathname.replace(/^\/+/, '').trim());
  if (!databaseName || databaseName.includes('/')) {
    throw new EnvConfigurationError(
      `${variableName} must include a valid target database name in its path.`,
    );
  }

  const port = parsedUrl.port ? Number(parsedUrl.port) : 5432;
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new EnvConfigurationError(`${variableName} contains an invalid TCP port number.`);
  }

  if (!parsedUrl.hostname) {
    throw new EnvConfigurationError(`${variableName} must specify a database hostname.`);
  }

  return {
    host: parsedUrl.hostname,
    port,
    databaseName,
  };
}

/**
 * Verifies that DATABASE_URL and TEST_DATABASE_URL refer to distinct databases
 * and that the test database follows the explicit *_test naming convention.
 */
export function assertDistinctDatabaseTargets(
  databaseUrl: string,
  testDatabaseUrl: string,
): { devTarget: SafeDatabaseTarget; testTarget: SafeDatabaseTarget } {
  const devTarget = parseSafeDbTarget(databaseUrl, 'DATABASE_URL');
  const testTarget = parseSafeDbTarget(testDatabaseUrl, 'TEST_DATABASE_URL');

  if (databaseUrl.trim() === testDatabaseUrl.trim()) {
    throw new DatabaseSafetyError(
      'TEST_DATABASE_URL must never equal DATABASE_URL. Automated tests require an isolated test database.',
    );
  }

  const sameHost =
    normalizeHostForComparison(devTarget.host) ===
    normalizeHostForComparison(testTarget.host);
  const samePort = devTarget.port === testTarget.port;
  const sameDbName =
    devTarget.databaseName.toLowerCase() === testTarget.databaseName.toLowerCase();

  if (sameHost && samePort && sameDbName) {
    throw new DatabaseSafetyError(
      `TEST_DATABASE_URL resolves to the same PostgreSQL database ("${devTarget.databaseName}") as DATABASE_URL.`,
    );
  }

  if (!testTarget.databaseName.toLowerCase().endsWith('_test')) {
    throw new DatabaseSafetyError(
      `TEST_DATABASE_URL database name ("${testTarget.databaseName}") must end with "_test" (expected "ransora_devtrace_test").`,
    );
  }

  return { devTarget, testTarget };
}

/**
 * Builds an in-memory maintenance connection URI (defaulting to the "postgres"
 * system database) using the same host, port, and credentials as an existing
 * validated connection URI. Used strictly for read-only preflight inspection
 * and safe non-destructive CREATE DATABASE checks.
 */
export function buildMaintenanceDatabaseUrl(
  baseConnectionString: string,
  maintenanceDatabase = 'postgres',
): string {
  parseSafeDbTarget(baseConnectionString, 'DATABASE_URL');
  const parsed = new URL(baseConnectionString.trim());
  parsed.pathname = `/${encodeURIComponent(maintenanceDatabase)}`;
  return parsed.toString();
}

function parseNodeEnv(rawNodeEnv: string | undefined): NodeEnvironment {
  if (!rawNodeEnv || rawNodeEnv.trim() === '') {
    return 'development';
  }
  const normalized = rawNodeEnv.trim().toLowerCase();
  if (normalized === 'development' || normalized === 'test' || normalized === 'production') {
    return normalized;
  }
  throw new EnvConfigurationError(
    `NODE_ENV must be one of: development, test, production (received "${rawNodeEnv}").`,
  );
}

function parsePort(rawPort: string | undefined): number {
  if (!rawPort || rawPort.trim() === '') {
    return 5000;
  }
  const parsed = Number(rawPort.trim());
  if (!Number.isInteger(parsed) || parsed < 1 || parsed > 65535) {
    throw new EnvConfigurationError('PORT must be an integer between 1 and 65535.');
  }
  return parsed;
}

function parseCorsOrigins(rawOrigins: string | undefined): string[] {
  if (!rawOrigins || rawOrigins.trim() === '') {
    return [];
  }
  return rawOrigins
    .split(',')
    .map((origin) => origin.trim())
    .filter((origin) => origin.length > 0);
}

/**
 * Loads and validates server environment configuration from process.env
 * (populated from root .env when present).
 */
export function loadServerEnv(
  envSource: NodeJS.ProcessEnv = process.env,
  options: { requireTestDatabase?: boolean } = {},
): ServerEnvConfig {
  if (envSource === process.env) {
    loadWorkspaceEnvFile();
  }

  const nodeEnv = parseNodeEnv(envSource.NODE_ENV);
  const port = parsePort(envSource.PORT);
  const corsOrigins = parseCorsOrigins(envSource.CORS_ORIGIN);

  const rawDatabaseUrl = envSource.DATABASE_URL;
  const devDbTarget = parseSafeDbTarget(rawDatabaseUrl, 'DATABASE_URL');
  const databaseUrl = (rawDatabaseUrl as string).trim();

  const rawTestDatabaseUrl = envSource.TEST_DATABASE_URL?.trim();
  const mustHaveTestDb = nodeEnv === 'test' || options.requireTestDatabase === true;

  let testDatabaseUrl: string | undefined;
  let testDbTarget: SafeDatabaseTarget | undefined;

  if (mustHaveTestDb || (rawTestDatabaseUrl && rawTestDatabaseUrl.length > 0)) {
    const validatedTestTarget = parseSafeDbTarget(rawTestDatabaseUrl, 'TEST_DATABASE_URL');
    assertDistinctDatabaseTargets(databaseUrl, rawTestDatabaseUrl as string);
    testDatabaseUrl = rawTestDatabaseUrl;
    testDbTarget = validatedTestTarget;
  }

  return {
    nodeEnv,
    port,
    corsOrigins,
    databaseUrl,
    testDatabaseUrl,
    devDbTarget,
    testDbTarget,
  };
}
