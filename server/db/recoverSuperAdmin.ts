import { hostname, userInfo } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

import {
  type GlobalRole,
  type UserPublic,
  validateRegisterInput,
  validateStrongPassword,
} from '@ransora/shared';
import type pg from 'pg';

import { createDatabasePool } from '../src/config/db.ts';
import {
  DatabaseSafetyError,
  EnvConfigurationError,
  loadServerEnv,
  type ServerEnvConfig,
} from '../src/config/env.ts';
import { createPrismaClientFromPool } from '../src/config/prisma.ts';
import { AppError } from '../src/errors/AppError.ts';
import { type AuditLogger, createAuditLogger } from '../src/logging/auditLogger.ts';
import { createAppLogger } from '../src/logging/logger.ts';
import { runInTransaction } from '../src/repositories/repositoryUtils.ts';
import { hashPassword } from '../src/security/passwordHash.ts';
import {
  assertNoSecretCliArguments,
  resolveInjectedNodeEnv,
  verifyOperatorDatabaseTarget,
} from './operatorDbSafety.ts';

export type RecoveryOperationMode = 'inspect' | 'rotate' | 'replace';

export const CONFIRM_ROTATE_PHRASE = 'ROTATE_SUPER_ADMIN' as const;
export const CONFIRM_REPLACE_PHRASE = 'REPLACE_SUPER_ADMIN' as const;

export interface SuperAdminInspectionSummary {
  readonly exists: boolean;
  readonly superAdmin: UserPublic | null;
  readonly activeRefreshTokenCount: number;
}

export interface RecoverSuperAdminOptions {
  readonly pool: pg.Pool;
  readonly mode: RecoveryOperationMode;
  readonly confirmPhrase?: string;
  readonly confirmProduction?: boolean;
  readonly outgoingEmail?: string;
  readonly demoteOutgoingTo?: 'member' | 'admin';
  readonly keepOutgoingActive?: boolean;
  readonly reactivate?: boolean;
  readonly envSource?: NodeJS.ProcessEnv;
  readonly allowTestDatabase?: boolean;
  readonly auditLogger?: AuditLogger;
}

export interface RecoverSuperAdminResult {
  readonly mode: RecoveryOperationMode;
  readonly databaseName: string;
  readonly dryRun: boolean;
  readonly superAdmin: UserPublic | null;
  readonly previousSuperAdminId?: number;
  readonly revokedSessionCount: number;
  readonly reactivated?: boolean;
  readonly auditLimitationNote: string;
}

interface RawLockedSuperAdminRow {
  id: number;
  name: string;
  email: string;
  role: string;
  is_active: boolean;
  created_at: Date;
  updated_at: Date;
}

function mapRawSuperAdmin(row: RawLockedSuperAdminRow): UserPublic {
  return {
    id: row.id,
    name: row.name,
    email: row.email,
    role: row.role as GlobalRole,
    isActive: row.is_active,
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString(),
  };
}

function getAuditLimitationNote(): string {
  return 'Operational Pino stdout audit records are not independently tamper-proof; preserve operator execution transcripts and ship logs to external WORM storage in deployment.';
}

function getOperatorHostPrincipal(): string {
  try {
    return `${userInfo().username}@${hostname()}`;
  } catch {
    return hostname() || 'local-operator';
  }
}

function assertMutatingConfirmation(
  mode: 'rotate' | 'replace',
  options: RecoverSuperAdminOptions,
  envSource: NodeJS.ProcessEnv,
): string {
  const expectedPhrase =
    mode === 'rotate' ? CONFIRM_ROTATE_PHRASE : CONFIRM_REPLACE_PHRASE;

  if (options.confirmPhrase !== expectedPhrase) {
    throw new EnvConfigurationError(
      `Explicit operator confirmation required. Pass --confirm=${expectedPhrase} (or run --mode=inspect for read-only dry-run).`,
    );
  }

  const nodeEnv = resolveInjectedNodeEnv(envSource);
  const rawReason = envSource.OPERATOR_REASON?.trim() ?? '';

  if (nodeEnv === 'production') {
    if (options.confirmProduction !== true) {
      throw new EnvConfigurationError(
        'Production Super Administrator recovery requires --confirm-production in addition to --confirm.',
      );
    }
    if (rawReason.length < 8) {
      throw new EnvConfigurationError(
        'Production Super Administrator recovery requires OPERATOR_REASON (at least 8 characters describing the incident/ticket).',
      );
    }
  }

  return rawReason.length > 0 ? rawReason : 'operator-cli-recovery';
}

