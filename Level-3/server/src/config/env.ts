import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import dotenv from 'dotenv';

export type NodeEnvironment = 'development' | 'test' | 'production';

export const LEVEL3_DEV_DATABASE_NAME = 'ransora_devtrace_l3';
export const LEVEL3_TEST_DATABASE_NAME = 'ransora_devtrace_l3_test';

/**
 * Databases belonging to earlier internship levels or PostgreSQL internals
 * that Level 3 must never connect to, migrate, seed, or modify.
 */
export const FORBIDDEN_PREVIOUS_DATABASES: ReadonlySet<string> = new Set([
  'ransora_devtrace',
  'ransora_devtrace_test',
  'ransora_devtrace_lite',
  'postgres',
  'template0',
  'template1',
]);

export const MIN_JWT_SECRET_LENGTH = 32;

export interface SafeDatabaseTarget {
  readonly host: string;
  readonly port: number;
  readonly databaseName: string;
}

export const MAX_ACCESS_TOKEN_TTL_SECONDS = 86_400;
export const MAX_TRUST_PROXY_HOPS = 5;

export interface JwtEnvConfig {
  readonly accessSecret: string | undefined;
  readonly refreshSecret: string | undefined;
  readonly accessExpiresIn: string;
  readonly accessExpiresInSeconds: number;
  readonly refreshExpiresDays: number;
}

export interface ValidatedAuthSecrets {
  readonly accessSecret: string;
  readonly refreshSecret: string;
  readonly accessExpiresIn: string;
  readonly accessExpiresInSeconds: number;
  readonly refreshExpiresDays: number;
}

