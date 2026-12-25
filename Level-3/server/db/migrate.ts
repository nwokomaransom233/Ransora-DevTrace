import { createHash } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

import pg from 'pg';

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
  parseSafeDbTarget,
  resolveWorkspaceRoot,
  type SafeDatabaseTarget,
  type ServerEnvConfig,
} from '../src/config/env.ts';
import { resolveInjectedNodeEnv } from './operatorDbSafety.ts';

export interface MigrationClient extends Queryable {
  release(): void;
}

export interface MigrationPool {
  connect(): Promise<MigrationClient>;
  readonly Client?: unknown;
  readonly options?: {
    readonly connectionString?: string | undefined;
    readonly host?: string | undefined;
    readonly port?: number | undefined;
    readonly database?: string | undefined;
    readonly options?: string | undefined;
    readonly Client?: unknown;
  };
}

export interface MigrationRunOptions {
  readonly expectedDatabaseName?: string;
  readonly nodeEnv?: NodeEnvironment;
  readonly connectionHost?: string;
  readonly connectionUrl?: string;
  readonly envSource?: NodeJS.ProcessEnv;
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

const SAFE_ROUTING_ENDPOINT_PATTERN = /^[a-z0-9][a-z0-9._-]*$/i;

/**
 * Normalizes a database hostname consistently across URL parsing, explicit CLI
 * host metadata, and pool configuration (`trim`, bracket-strip, lowercase,
 * trailing-dot strip).
 */
export function normalizeMigrationHostname(hostname: string): string {
  return hostname
    .trim()
    .replace(/^\[(.+)\]$/, '$1')
    .toLowerCase()
    .replace(/\.+$/, '');
}

/**
 * Fails closed if a migration connection targets a missing/empty hostname, an
 * obfuscated/ambiguous host representation (`%`-encoded sequences, comma-delimited
 * multi-host targets, whitespace, or socket paths), or a known Neon transaction-pooled
 * endpoint (`-pooler`), where PgBouncer transaction pooling can drop session-level
 * `pg_advisory_lock` guarantees between transactions.
 * Normal runtime traffic (`loadServerEnv`) is intentionally not restricted.
 */
export function assertSafeMigrationConnectionHost(hostname: string): void {
  const trimmed = hostname.trim();
  if (trimmed.length === 0) {
    throw new DatabaseSafetyError(
      'Migration aborted: database connection hostname is missing.',
    );
  }

  if (trimmed.includes('%')) {
    throw new DatabaseSafetyError(
      'Migration aborted: percent-encoded database hostnames are forbidden for migrations. Use an explicit unencoded direct hostname.',
    );
  }

  if (trimmed.includes(',')) {
    throw new DatabaseSafetyError(
      'Migration aborted: multi-host database connection strings are forbidden for migrations. Supply a single direct PostgreSQL hostname.',
    );
  }

  if (/[\s/]/.test(trimmed)) {
    throw new DatabaseSafetyError(
      'Migration aborted: invalid database hostname format for migration connection.',
    );
  }

  const normalizedHost = normalizeMigrationHostname(trimmed);

  if (normalizedHost.length === 0) {
    throw new DatabaseSafetyError(
      'Migration aborted: database connection hostname is missing.',
    );
  }

  const labels = normalizedHost.split('.');
  const isNeonDomain =
    normalizedHost === 'neon.tech' || normalizedHost.endsWith('.neon.tech');
  const hasPoolerLabel = labels.some(
    (label) => label === 'pooler' || label.endsWith('-pooler'),
  );

  if (isNeonDomain && hasPoolerLabel) {
    throw new DatabaseSafetyError(
      `Migration aborted: hostname "${normalizedHost}" is a Neon pooled endpoint (-pooler). Session-level PostgreSQL advisory locks require Neon's direct (non-pooled) connection endpoint.`,
    );
  }
}

/**
 * Tokenizes PostgreSQL startup `options` / `PGOPTIONS` strings and fails closed if any
 * Neon `endpoint` or legacy `project` routing instruction targets a `-pooler` endpoint,
 * repeats conflicting routing targets, or uses ambiguous/malformed quoting or escapes.
 * Returns the normalized safe direct endpoint identifier when explicitly present, or `null`.
 */
export function assertSafeMigrationOptionsValue(
  rawOptions: string,
  sourceLabel = 'connection options',
): string | null {
  const trimmed = rawOptions.trim();
  if (trimmed.length === 0) {
    return null;
  }

  let seenRoutingTarget: string | null = null;

  const inspectAssignment = (candidate: string): void => {
    const trimmedCandidate = candidate.trim();
    if (trimmedCandidate.length === 0) {
      return;
    }

    const eqIdx = trimmedCandidate.indexOf('=');
    if (eqIdx === -1) {
      const cleanedFlag = trimmedCandidate
        .replace(/\\/g, '')
        .replace(/^['"]+|['"]+$/g, '')
        .trim()
        .toLowerCase();
      if (cleanedFlag === 'endpoint' || cleanedFlag === 'project') {
        throw new DatabaseSafetyError(
          `Migration aborted: ambiguous PostgreSQL endpoint-routing syntax in ${sourceLabel}.`,
        );
      }
      return;
    }

    const rawKey = trimmedCandidate.slice(0, eqIdx);
    if (rawKey.includes(',') || rawKey.includes(';')) {
      for (const segment of trimmedCandidate.split(/[,;]/)) {
        if (segment.trim().length > 0) {
          inspectAssignment(segment);
        }
      }
      return;
    }

    const normalizedKey = rawKey
      .replace(/\\/g, '')
      .replace(/^['"]+|['"]+$/g, '')
      .trim()
      .toLowerCase();

    if (normalizedKey !== 'endpoint' && normalizedKey !== 'project') {
      return;
    }

    const rawVal = trimmedCandidate.slice(eqIdx + 1).trim();
    if (rawVal.length === 0) {
      throw new DatabaseSafetyError(
        `Migration aborted: ambiguous empty endpoint-routing option in ${sourceLabel}.`,
      );
    }

    let unwrapped = rawVal;
    const firstChar = rawVal[0];
    if (firstChar === "'" || firstChar === '"') {
      if (rawVal.length < 2 || !rawVal.endsWith(firstChar)) {
        throw new DatabaseSafetyError(
          `Migration aborted: ambiguous quoted endpoint-routing option in ${sourceLabel}.`,
        );
      }
      unwrapped = rawVal.slice(1, -1);
      if (unwrapped.includes("'") || unwrapped.includes('"')) {
        throw new DatabaseSafetyError(
          `Migration aborted: ambiguous quoted endpoint-routing option in ${sourceLabel}.`,
        );
      }
    } else if (rawVal.includes("'") || rawVal.includes('"')) {
      throw new DatabaseSafetyError(
        `Migration aborted: ambiguous quoted endpoint-routing option in ${sourceLabel}.`,
      );
    }

    const normalizedVal = unwrapped.trim().toLowerCase();
    if (
      normalizedVal.length === 0 ||
      !SAFE_ROUTING_ENDPOINT_PATTERN.test(normalizedVal)
    ) {
      throw new DatabaseSafetyError(
        `Migration aborted: ambiguous or unsafe endpoint-routing option in ${sourceLabel}.`,
      );
    }

    const labels = normalizedVal.split('.');
    if (labels.some((label) => label === 'pooler' || label.endsWith('-pooler'))) {
      throw new DatabaseSafetyError(
        `Migration aborted: Neon pooled endpoint override in ${sourceLabel} is forbidden for migrations.`,
      );
    }

    if (seenRoutingTarget !== null && seenRoutingTarget !== normalizedVal) {
      throw new DatabaseSafetyError(
        `Migration aborted: conflicting or repeated endpoint/project overrides in ${sourceLabel} are forbidden for migrations.`,
      );
    }

    seenRoutingTarget = normalizedVal;
  };

  const tokens = trimmed.split(/\s+/);
  for (let i = 0; i < tokens.length; i += 1) {
    const token = tokens[i];
    if (!token) {
      continue;
    }

    if (token === '-c' || token === '-C') {
      if (i + 1 >= tokens.length) {
        throw new DatabaseSafetyError(
          `Migration aborted: ambiguous PostgreSQL startup option syntax in ${sourceLabel}.`,
        );
      }
      i += 1;
      inspectAssignment(tokens[i] ?? '');
      continue;
    }

    if (token.length > 2 && (token.startsWith('-c') || token.startsWith('-C'))) {
      inspectAssignment(token.slice(2));
      continue;
    }

    if (token.startsWith('--')) {
      inspectAssignment(token.slice(2));
      continue;
    }

    inspectAssignment(token);
  }

  return seenRoutingTarget;
}

/**
 * Validates `PGOPTIONS` from both the injected `envSource` and the real
 * `process.env`, because `pg.ConnectionParameters` falls back to ambient
 * `process.env.PGOPTIONS` whenever `connectionString` omits `?options=`.
 */
export function assertSafeMigrationProcessOptions(
  envSource?: NodeJS.ProcessEnv,
): string | null {
  const hasExplicitInjectedPgOptions =
    envSource !== undefined && typeof envSource.PGOPTIONS === 'string';
  const injectedTrimmed = hasExplicitInjectedPgOptions
    ? (envSource.PGOPTIONS as string).trim()
    : '';
  const ambientTrimmed =
    typeof process.env.PGOPTIONS === 'string' ? process.env.PGOPTIONS.trim() : '';

  const injectedTarget =
    injectedTrimmed.length > 0
      ? assertSafeMigrationOptionsValue(injectedTrimmed, 'PGOPTIONS')
      : null;
  const ambientTarget =
    ambientTrimmed.length > 0
      ? assertSafeMigrationOptionsValue(ambientTrimmed, 'ambient process.env.PGOPTIONS')
      : null;

  if (
    envSource !== undefined &&
    envSource !== process.env &&
    hasExplicitInjectedPgOptions &&
    ambientTrimmed.length > 0 &&
    injectedTrimmed !== ambientTrimmed
  ) {
    throw new DatabaseSafetyError(
      'Migration aborted: conflicting PGOPTIONS between injected environment and ambient process.env.PGOPTIONS.',
    );
  }

  if (
    injectedTarget !== null &&
    ambientTarget !== null &&
    injectedTarget !== ambientTarget
  ) {
    throw new DatabaseSafetyError(
      'Migration aborted: conflicting endpoint/project overrides between injected PGOPTIONS and ambient process.env.PGOPTIONS.',
    );
  }

  return ambientTarget ?? injectedTarget ?? null;
}

interface ValidatedMigrationUrlResult {
  readonly target: SafeDatabaseTarget;
  readonly routingTarget: string | null;
}

function validateMigrationConnectionUrlInternal(
  connectionString: string,
  variableName = 'DATABASE_URL',
): ValidatedMigrationUrlResult {
  const target = parseSafeDbTarget(connectionString, variableName);
  const parsedUrl = new URL(connectionString.trim());
  let urlRoutingTarget: string | null = null;

  for (const [rawKey, rawValue] of parsedUrl.searchParams.entries()) {
    const loweredKey = rawKey.trim().toLowerCase();
    if (loweredKey === 'host' || loweredKey === 'hostaddr') {
      throw new DatabaseSafetyError(
        `Migration aborted: query-string "${rawKey}" overrides are forbidden for migrations. Specify a single direct PostgreSQL hostname in the URL authority.`,
      );
    }
    if (loweredKey === 'port') {
      throw new DatabaseSafetyError(
        `Migration aborted: query-string "${rawKey}" overrides are forbidden for migrations. Specify the TCP port in the URL authority.`,
      );
    }
    if (loweredKey === 'options') {
      const entryRoutingTarget = assertSafeMigrationOptionsValue(
        rawValue,
        'connection options',
      );
      if (entryRoutingTarget !== null) {
        if (urlRoutingTarget !== null && urlRoutingTarget !== entryRoutingTarget) {
          throw new DatabaseSafetyError(
            'Migration aborted: conflicting or repeated endpoint/project overrides in connection options are forbidden for migrations.',
          );
        }
        urlRoutingTarget = entryRoutingTarget;
      }
    }
  }

  assertSafeMigrationConnectionHost(target.host);
  return {
    target,
    routingTarget: urlRoutingTarget,
  };
}

/**
 * Validates the complete PostgreSQL migration connection string against driver
 * parser differentials (`pg-connection-string` `?host=`/`?hostaddr=` overrides,
 * percent-encoded hosts, multi-host lists, and pooled endpoint options) before
 * `pool.connect()` is ever invoked.
 */
export function assertSafeMigrationConnectionUrl(
  connectionString: string,
  variableName = 'DATABASE_URL',
): SafeDatabaseTarget {
  return validateMigrationConnectionUrlInternal(connectionString, variableName).target;
}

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

export interface EffectivePgConnectionParameters {
  readonly host: string | undefined;
  readonly port: number;
  readonly database: string | undefined;
  readonly options: string | undefined;
}

interface ValidatedMigrationTargetSnapshot {
  readonly host: string;
  readonly port: number | null;
  readonly database: string | null;
  readonly routingTarget: string | null;
  readonly effectivePgParams: EffectivePgConnectionParameters | null;
}

/**
 * Validates a target migration database name against Level 3 environment and
 * protected-database isolation rules before or during migration execution.
 */
export function assertSafeMigrationDatabaseName(
  databaseName: string,
  effectiveNodeEnv: NodeEnvironment,
  sourceLabel = 'target database',
): string {
  const trimmed = databaseName.trim();
  if (trimmed.length === 0) {
    throw new DatabaseSafetyError(
      `Migration aborted: ${sourceLabel} database name is missing or empty.`,
    );
  }

  if (FORBIDDEN_PREVIOUS_DATABASES.has(trimmed.toLowerCase())) {
    throw new DatabaseSafetyError(
      `Migration aborted: ${sourceLabel} targets protected/previous-level database "${trimmed}".`,
    );
  }

  if (effectiveNodeEnv === 'production') {
    if (trimmed.toLowerCase().endsWith('_test')) {
      throw new DatabaseSafetyError(
        `Migration aborted: production migrations cannot target "*_test" database "${trimmed}".`,
      );
    }
  } else if (
    trimmed !== LEVEL3_DEV_DATABASE_NAME &&
    trimmed !== LEVEL3_TEST_DATABASE_NAME
  ) {
    throw new DatabaseSafetyError(
      `Migration aborted: Level 3 migrations may only target "${LEVEL3_DEV_DATABASE_NAME}" or "${LEVEL3_TEST_DATABASE_NAME}" in ${effectiveNodeEnv} mode, received "${trimmed}".`,
    );
  }

  return trimmed;
}

function resolveEffectivePgConfigParameters(
  config: pg.ClientConfig | undefined,
): EffectivePgConnectionParameters {
  const probeClient = new pg.Client(config);
  const params = (
    probeClient as unknown as {
      connectionParameters: {
        host?: string;
        port?: number;
        database?: string;
        options?: string;
      };
    }
  ).connectionParameters;

  return {
    host: typeof params.host === 'string' ? params.host : undefined,
    port: typeof params.port === 'number' ? params.port : Number.NaN,
    database: typeof params.database === 'string' ? params.database : undefined,
    options: typeof params.options === 'string' ? params.options : undefined,
  };
}

/**
 * Resolves the effective PostgreSQL connection parameters using the installed
 * `pg` driver's own `ConnectionParameters` resolution (matching `pg-pool`'s
 * `newClient()`) without opening a network socket or exposing credentials.
 */
export function resolveEffectivePgPoolParameters(
  pool: pg.Pool,
): EffectivePgConnectionParameters {
  return resolveEffectivePgConfigParameters(pool.options);
}

function validateMigrationPoolBeforeConnect(
  pool: MigrationPool,
  options: MigrationRunOptions,
  effectiveNodeEnv: NodeEnvironment,
): ValidatedMigrationTargetSnapshot {
  if (pool instanceof pg.Pool) {
    if (!pool.options || typeof pool.options !== 'object') {
      throw new DatabaseSafetyError(
        'Migration aborted: pg.Pool configuration object is missing or invalid.',
      );
    }

    const poolClientCtor = (pool as unknown as { Client?: unknown }).Client;
    const optionClientCtor = (pool.options as { Client?: unknown }).Client;
    if (poolClientCtor !== pg.Client || optionClientCtor !== undefined) {
      throw new DatabaseSafetyError(
        'Migration aborted: custom pg.Pool Client implementations are not supported for migrations.',
      );
    }

    if (
      effectiveNodeEnv === 'production' &&
      (pool.totalCount > 0 || pool.idleCount > 0 || pool.waitingCount > 0)
    ) {
      throw new DatabaseSafetyError(
        'Migration aborted: production migrations require a dedicated fresh pg.Pool with no pre-existing connections.',
      );
    }
  } else if (pool.Client !== undefined || pool.options?.Client !== undefined) {
    throw new DatabaseSafetyError(
      'Migration aborted: custom Client overrides are not supported on migration pools.',
    );
  }

  // Snapshot pool options once so intra-check getters cannot cause validation vs. probe drift.
  const poolOptions = pool.options ? { ...pool.options } : undefined;

  const processRoutingTarget = assertSafeMigrationProcessOptions(options.envSource);
  const poolRoutingTarget =
    typeof poolOptions?.options === 'string'
      ? assertSafeMigrationOptionsValue(poolOptions.options, 'pool options')
      : null;

  const validatedHosts = new Set<string>();
  const routingTargets = new Set<string>();
  const expectedPorts = new Set<number>();
  const expectedDbs = new Set<string>();
  if (processRoutingTarget !== null) {
    routingTargets.add(processRoutingTarget);
  }
  if (poolRoutingTarget !== null) {
    routingTargets.add(poolRoutingTarget);
  }

  if (options.connectionUrl !== undefined) {
    const urlCheck = validateMigrationConnectionUrlInternal(options.connectionUrl);
    validatedHosts.add(normalizeMigrationHostname(urlCheck.target.host));
    expectedPorts.add(urlCheck.target.port);
    expectedDbs.add(urlCheck.target.databaseName);
    if (urlCheck.routingTarget !== null) {
      routingTargets.add(urlCheck.routingTarget);
    }
  }

  if (poolOptions?.connectionString !== undefined) {
    const poolUrlCheck = validateMigrationConnectionUrlInternal(
      poolOptions.connectionString,
    );
    validatedHosts.add(normalizeMigrationHostname(poolUrlCheck.target.host));
    expectedPorts.add(poolUrlCheck.target.port);
    expectedDbs.add(poolUrlCheck.target.databaseName);
    if (poolUrlCheck.routingTarget !== null) {
      routingTargets.add(poolUrlCheck.routingTarget);
    }
  }

  if (options.connectionHost !== undefined) {
    assertSafeMigrationConnectionHost(options.connectionHost);
    validatedHosts.add(normalizeMigrationHostname(options.connectionHost));
  }

  if (poolOptions?.host !== undefined) {
    assertSafeMigrationConnectionHost(poolOptions.host);
    validatedHosts.add(normalizeMigrationHostname(poolOptions.host));
  }

  if (poolOptions?.port !== undefined) {
    if (
      !Number.isInteger(poolOptions.port) ||
      poolOptions.port < 1 ||
      poolOptions.port > 65535
    ) {
      throw new DatabaseSafetyError(
        'Migration aborted: invalid TCP port configured on migration pool.',
      );
    }
    expectedPorts.add(poolOptions.port);
  }

  if (poolOptions?.database !== undefined) {
    const trimmedPoolDb = poolOptions.database.trim();
    if (trimmedPoolDb.length === 0) {
      throw new DatabaseSafetyError(
        'Migration aborted: database name configured on migration pool is empty.',
      );
    }
    expectedDbs.add(trimmedPoolDb);
  }

  if (options.expectedDatabaseName !== undefined) {
    const trimmedExpectedDb = options.expectedDatabaseName.trim();
    if (trimmedExpectedDb.length === 0) {
      throw new DatabaseSafetyError('Migration aborted: expectedDatabaseName is empty.');
    }
    expectedDbs.add(trimmedExpectedDb);
  }

  if (validatedHosts.size > 1) {
    throw new DatabaseSafetyError(
      'Migration aborted: connectionHost does not match the effective hostname derived from connectionUrl.',
    );
  }

  if (expectedPorts.size > 1) {
    throw new DatabaseSafetyError(
      'Migration aborted: conflicting TCP ports across migration connection configuration.',
    );
  }

  if (expectedDbs.size > 1) {
    throw new DatabaseSafetyError(
      'Migration aborted: conflicting target database names across migration connection configuration.',
    );
  }

  if (routingTargets.size > 1) {
    throw new DatabaseSafetyError(
      'Migration aborted: conflicting endpoint/project routing options detected across migration connection configuration.',
    );
  }

  const hasExplicitDbIdentity =
    (typeof options.expectedDatabaseName === 'string' &&
      options.expectedDatabaseName.trim().length > 0) ||
    options.connectionUrl !== undefined ||
    poolOptions?.connectionString !== undefined ||
    (typeof poolOptions?.database === 'string' && poolOptions.database.trim().length > 0);

  if (effectiveNodeEnv === 'production' && !hasExplicitDbIdentity) {
    throw new DatabaseSafetyError(
      'Migration aborted: production migrations require an explicit intended database name (via connectionString, pool.options.database, or expectedDatabaseName).',
    );
  }

  for (const configuredDb of expectedDbs) {
    assertSafeMigrationDatabaseName(configuredDb, effectiveNodeEnv, 'configured target');
  }

  const poolHasExplicitHost =
    poolOptions?.connectionString !== undefined || poolOptions?.host !== undefined;

  if (!poolHasExplicitHost) {
    throw new DatabaseSafetyError(
      'Migration aborted: migration pool must be explicitly configured with a validated direct connectionString or host (ambient PGHOST fallback and unconfigured pool wrappers are forbidden for migrations).',
    );
  }

  if (pool instanceof pg.Pool) {
    const effective = resolveEffectivePgConfigParameters(poolOptions);

    if (!effective.host) {
      throw new DatabaseSafetyError(
        'Migration aborted: effective PostgreSQL hostname could not be resolved.',
      );
    }
    assertSafeMigrationConnectionHost(effective.host);
    const normalizedEffectiveHost = normalizeMigrationHostname(effective.host);
    validatedHosts.add(normalizedEffectiveHost);
    if (validatedHosts.size > 1) {
      throw new DatabaseSafetyError(
        'Migration aborted: effective pg.Pool hostname disagrees with approved migration target.',
      );
    }

    if (
      !Number.isInteger(effective.port) ||
      effective.port < 1 ||
      effective.port > 65535
    ) {
      throw new DatabaseSafetyError(
        'Migration aborted: effective PostgreSQL port is invalid or unresolved.',
      );
    }
    const approvedPort =
      expectedPorts.size === 1 ? (expectedPorts.values().next().value as number) : 5432;
    if (effective.port !== approvedPort) {
      throw new DatabaseSafetyError(
        `Migration aborted: effective PostgreSQL port (${effective.port}) does not match approved migration target port (${approvedPort}). Specify an explicit port in DATABASE_URL or pool configuration.`,
      );
    }

    const effectiveDb = assertSafeMigrationDatabaseName(
      effective.database ?? '',
      effectiveNodeEnv,
      'effective connection',
    );
    if (expectedDbs.size === 1 && !expectedDbs.has(effectiveDb)) {
      const approvedDb = expectedDbs.values().next().value as string;
      throw new DatabaseSafetyError(
        `Migration aborted: effective database "${effectiveDb}" does not match expected target "${approvedDb}".`,
      );
    }

    if (effective.options !== undefined && effective.options.trim().length > 0) {
      const effectiveRoutingTarget = assertSafeMigrationOptionsValue(
        effective.options,
        'effective pg connection options',
      );
      if (effectiveRoutingTarget !== null) {
        routingTargets.add(effectiveRoutingTarget);
        if (routingTargets.size > 1) {
          throw new DatabaseSafetyError(
            'Migration aborted: conflicting endpoint/project routing options detected across migration connection configuration.',
          );
        }
      }
    }

    return {
      host: normalizedEffectiveHost,
      port: effective.port,
      database: effectiveDb,
      routingTarget:
        routingTargets.size === 1
          ? (routingTargets.values().next().value as string)
          : null,
      effectivePgParams: effective,
    };
  }

  return {
    host: validatedHosts.values().next().value as string,
    port:
      expectedPorts.size === 1 ? (expectedPorts.values().next().value as number) : null,
    database:
      expectedDbs.size === 1 ? (expectedDbs.values().next().value as string) : null,
    routingTarget:
      routingTargets.size === 1 ? (routingTargets.values().next().value as string) : null,
    effectivePgParams: null,
  };
}

function assertSnapshotConsistency(
  beforeRead: ValidatedMigrationTargetSnapshot,
  afterRead: ValidatedMigrationTargetSnapshot,
): void {
  if (
    beforeRead.host !== afterRead.host ||
    beforeRead.port !== afterRead.port ||
    beforeRead.database !== afterRead.database ||
    beforeRead.routingTarget !== afterRead.routingTarget ||
    beforeRead.effectivePgParams?.options !== afterRead.effectivePgParams?.options
  ) {
    throw new DatabaseSafetyError(
      'Migration aborted: migration pool or environment configuration changed between validation and connection.',
    );
  }
}

function assertAcquiredPgClientMatchesSnapshot(
  client: MigrationClient,
  snapshot: ValidatedMigrationTargetSnapshot,
  effectiveNodeEnv: NodeEnvironment,
): void {
  if (!(client instanceof pg.Client)) {
    return;
  }

  const rawParams = (
    client as unknown as {
      connectionParameters?: {
        host?: unknown;
        port?: unknown;
        database?: unknown;
        options?: unknown;
      };
    }
  ).connectionParameters;

  if (!rawParams || typeof rawParams !== 'object') {
    throw new DatabaseSafetyError(
      'Migration aborted: acquired PostgreSQL client is missing connectionParameters metadata.',
    );
  }

  const actualHost = typeof rawParams.host === 'string' ? rawParams.host : '';
  assertSafeMigrationConnectionHost(actualHost);
  if (normalizeMigrationHostname(actualHost) !== snapshot.host) {
    throw new DatabaseSafetyError(
      'Migration aborted: acquired PostgreSQL client host does not match validated migration target.',
    );
  }

  const actualPort = typeof rawParams.port === 'number' ? rawParams.port : Number.NaN;
  if (!Number.isInteger(actualPort) || actualPort < 1 || actualPort > 65535) {
    throw new DatabaseSafetyError(
      'Migration aborted: acquired PostgreSQL client port is invalid or unresolved.',
    );
  }
  if (snapshot.port !== null && actualPort !== snapshot.port) {
    throw new DatabaseSafetyError(
      `Migration aborted: acquired PostgreSQL client port (${actualPort}) does not match validated target port (${snapshot.port}).`,
    );
  }

  const actualDb = typeof rawParams.database === 'string' ? rawParams.database : '';
  const validatedActualDb = assertSafeMigrationDatabaseName(
    actualDb,
    effectiveNodeEnv,
    'acquired PostgreSQL client',
  );
  if (snapshot.database !== null && validatedActualDb !== snapshot.database) {
    throw new DatabaseSafetyError(
      `Migration aborted: acquired PostgreSQL client database "${validatedActualDb}" does not match validated target "${snapshot.database}".`,
    );
  }

  const actualOptions =
    typeof rawParams.options === 'string' ? rawParams.options : undefined;
  if (actualOptions !== undefined && actualOptions.trim().length > 0) {
    const actualRouting = assertSafeMigrationOptionsValue(
      actualOptions,
      'acquired PostgreSQL client options',
    );
    if (
      actualRouting !== null &&
      snapshot.routingTarget !== null &&
      actualRouting !== snapshot.routingTarget
    ) {
      throw new DatabaseSafetyError(
        'Migration aborted: acquired PostgreSQL client routing option conflicts with validated target.',
      );
    }
  }

  if (
    snapshot.effectivePgParams !== null &&
    actualOptions !== snapshot.effectivePgParams.options
  ) {
    throw new DatabaseSafetyError(
      'Migration aborted: acquired PostgreSQL client startup options differ from validated target.',
    );
  }
}

/**
 * Executes pending SQL migrations following the 8-step bootstrap lifecycle on ONE
 * dedicated PostgreSQL client connection (`pool.connect()`):
 * 1. Verify acquired driver client parameters + live `SELECT current_database()` (forbid Level 1/2/system/unexpected DBs).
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
  const effectiveNodeEnv = options.nodeEnv ?? resolveInjectedNodeEnv(options.envSource);
  const preReadSnapshot = validateMigrationPoolBeforeConnect(
    pool,
    options,
    effectiveNodeEnv,
  );

  const diskFiles = await readOrderedSqlFiles(migrationsDir);
  const diskByName = new Map(diskFiles.map((file) => [file.filename, file]));

  // Re-verify immediately before pool.connect() so async file I/O cannot introduce TOCTOU drift
  const postReadSnapshot = validateMigrationPoolBeforeConnect(
    pool,
    options,
    effectiveNodeEnv,
  );
  assertSnapshotConsistency(preReadSnapshot, postReadSnapshot);

  const client = await pool.connect();
  let lockAcquired = false;

  try {
    // Defense-in-depth: confirm real pg.Client connectionParameters before sending ANY SQL
    assertAcquiredPgClientMatchesSnapshot(client, postReadSnapshot, effectiveNodeEnv);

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

    assertSafeMigrationDatabaseName(currentDb, effectiveNodeEnv, 'live connection');

    if (
      options.expectedDatabaseName !== undefined &&
      currentDb !== options.expectedDatabaseName.trim()
    ) {
      throw new DatabaseSafetyError(
        `Migration aborted: connected database "${currentDb}" does not match expected target "${options.expectedDatabaseName}".`,
      );
    }

    // Step 2: Session-level advisory lock on the SAME connection
    await client.query('SELECT pg_advisory_lock($1);', [MIGRATION_ADVISORY_LOCK_ID]);
    lockAcquired = true;

    // Secondary defense-in-depth check: confirm lock visibility on this backend.
    // Because idle transaction poolers can reuse one backend briefly across consecutive
    // statements, explicit `-pooler` endpoint rejection remains the primary guard.
    const lockPersistenceCheck = await client.query<{ lock_held?: boolean | null }>(
      `SELECT EXISTS (
         SELECT 1
         FROM pg_locks
         WHERE locktype = 'advisory'
           AND pid = pg_backend_pid()
           AND granted = TRUE
           AND objid = $1
       ) AS lock_held;`,
      [MIGRATION_ADVISORY_LOCK_ID],
    );
    if (lockPersistenceCheck.rows[0]?.lock_held !== true) {
      throw new DatabaseSafetyError(
        'Migration aborted: session-level PostgreSQL advisory lock did not persist on this connection. Do not run migrations through a transaction-mode connection pooler (e.g., Neon -pooler); use a direct PostgreSQL connection endpoint.',
      );
    }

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

  const targetUrl = isTestTarget ? env.testDatabaseUrl : env.databaseUrl;
  if (!targetUrl) {
    throw new DatabaseSafetyError(
      'Migration aborted: target database configuration is missing.',
    );
  }
  const urlCheck = validateMigrationConnectionUrlInternal(
    targetUrl,
    isTestTarget ? 'TEST_DATABASE_URL' : 'DATABASE_URL',
  );
  const envRoutingTarget = assertSafeMigrationProcessOptions(envSource);
  if (
    urlCheck.routingTarget !== null &&
    envRoutingTarget !== null &&
    urlCheck.routingTarget !== envRoutingTarget
  ) {
    throw new DatabaseSafetyError(
      'Migration aborted: conflicting endpoint/project routing target between database URL options and PGOPTIONS.',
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
      connectionUrl: targetUrl,
      connectionHost: targetMeta.host,
      envSource: process.env,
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