function parseRotationPasswordEnv(envSource: NodeJS.ProcessEnv): string {
  const rawPassword = envSource.SUPER_ADMIN_RECOVERY_PASSWORD;
  if (typeof rawPassword !== 'string' || rawPassword.trim().length === 0) {
    throw new EnvConfigurationError(
      'Missing required environment variable: SUPER_ADMIN_RECOVERY_PASSWORD.',
    );
  }

  const validation = validateStrongPassword(rawPassword, 'SUPER_ADMIN_RECOVERY_PASSWORD');
  if (!validation.valid) {
    throw new EnvConfigurationError(
      `Invalid SUPER_ADMIN_RECOVERY_PASSWORD: ${validation.errors.join(' ')}`,
    );
  }

  return validation.value;
}

function parseReplacementEnv(envSource: NodeJS.ProcessEnv): {
  name: string;
  email: string;
  password: string;
} {
  const missing: string[] = [];
  if (
    typeof envSource.SUPER_ADMIN_NAME !== 'string' ||
    envSource.SUPER_ADMIN_NAME.trim() === ''
  ) {
    missing.push('SUPER_ADMIN_NAME');
  }
  if (
    typeof envSource.SUPER_ADMIN_EMAIL !== 'string' ||
    envSource.SUPER_ADMIN_EMAIL.trim() === ''
  ) {
    missing.push('SUPER_ADMIN_EMAIL');
  }
  if (
    typeof envSource.SUPER_ADMIN_PASSWORD !== 'string' ||
    envSource.SUPER_ADMIN_PASSWORD.trim() === ''
  ) {
    missing.push('SUPER_ADMIN_PASSWORD');
  }

  if (missing.length > 0) {
    throw new EnvConfigurationError(
      `Replacement mode requires environment variable(s): ${missing.join(', ')}.`,
    );
  }

  const validation = validateRegisterInput({
    name: envSource.SUPER_ADMIN_NAME,
    email: envSource.SUPER_ADMIN_EMAIL,
    password: envSource.SUPER_ADMIN_PASSWORD,
  });

  if (!validation.valid) {
    throw new EnvConfigurationError(
      `Invalid replacement Super Administrator configuration: ${validation.errors.join(' ')}`,
    );
  }

  return validation.value;
}

/**
 * Restricted operator-only Super Administrator inspection and recovery service:
 * - `inspect` (dry-run): verifies database target and reports non-sensitive status.
 * - `rotate`: locks the existing `super_admin` row, rotates `crypto.scrypt` password,
 *   optionally reactivates if disabled, and atomically revokes all refresh tokens.
 * - `replace`: explicitly demotes/disables an unusable outgoing `super_admin` and
 *   provisions the replacement `super_admin` inside one atomic transaction obeying
 *   `uq_users_single_super_admin`.
 */