export interface ServerEnvConfig {
  readonly nodeEnv: NodeEnvironment;
  readonly host: string;
  readonly port: number;
  readonly corsOrigins: readonly string[];
  readonly serveClient: boolean;
  readonly trustProxy: boolean;
  readonly trustProxyHops: number;
  readonly databaseUrl: string;
  readonly testDatabaseUrl: string | undefined;
  readonly devDbTarget: SafeDatabaseTarget;
  readonly testDbTarget: SafeDatabaseTarget | undefined;
  readonly jwt: JwtEnvConfig;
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

const DB_PLACEHOLDER_TOKENS = [
  'your_db_user',
  'your_db_password',
  '<db_user>',
  '<db_password>',
] as const;

const SECRET_PLACEHOLDER_TOKENS = [
  'replace_with_min_32_char_random_access_secret',
  'replace_with_min_32_char_random_refresh_secret',
  'changeme',
  'your_jwt_secret',
] as const;

let dotenvLoaded = false;

/**
 * Walks upward from this module's location to find the monorepo root
 * (identified by tsconfig.base.json) regardless of running from TS source or dist/.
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

export function loadWorkspaceEnvFile(
  envFilePath?: string,
  targetEnv: NodeJS.ProcessEnv = process.env,
): string {
  const resolvedPath = envFilePath ?? path.join(resolveWorkspaceRoot(), '.env');
  if (targetEnv.NODE_ENV?.trim().toLowerCase() === 'production') {
    return resolvedPath;
  }

  const shouldLoad =
    envFilePath !== undefined || (!dotenvLoaded && targetEnv === process.env);

  if (shouldLoad && existsSync(resolvedPath)) {
    dotenv.config({ path: resolvedPath, quiet: true, processEnv: targetEnv });
    if (envFilePath === undefined && targetEnv === process.env) {
      dotenvLoaded = true;
    }
  }
  return resolvedPath;
}

function normalizeHostForComparison(hostname: string): string {
  const lowered = hostname.trim().toLowerCase();
  if (lowered === '127.0.0.1' || lowered === '::1' || lowered === '[::1]') {
    return 'localhost';
  }
  return lowered;
}

function containsDbPlaceholder(rawUrl: string): boolean {
  const lowered = rawUrl.toLowerCase();
  return DB_PLACEHOLDER_TOKENS.some((token) => lowered.includes(token));
}

function containsSecretPlaceholder(rawSecret: string): boolean {
  const lowered = rawSecret.toLowerCase();
  return SECRET_PLACEHOLDER_TOKENS.some((token) => lowered.includes(token));
}

/**
 * Validates a PostgreSQL connection URL and extracts non-sensitive target
 * metadata (host, port, databaseName). Rejects Level 1/2 databases and system DBs.
 * Never includes credentials or raw URIs in error messages.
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

  if (containsDbPlaceholder(trimmed)) {
    throw new EnvConfigurationError(
      `${variableName} still contains placeholder credentials from .env.example. Update your local untracked .env file with real PostgreSQL credentials.`,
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

  if (FORBIDDEN_PREVIOUS_DATABASES.has(databaseName.toLowerCase())) {
    throw new DatabaseSafetyError(
      `${variableName} targets protected/previous-level database "${databaseName}". Level 3 must use only "${LEVEL3_DEV_DATABASE_NAME}" and "${LEVEL3_TEST_DATABASE_NAME}".`,
    );
  }

  const port = parsedUrl.port ? Number(parsedUrl.port) : 5432;
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new EnvConfigurationError(
      `${variableName} contains an invalid TCP port number.`,
    );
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
 * Verifies that DATABASE_URL and TEST_DATABASE_URL refer to distinct Level 3
 * databases (`ransora_devtrace_l3` and `ransora_devtrace_l3_test`).
 */
export function assertDistinctDatabaseTargets(
  databaseUrl: string,
  testDatabaseUrl: string,
  options: { nodeEnv?: NodeEnvironment } = {},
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

  if (
    options.nodeEnv !== 'production' &&
    devTarget.databaseName !== LEVEL3_DEV_DATABASE_NAME
  ) {
    throw new DatabaseSafetyError(
      `DATABASE_URL database name ("${devTarget.databaseName}") must be "${LEVEL3_DEV_DATABASE_NAME}" in ${options.nodeEnv ?? 'non-production'} environments.`,
    );
  }

  if (!testTarget.databaseName.toLowerCase().endsWith('_test')) {
    throw new DatabaseSafetyError(
      `TEST_DATABASE_URL database name ("${testTarget.databaseName}") must end with "_test" (expected "${LEVEL3_TEST_DATABASE_NAME}").`,
    );
  }

  if (testTarget.databaseName !== LEVEL3_TEST_DATABASE_NAME) {
    throw new DatabaseSafetyError(
      `TEST_DATABASE_URL database name ("${testTarget.databaseName}") must be "${LEVEL3_TEST_DATABASE_NAME}".`,
    );
  }

  return { devTarget, testTarget };
}

/**
 * Builds an in-memory maintenance connection URI (defaulting to "postgres")
 * using the same host, port, and credentials as an existing validated URI.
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
  if (
    normalized === 'development' ||
    normalized === 'test' ||
    normalized === 'production'
  ) {
    return normalized;
  }
  throw new EnvConfigurationError(
    `NODE_ENV must be one of: development, test, production (received "${rawNodeEnv}").`,
  );
}

function parseHost(rawHost: string | undefined, nodeEnv: NodeEnvironment): string {
  const defaultHost = nodeEnv === 'production' ? '0.0.0.0' : '127.0.0.1';
  if (!rawHost || rawHost.trim() === '') {
    return defaultHost;
  }
  const trimmed = rawHost.trim();
  const hasSinglePortSuffix = /^[^:]+:\d+$/.test(trimmed);
  if (/^[a-z]+:\/\//i.test(trimmed) || /[\s/]/.test(trimmed) || hasSinglePortSuffix) {
    throw new EnvConfigurationError(
      'HOST must be a bare hostname or IP address without scheme, path, port, or whitespace.',
    );
  }
  return trimmed;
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

function parseBooleanFlag(
  rawValue: string | undefined,
  varName: string,
  defaultValue: boolean,
): boolean {
  if (!rawValue || rawValue.trim() === '') {
    return defaultValue;
  }
  const normalized = rawValue.trim().toLowerCase();
  if (normalized === 'true' || normalized === '1') {
    return true;
  }
  if (normalized === 'false' || normalized === '0') {
    return false;
  }
  throw new EnvConfigurationError(`${varName} must be a boolean (true or false).`);
}

function parseTrustProxyHops(rawValue: string | undefined): number {
  if (!rawValue || rawValue.trim() === '') {
    return 1;
  }
  const parsed = Number(rawValue.trim());
  if (!Number.isInteger(parsed) || parsed < 1 || parsed > MAX_TRUST_PROXY_HOPS) {
    throw new EnvConfigurationError(
      `TRUST_PROXY_HOPS must be an integer between 1 and ${MAX_TRUST_PROXY_HOPS}.`,
    );
  }
  return parsed;
}

function parseCorsOrigins(rawOrigins: string | undefined): string[] {
  if (!rawOrigins || rawOrigins.trim() === '') {
    return [];
  }

  const parsed: string[] = [];
  for (const candidate of rawOrigins.split(',')) {
    const trimmed = candidate.trim();
    if (trimmed.length === 0) {
      continue;
    }

    const canonical = parseStrictHttpOrigin(trimmed);
    if (!canonical) {
      throw new EnvConfigurationError(
        `Invalid origin "${trimmed}" in CORS_ORIGIN configuration. Expected canonical http(s)://hostname[:port] origins.`,
      );
    }
    parsed.push(canonical);
  }

  return [...new Set(parsed)];
}

/**
 * Parses a strict canonical HTTP/HTTPS origin (`http(s)://hostname[:port]`),
 * rejecting wildcards, paths, credentials (`user:pass@`), `"null"`, queries, or fragments.
 */
export function parseStrictHttpOrigin(rawOrigin: string): string | null {
  const trimmed = rawOrigin.trim();
  if (trimmed.length === 0 || trimmed.toLowerCase() === 'null') {
    return null;
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return null;
  }

  if (parsed.username !== '' || parsed.password !== '') {
    return null;
  }

  if (parsed.origin !== trimmed) {
    return null;
  }

  return parsed.origin;
}

function validateJwtSecret(
  rawSecret: string | undefined,
  variableName: string,
  required: boolean,
): string | undefined {
  const trimmed = rawSecret?.trim();

  if (!trimmed) {
    if (required) {
      throw new EnvConfigurationError(
        `${variableName} is required and must be at least ${MIN_JWT_SECRET_LENGTH} characters.`,
      );
    }
    return undefined;
  }

  if (containsSecretPlaceholder(trimmed)) {
    throw new EnvConfigurationError(
      `${variableName} still contains a placeholder value from .env.example.`,
    );
  }

  if (trimmed.length < MIN_JWT_SECRET_LENGTH) {
    throw new EnvConfigurationError(
      `${variableName} must be at least ${MIN_JWT_SECRET_LENGTH} characters long.`,
    );
  }

  return trimmed;
}

function parseAccessExpiresInSeconds(rawDuration: string | undefined): {
  raw: string;
  seconds: number;
} {
  const normalized = rawDuration?.trim() || '15m';
  const match = /^(\d+)(s|m|h|d)?$/i.exec(normalized);
  if (!match || !match[1]) {
    throw new EnvConfigurationError(
      'JWT_ACCESS_EXPIRES_IN must be a positive duration such as "15m", "900s", or "1h".',
    );
  }

  const amount = Number(match[1]);
  const unit = (match[2] ?? 's').toLowerCase();
  const multiplier = unit === 'd' ? 86_400 : unit === 'h' ? 3600 : unit === 'm' ? 60 : 1;
  const seconds = amount * multiplier;

  if (
    !Number.isSafeInteger(seconds) ||
    seconds < 1 ||
    seconds > MAX_ACCESS_TOKEN_TTL_SECONDS
  ) {
    throw new EnvConfigurationError(
      `JWT_ACCESS_EXPIRES_IN must resolve between 1 and ${MAX_ACCESS_TOKEN_TTL_SECONDS} seconds.`,
    );
  }

  return { raw: normalized, seconds };
}

/**
 * Validates any raw JWT secret cleanly with zero silent fallback defaults.
 */
export function assertValidJwtSecret(
  rawSecret: string | undefined,
  variableName: string,
): string {
  const validated = validateJwtSecret(rawSecret, variableName, true);
  if (!validated) {
    throw new EnvConfigurationError(`${variableName} is required.`);
  }
  return validated;
}

/**
 * Requires complete, distinct >=32-character access and refresh secrets when
 * booting authentication services or signing/verifying tokens.
 */
export function requireAuthEnvSecrets(config: ServerEnvConfig): ValidatedAuthSecrets {
  const accessSecret = assertValidJwtSecret(config.jwt.accessSecret, 'JWT_ACCESS_SECRET');
  const refreshSecret = assertValidJwtSecret(
    config.jwt.refreshSecret,
    'JWT_REFRESH_SECRET',
  );

  if (accessSecret === refreshSecret) {
    throw new EnvConfigurationError(
      'JWT_ACCESS_SECRET and JWT_REFRESH_SECRET must be distinct secrets.',
    );
  }

  return {
    accessSecret,
    refreshSecret,
    accessExpiresIn: config.jwt.accessExpiresIn,
    accessExpiresInSeconds: config.jwt.accessExpiresInSeconds,
    refreshExpiresDays: config.jwt.refreshExpiresDays,
  };
}

function parsePositiveDays(rawDays: string | undefined, defaultDays: number): number {
  if (!rawDays || rawDays.trim() === '') {
    return defaultDays;
  }
  const parsed = Number(rawDays.trim());
  if (!Number.isInteger(parsed) || parsed < 1 || parsed > 90) {
    throw new EnvConfigurationError(
      'JWT_REFRESH_EXPIRES_DAYS must be an integer between 1 and 90.',
    );
  }
  return parsed;
}

export interface LoadServerEnvOptions {
  readonly requireTestDatabase?: boolean;
  readonly requireAuthSecrets?: boolean;
  /**
   * Production web servers require a non-empty `CORS_ORIGIN` allowlist so
   * cookie CSRF checks and Socket.IO origin verification never reject all
   * browser clients silently. Isolated DB-only operator CLIs may opt out.
   */
  readonly requireCorsOrigins?: boolean;
  readonly dotenvFilePath?: string;
}

/**
 * Loads and validates Level 3 server environment configuration from process.env
 * (populated from root .env only outside `NODE_ENV=production`).
 */
export function loadServerEnv(
  envSource: NodeJS.ProcessEnv = process.env,
  options: LoadServerEnvOptions = {},
): ServerEnvConfig {
  const rawInitialNodeEnv = envSource.NODE_ENV?.trim().toLowerCase();
  if (
    rawInitialNodeEnv !== 'production' &&
    (envSource === process.env || options.dotenvFilePath !== undefined)
  ) {
    loadWorkspaceEnvFile(options.dotenvFilePath, envSource);
  }

  const nodeEnv = parseNodeEnv(envSource.NODE_ENV);
  const host = parseHost(envSource.HOST, nodeEnv);
  const port = parsePort(envSource.PORT);
  const corsOrigins = parseCorsOrigins(envSource.CORS_ORIGIN);
  const serveClient = parseBooleanFlag(
    envSource.SERVE_CLIENT,
    'SERVE_CLIENT',
    nodeEnv === 'production',
  );
  const trustProxy = parseBooleanFlag(envSource.TRUST_PROXY, 'TRUST_PROXY', false);
  const configuredTrustProxyHops = parseTrustProxyHops(envSource.TRUST_PROXY_HOPS);
  const trustProxyHops = trustProxy ? configuredTrustProxyHops : 0;

  const rawDatabaseUrl = envSource.DATABASE_URL;
  const devDbTarget = parseSafeDbTarget(rawDatabaseUrl, 'DATABASE_URL');
  const databaseUrl = (rawDatabaseUrl as string).trim();

  if (nodeEnv !== 'production' && devDbTarget.databaseName !== LEVEL3_DEV_DATABASE_NAME) {
    throw new DatabaseSafetyError(
      `DATABASE_URL database name ("${devDbTarget.databaseName}") must be "${LEVEL3_DEV_DATABASE_NAME}" in ${nodeEnv} mode.`,
    );
  }

  if (
    nodeEnv === 'production' &&
    devDbTarget.databaseName.toLowerCase().endsWith('_test')
  ) {
    throw new DatabaseSafetyError(
      `DATABASE_URL must never point to a "*_test" database ("${devDbTarget.databaseName}") in production mode.`,
    );
  }

  const rawTestDatabaseUrl = envSource.TEST_DATABASE_URL?.trim();
  if (nodeEnv === 'production' && rawTestDatabaseUrl && rawTestDatabaseUrl.length > 0) {
    throw new DatabaseSafetyError(
      'TEST_DATABASE_URL must never be set when NODE_ENV=production.',
    );
  }

  const mustHaveTestDb = nodeEnv === 'test' || options.requireTestDatabase === true;

  let testDatabaseUrl: string | undefined;
  let testDbTarget: SafeDatabaseTarget | undefined;

  if (mustHaveTestDb || (rawTestDatabaseUrl && rawTestDatabaseUrl.length > 0)) {
    const validated = assertDistinctDatabaseTargets(
      databaseUrl,
      rawTestDatabaseUrl ?? '',
      { nodeEnv },
    );
    testDatabaseUrl = rawTestDatabaseUrl;
    testDbTarget = validated.testTarget;
  }

  const requireAuthSecrets = options.requireAuthSecrets ?? nodeEnv === 'production';
  const skipAuthSecretValidation = options.requireAuthSecrets === false;
  const accessSecret = skipAuthSecretValidation
    ? undefined
    : validateJwtSecret(
        envSource.JWT_ACCESS_SECRET,
        'JWT_ACCESS_SECRET',
        requireAuthSecrets,
      );
  const refreshSecret = skipAuthSecretValidation
    ? undefined
    : validateJwtSecret(
        envSource.JWT_REFRESH_SECRET,
        'JWT_REFRESH_SECRET',
        requireAuthSecrets,
      );

  if (accessSecret && refreshSecret && accessSecret === refreshSecret) {
    throw new EnvConfigurationError(
      'JWT_ACCESS_SECRET and JWT_REFRESH_SECRET must be distinct secrets.',
    );
  }

  const requireCorsOrigins = options.requireCorsOrigins ?? nodeEnv === 'production';
  if (requireCorsOrigins && corsOrigins.length === 0) {
    throw new EnvConfigurationError(
      'CORS_ORIGIN must configure one or more canonical HTTP/HTTPS origins in production.',
    );
  }

  const parsedAccessTtl = parseAccessExpiresInSeconds(envSource.JWT_ACCESS_EXPIRES_IN);
  const refreshExpiresDays = parsePositiveDays(envSource.JWT_REFRESH_EXPIRES_DAYS, 7);

  return {
    nodeEnv,
    host,
    port,
    corsOrigins,
    serveClient,
    trustProxy,
    trustProxyHops,
    databaseUrl,
    testDatabaseUrl,
    devDbTarget,
    testDbTarget,
    jwt: {
      accessSecret,
      refreshSecret,
      accessExpiresIn: parsedAccessTtl.raw,
      accessExpiresInSeconds: parsedAccessTtl.seconds,
      refreshExpiresDays,
    },
  };
}
