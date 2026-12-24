import path from 'node:path';
import { pathToFileURL } from 'node:url';

import {
  type SanitizedRegisterPayload,
  type UserPublic,
  validateRegisterInput,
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
import {
  AppError,
  isUniqueConstraintError,
  mapErrorToApiResponse,
} from '../src/errors/AppError.ts';
import { createUserRepository } from '../src/repositories/userRepository.ts';
import { hashPassword } from '../src/security/passwordHash.ts';
import {
  assertNoSecretCliArguments,
  verifyOperatorDatabaseTarget,
} from './operatorDbSafety.ts';

export interface BootstrapSuperAdminOptions {
  readonly pool: pg.Pool;
  readonly envSource?: NodeJS.ProcessEnv;
  readonly allowTestDatabase?: boolean;
}

export interface BootstrapSuperAdminResult {
  readonly databaseName: string;
  readonly user: UserPublic;
}

/**
 * Validates operator-supplied Super Administrator bootstrap credentials from environment
 * variables without logging, falling back to hardcoded passwords, or permitting role overrides.
 */
export function parseBootstrapSuperAdminEnv(
  envSource: NodeJS.ProcessEnv = process.env,
): SanitizedRegisterPayload {
  const missing: string[] = [];
  const rawName = envSource.SUPER_ADMIN_NAME;
  const rawEmail = envSource.SUPER_ADMIN_EMAIL;
  const rawPassword = envSource.SUPER_ADMIN_PASSWORD;

  if (typeof rawName !== 'string' || rawName.trim().length === 0) {
    missing.push('SUPER_ADMIN_NAME');
  }
  if (typeof rawEmail !== 'string' || rawEmail.trim().length === 0) {
    missing.push('SUPER_ADMIN_EMAIL');
  }
  if (typeof rawPassword !== 'string' || rawPassword.trim().length === 0) {
    missing.push('SUPER_ADMIN_PASSWORD');
  }

  if (missing.length > 0) {
    throw new EnvConfigurationError(
      `Missing required Super Administrator bootstrap environment variable(s): ${missing.join(', ')}.`,
    );
  }

  const validation = validateRegisterInput({
    name: rawName,
    email: rawEmail,
    password: rawPassword,
  });

  if (!validation.valid) {
    throw new EnvConfigurationError(
      `Invalid Super Administrator bootstrap configuration: ${validation.errors.join(' ')}`,
    );
  }

  return validation.value;
}

/**
 * Controlled idempotent-safe bootstrap for the single initial `super_admin` account.
 * Verifies database identity via `SELECT current_database()`, validates credentials via
 * shared rules, hashes with `crypto.scrypt`, and fails safely if any `super_admin` exists.
 */
export async function bootstrapSuperAdmin(
  options: BootstrapSuperAdminOptions,
): Promise<BootstrapSuperAdminResult> {
  const envSource = options.envSource ?? process.env;
  const allowTestDatabase = options.allowTestDatabase ?? false;

  const client = await options.pool.connect();
  let verifiedDbName: string;
  try {
    verifiedDbName = await verifyOperatorDatabaseTarget(client, {
      envSource,
      allowTestDatabase,
      operationName: 'Super Admin bootstrap',
    });
  } finally {
    client.release();
  }

  const credentials = parseBootstrapSuperAdminEnv(envSource);
  const passwordHash = await hashPassword(credentials.password);

  const prisma = createPrismaClientFromPool(options.pool);
  try {
    const userRepository = createUserRepository(() => prisma);
    const createdUser = await userRepository.createBootstrapSuperAdmin({
      name: credentials.name,
      email: credentials.email,
      passwordHash,
    });

    return {
      databaseName: verifiedDbName,
      user: createdUser,
    };
  } catch (error: unknown) {
    if (error instanceof AppError) {
      throw error;
    }
    if (isUniqueConstraintError(error)) {
      const mapped = mapErrorToApiResponse(error);
      if (mapped.body.error.code === 'SUPER_ADMIN_ALREADY_EXISTS') {
        throw new AppError(
          409,
          'SUPER_ADMIN_ALREADY_EXISTS',
          'A Super Administrator account already exists.',
        );
      }
      if (mapped.body.error.code === 'EMAIL_CONFLICT') {
        throw new AppError(
          409,
          'EMAIL_CONFLICT',
          'An account with this email address already exists.',
        );
      }
      throw new AppError(
        mapped.statusCode,
        'VALIDATION_ERROR',
        mapped.body.error.message,
      );
    }
    throw error;
  } finally {
    await prisma.$disconnect();
  }
}

/**
 * Loads validated environment settings for the Super Administrator bootstrap CLI
 * without requiring web-only JWT secrets or `CORS_ORIGIN`, while rejecting
 * test mode and enforcing database isolation safeguards.
 */
export function loadBootstrapSuperAdminCliEnv(
  envSource: NodeJS.ProcessEnv = process.env,
): ServerEnvConfig {
  const env = loadServerEnv(envSource, {
    requireAuthSecrets: false,
    requireCorsOrigins: false,
  });
  if (env.nodeEnv === 'test') {
    throw new DatabaseSafetyError(
      'Super Admin bootstrap CLI is forbidden when NODE_ENV=test.',
    );
  }
  return env;
}

async function runCli(): Promise<void> {
  assertNoSecretCliArguments(process.argv.slice(2));

  if (process.argv.some((arg) => arg.startsWith('--target=test'))) {
    throw new DatabaseSafetyError(
      'Super Admin bootstrap CLI refuses --target=test. Automated tests manage ransora_devtrace_l3_test explicitly.',
    );
  }

  const env = loadBootstrapSuperAdminCliEnv(process.env);

  const pool = createDatabasePool(env.databaseUrl, { max: 2 });
  try {
    console.log(
      `[auth:bootstrap-super-admin] Verifying database "${env.devDbTarget.databaseName}" (${env.devDbTarget.host}:${env.devDbTarget.port}) and provisioning single Super Administrator...`,
    );
    const result = await bootstrapSuperAdmin({
      pool,
      envSource: process.env,
      allowTestDatabase: false,
    });
    console.log(
      `[auth:bootstrap-super-admin] Provisioned Super Administrator id=${result.user.id} email="${result.user.email}" role="${result.user.role}" on "${result.databaseName}".`,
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
    const message = error instanceof Error ? error.message : 'Unknown bootstrap error.';
    console.error(`[auth:bootstrap-super-admin] Failed: ${message}`);
    process.exitCode = 1;
  });
}