export async function recoverSuperAdmin(
  options: RecoverSuperAdminOptions,
): Promise<RecoverSuperAdminResult> {
  const envSource = options.envSource ?? process.env;
  const allowTestDatabase = options.allowTestDatabase ?? false;
  const effectiveAuditLogger =
    options.auditLogger ??
    createAuditLogger(createAppLogger({ service: 'ransora-operator-cli' }));

  const client = await options.pool.connect();
  let verifiedDbName: string;
  try {
    verifiedDbName = await verifyOperatorDatabaseTarget(client, {
      envSource,
      allowTestDatabase,
      operationName: 'Super Admin recovery',
    });
  } finally {
    client.release();
  }

  const prisma = createPrismaClientFromPool(options.pool);
  try {
    if (options.mode === 'inspect') {
      const summary = await runInTransaction(
        () => prisma,
        async (tx): Promise<SuperAdminInspectionSummary> => {
          const rows = await tx.$queryRaw<RawLockedSuperAdminRow[]>`
            SELECT id, name, email, role, is_active, created_at, updated_at
            FROM users
            WHERE role = 'super_admin'
            LIMIT 1;
          `;
          const found = rows[0];
          if (!found) {
            return { exists: false, superAdmin: null, activeRefreshTokenCount: 0 };
          }
          const activeCount = await tx.refreshToken.count({
            where: {
              userId: found.id,
              revokedAt: null,
              expiresAt: { gt: new Date() },
            },
          });
          return {
            exists: true,
            superAdmin: mapRawSuperAdmin(found),
            activeRefreshTokenCount: activeCount,
          };
        },
      );

      effectiveAuditLogger.logAdminEvent({
        event: 'operator.super_admin.inspected',
        actorAdminId: summary.superAdmin?.id ?? null,
        actorEmail: summary.superAdmin?.email ?? null,
        targetType: 'user',
        targetId: summary.superAdmin?.id ?? null,
        newValues: {
          databaseName: verifiedDbName,
          exists: summary.exists,
          activeRefreshTokenCount: summary.activeRefreshTokenCount,
          principal: getOperatorHostPrincipal(),
        },
        outcome: 'allowed',
        requestId: 'operator-cli',
        ipAddress: 'local-operator',
        userAgent: 'ransora-recover-cli',
      });

      return {
        mode: 'inspect',
        databaseName: verifiedDbName,
        dryRun: true,
        superAdmin: summary.superAdmin,
        revokedSessionCount: 0,
        auditLimitationNote: getAuditLimitationNote(),
      };
    }

    if (options.mode === 'rotate') {
      const reason = assertMutatingConfirmation('rotate', options, envSource);
      const nextPassword = parseRotationPasswordEnv(envSource);
      const nextPasswordHash = await hashPassword(nextPassword);
      const shouldReactivate = options.reactivate === true;

      const rotationOutcome = await runInTransaction(
        () => prisma,
        async (tx) => {
          const rows = await tx.$queryRaw<RawLockedSuperAdminRow[]>`
            SELECT id, name, email, role, is_active, created_at, updated_at
            FROM users
            WHERE role = 'super_admin'
            LIMIT 1
            FOR UPDATE;
          `;
          const target = rows[0];
          if (!target) {
            throw new AppError(
              404,
              'USER_NOT_FOUND',
              'No Super Administrator account exists to rotate. Use npm run auth:bootstrap-super-admin first.',
            );
          }

          const wasActive = target.is_active;
          const nextActive = shouldReactivate ? true : wasActive;

          const updatedRows = await tx.$queryRaw<RawLockedSuperAdminRow[]>`
            UPDATE users
            SET password_hash = ${nextPasswordHash},
                is_active = ${nextActive},
                updated_at = NOW()
            WHERE id = ${target.id}
            RETURNING id, name, email, role, is_active, created_at, updated_at;
          `;
          const updatedRow = updatedRows[0];
          if (!updatedRow) {
            throw new AppError(
              404,
              'USER_NOT_FOUND',
              'Super Administrator update failed.',
            );
          }

          const revoked = await tx.refreshToken.updateMany({
            where: { userId: target.id, revokedAt: null },
            data: { revokedAt: new Date() },
          });

          return {
            wasActive,
            user: mapRawSuperAdmin(updatedRow),
            revokedSessionCount: revoked.count,
          };
        },
      );

      effectiveAuditLogger.logAdminEvent({
        event: 'operator.super_admin.credential_rotated',
        actorAdminId: rotationOutcome.user.id,
        actorEmail: rotationOutcome.user.email,
        targetType: 'user',
        targetId: rotationOutcome.user.id,
        previousValues: {
          isActive: rotationOutcome.wasActive,
        },
        newValues: {
          databaseName: verifiedDbName,
          passwordRotated: true,
          isActive: rotationOutcome.user.isActive,
          revokedSessionCount: rotationOutcome.revokedSessionCount,
          reason,
          principal: getOperatorHostPrincipal(),
        },
        outcome: 'allowed',
        requestId: 'operator-cli',
        ipAddress: 'local-operator',
        userAgent: 'ransora-recover-cli',
      });

      return {
        mode: 'rotate',
        databaseName: verifiedDbName,
        dryRun: false,
        superAdmin: rotationOutcome.user,
        revokedSessionCount: rotationOutcome.revokedSessionCount,
        reactivated: !rotationOutcome.wasActive && rotationOutcome.user.isActive,
        auditLimitationNote: getAuditLimitationNote(),
      };
    }

    // Controlled atomic replacement when outgoing Super Admin account is unusable
    const reason = assertMutatingConfirmation('replace', options, envSource);
    const normalizedOutgoingEmail = options.outgoingEmail?.trim().toLowerCase() ?? '';
    if (!normalizedOutgoingEmail) {
      throw new EnvConfigurationError(
        'Replacement mode requires --outgoing-email=<email> matching the outgoing Super Administrator.',
      );
    }

    const demoteTo = options.demoteOutgoingTo ?? 'member';
    if (demoteTo !== 'member' && demoteTo !== 'admin') {
      throw new EnvConfigurationError(
        'Outgoing Super Administrator may only be demoted to "member" or "admin".',
      );
    }

    const keepOutgoingActive = options.keepOutgoingActive === true;
    const replacementInput = parseReplacementEnv(envSource);
    const replacementHash = await hashPassword(replacementInput.password);

    const replaceOutcome = await runInTransaction(
      () => prisma,
      async (tx) => {
        const rows = await tx.$queryRaw<RawLockedSuperAdminRow[]>`
          SELECT id, name, email, role, is_active, created_at, updated_at
          FROM users
          WHERE role = 'super_admin'
          LIMIT 1
          FOR UPDATE;
        `;
        const outgoing = rows[0];
        if (!outgoing) {
          throw new AppError(
            404,
            'USER_NOT_FOUND',
            'No existing Super Administrator exists to replace. Use npm run auth:bootstrap-super-admin instead.',
          );
        }

        if (outgoing.email.toLowerCase() !== normalizedOutgoingEmail) {
          throw new AppError(
            400,
            'VALIDATION_ERROR',
            'Outgoing Super Administrator email confirmation does not match the active database record.',
          );
        }

        if (replacementInput.email === outgoing.email.toLowerCase()) {
          throw new AppError(
            400,
            'VALIDATION_ERROR',
            'Replacement email matches the outgoing Super Administrator; use --mode=rotate to rotate credentials.',
          );
        }

        const revoked = await tx.refreshToken.updateMany({
          where: { userId: outgoing.id, revokedAt: null },
          data: { revokedAt: new Date() },
        });

        await tx.$executeRaw`
          UPDATE users
          SET role = ${demoteTo},
              is_active = ${keepOutgoingActive},
              updated_at = NOW()
          WHERE id = ${outgoing.id};
        `;

        const insertedRows = await tx.$queryRaw<RawLockedSuperAdminRow[]>`
          INSERT INTO users (name, email, password_hash, role, is_active)
          VALUES (${replacementInput.name}, ${replacementInput.email}, ${replacementHash}, 'super_admin', TRUE)
          RETURNING id, name, email, role, is_active, created_at, updated_at;
        `;

        const createdReplacement = insertedRows[0];
        if (!createdReplacement) {
          throw new Error('Failed to insert replacement Super Administrator account.');
        }

        return {
          outgoing,
          replacement: mapRawSuperAdmin(createdReplacement),
          revokedSessionCount: revoked.count,
        };
      },
    );

    effectiveAuditLogger.logAdminEvent({
      event: 'operator.super_admin.replaced',
      actorAdminId: replaceOutcome.outgoing.id,
      actorEmail: replaceOutcome.outgoing.email,
      targetType: 'user',
      targetId: replaceOutcome.replacement.id,
      previousValues: {
        outgoingUserId: replaceOutcome.outgoing.id,
        outgoingEmail: replaceOutcome.outgoing.email,
        outgoingRole: 'super_admin',
      },
      newValues: {
        databaseName: verifiedDbName,
        replacementUserId: replaceOutcome.replacement.id,
        replacementEmail: replaceOutcome.replacement.email,
        outgoingDemotedRole: demoteTo,
        outgoingKeptActive: keepOutgoingActive,
        revokedSessionCount: replaceOutcome.revokedSessionCount,
        reason,
        principal: getOperatorHostPrincipal(),
      },
      outcome: 'allowed',
      requestId: 'operator-cli',
      ipAddress: 'local-operator',
      userAgent: 'ransora-recover-cli',
    });

    return {
      mode: 'replace',
      databaseName: verifiedDbName,
      dryRun: false,
      superAdmin: replaceOutcome.replacement,
      previousSuperAdminId: replaceOutcome.outgoing.id,
      revokedSessionCount: replaceOutcome.revokedSessionCount,
      auditLimitationNote: getAuditLimitationNote(),
    };
  } finally {
    await prisma.$disconnect();
  }
}

export function parseRecoverCliArgs(argv: readonly string[]): {
  readonly mode: RecoveryOperationMode;
  readonly confirmPhrase?: string;
  readonly confirmProduction: boolean;
  readonly outgoingEmail?: string;
  readonly demoteOutgoingTo: 'member' | 'admin';
  readonly keepOutgoingActive: boolean;
  readonly reactivate: boolean;
} {
  assertNoSecretCliArguments(argv);

  let mode: RecoveryOperationMode = 'inspect';
  let confirmPhrase: string | undefined;
  let confirmProduction = false;
  let outgoingEmail: string | undefined;
  let demoteOutgoingTo: 'member' | 'admin' = 'member';
  let keepOutgoingActive = false;
  let reactivate = false;

  for (const rawArg of argv) {
    if (rawArg.startsWith('--target=test')) {
      throw new DatabaseSafetyError(
        'Super Admin recovery CLI refuses --target=test. Automated tests manage ransora_devtrace_l3_test explicitly.',
      );
    }

    if (rawArg === '--dry-run' || rawArg === '--inspect') {
      mode = 'inspect';
      continue;
    }

    if (rawArg.startsWith('--mode=')) {
      const value = rawArg.slice('--mode='.length).trim().toLowerCase();
      if (value === 'inspect' || value === 'rotate' || value === 'replace') {
        mode = value;
        continue;
      }
      throw new EnvConfigurationError(
        `Invalid --mode value "${value}" (expected inspect, rotate, or replace).`,
      );
    }

    if (rawArg.startsWith('--confirm=')) {
      confirmPhrase = rawArg.slice('--confirm='.length).trim();
      continue;
    }

    if (rawArg === '--confirm-production') {
      confirmProduction = true;
      continue;
    }

    if (rawArg.startsWith('--outgoing-email=')) {
      outgoingEmail = rawArg.slice('--outgoing-email='.length).trim();
      continue;
    }

    if (rawArg.startsWith('--demote-to=')) {
      const demote = rawArg.slice('--demote-to='.length).trim().toLowerCase();
      if (demote !== 'member' && demote !== 'admin') {
        throw new EnvConfigurationError('--demote-to must be "member" or "admin".');
      }
      demoteOutgoingTo = demote;
      continue;
    }

    if (rawArg === '--keep-outgoing-active') {
      keepOutgoingActive = true;
      continue;
    }

    if (rawArg === '--reactivate') {
      reactivate = true;
      continue;
    }

    throw new EnvConfigurationError(`Unrecognized recovery CLI flag "${rawArg}".`);
  }

  return {
    mode,
    ...(confirmPhrase !== undefined ? { confirmPhrase } : {}),
    confirmProduction,
    ...(outgoingEmail !== undefined ? { outgoingEmail } : {}),
    demoteOutgoingTo,
    keepOutgoingActive,
    reactivate,
  };
}

/**
 * Loads validated environment settings for the Super Administrator recovery CLI
 * without requiring web-only JWT secrets or `CORS_ORIGIN`, while rejecting
 * test mode and enforcing database isolation safeguards.
 */
export function loadRecoverSuperAdminCliEnv(
  envSource: NodeJS.ProcessEnv = process.env,
): ServerEnvConfig {
  const env = loadServerEnv(envSource, {
    requireAuthSecrets: false,
    requireCorsOrigins: false,
  });
  if (env.nodeEnv === 'test') {
    throw new DatabaseSafetyError(
      'Super Admin recovery CLI is forbidden when NODE_ENV=test.',
    );
  }
  return env;
}

async function runCli(): Promise<void> {
  const parsedArgs = parseRecoverCliArgs(process.argv.slice(2));
  const env = loadRecoverSuperAdminCliEnv(process.env);

  const pool = createDatabasePool(env.databaseUrl, { max: 2 });
  try {
    const result = await recoverSuperAdmin({
      pool,
      ...parsedArgs,
      envSource: process.env,
      allowTestDatabase: false,
    });

    if (result.dryRun) {
      console.log(
        `[auth:recover-super-admin] Inspect (dry-run) on "${result.databaseName}": exists=${result.superAdmin !== null}, id=${result.superAdmin?.id ?? 'none'}, email=${result.superAdmin?.email ?? 'none'}, isActive=${result.superAdmin?.isActive ?? false}.`,
      );
      return;
    }

    console.log(
      `[auth:recover-super-admin] Mode="${result.mode}" succeeded on "${result.databaseName}": superAdminId=${result.superAdmin?.id ?? 'none'}, revokedSessions=${result.revokedSessionCount}. ${result.auditLimitationNote}`,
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
    const message = error instanceof Error ? error.message : 'Unknown recovery error.';
    console.error(`[auth:recover-super-admin] Failed: ${message}`);
    process.exitCode = 1;
  });
}
