import assert from 'node:assert/strict';
import http from 'node:http';
import { Writable } from 'node:stream';
import { after, before, beforeEach, describe, it } from 'node:test';

import {
  type ApiErrorResponse,
  type ApiSuccessResponse,
  type AuthSessionPayload,
  type ChangePasswordConfirmationPayload,
  type LogoutAllConfirmationPayload,
  type LogoutConfirmationPayload,
  type PaginationMeta,
  SENSITIVE_INTERNAL_USER_FIELDS,
  type UserPublic,
} from '@ransora/shared';
import cookieParser from 'cookie-parser';
import express from 'express';

import { bootstrapSuperAdmin } from '../../server/db/bootstrapSuperAdmin.ts';
import { verifyOperatorDatabaseTarget } from '../../server/db/operatorDbSafety.ts';
import {
  CONFIRM_REPLACE_PHRASE,
  CONFIRM_ROTATE_PHRASE,
  parseRecoverCliArgs,
  recoverSuperAdmin,
} from '../../server/db/recoverSuperAdmin.ts';
import {
  DatabaseSafetyError,
  EnvConfigurationError,
  LEVEL3_TEST_DATABASE_NAME,
} from '../../server/src/config/env.ts';
import { createAdminController } from '../../server/src/controllers/adminController.ts';
import { createAuthController } from '../../server/src/controllers/authController.ts';
import { createAuditLogger } from '../../server/src/logging/auditLogger.ts';
import { createAppLogger } from '../../server/src/logging/logger.ts';
import { createRequireAuth } from '../../server/src/middleware/authenticate.ts';
import {
  createCsrfOriginGuard,
  resolveCsrfAllowedOrigins,
} from '../../server/src/middleware/csrfOriginGuard.ts';
import { createErrorHandler } from '../../server/src/middleware/errorHandler.ts';
import { notFoundHandler } from '../../server/src/middleware/notFoundHandler.ts';
import { createRateLimiters } from '../../server/src/middleware/rateLimiters.ts';
import { createRequestLoggerMiddleware } from '../../server/src/middleware/requestLogger.ts';
import {
  createRefreshTokenRepository,
  createUserRepository,
} from '../../server/src/repositories/index.ts';
import { createAdminRouter } from '../../server/src/routes/adminRoutes.ts';
import { createAuthRouter } from '../../server/src/routes/authRoutes.ts';
import { createAccessTokenService } from '../../server/src/security/jwt.ts';
import {
  hashRefreshToken,
  REFRESH_COOKIE_NAME,
  REFRESH_COOKIE_PATH,
} from '../../server/src/security/refreshToken.ts';
import { createAdminGovernanceService } from '../../server/src/services/adminGovernanceService.ts';
import { createAuthService } from '../../server/src/services/authService.ts';
import {
  type DevDatabaseSnapshot,
  readDevDatabaseSnapshot,
  resetVerifiedTestDatabaseTables,
  setupVerifiedTestDbContext,
  teardownTestDbContext,
  type TestDatabaseContext,
} from './helpers/testDbHarness.ts';

const TEST_ACCESS_SECRET = 'p34-integration-access-secret-key-32bytes!';
const TEST_REFRESH_SECRET = 'p34-integration-refresh-secret-key-32byte!';
const TRUSTED_WEB_ORIGIN = 'http://localhost:5173';

interface LogSink {
  readonly stream: Writable;
  getRawOutput: () => string;
  getLines: () => Array<Record<string, unknown>>;
}

function createMemoryLogSink(): LogSink {
  const chunks: string[] = [];
  const stream = new Writable({
    write(chunk: Buffer | string, _encoding, callback) {
      chunks.push(typeof chunk === 'string' ? chunk : chunk.toString('utf8'));
      callback();
    },
  });

  return {
    stream,
    getRawOutput: () => chunks.join(''),
    getLines: () =>
      chunks
        .join('')
        .split('\n')
        .map((line) => line.trim())
        .filter((line) => line.length > 0)
        .map((line) => JSON.parse(line) as Record<string, unknown>),
  };
}

function extractRefreshCookiePair(headers: Headers): {
  rawHeader: string;
  tokenValue: string;
} | null {
  const cookies = headers.getSetCookie();
  for (const cookieHeader of cookies) {
    if (cookieHeader.startsWith(`${REFRESH_COOKIE_NAME}=`)) {
      const firstSegment = cookieHeader.split(';')[0] ?? '';
      const eqIdx = firstSegment.indexOf('=');
      const tokenValue = eqIdx >= 0 ? firstSegment.slice(eqIdx + 1) : '';
      return { rawHeader: cookieHeader, tokenValue };
    }
  }
  return null;
}

function assertNoSensitiveUserFields(record: object): void {
  for (const sensitiveField of SENSITIVE_INTERNAL_USER_FIELDS) {
    assert.equal(
      sensitiveField in record,
      false,
      `Exposed sensitive field "${sensitiveField}"`,
    );
  }
  assert.equal('refreshToken' in record, false);
}

async function withP34HttpServer<T>(
  ctx: TestDatabaseContext,
  work: (args: {
    baseUrl: string;
    logSink: LogSink;
    userRepository: ReturnType<typeof createUserRepository>;
    refreshTokenRepository: ReturnType<typeof createRefreshTokenRepository>;
  }) => Promise<T>,
): Promise<T> {
  const logSink = createMemoryLogSink();
  const logger = createAppLogger({ level: 'info', stream: logSink.stream });
  const auditLogger = createAuditLogger(logger);

  const userRepository = createUserRepository(() => ctx.prisma);
  const refreshTokenRepository = createRefreshTokenRepository(() => ctx.prisma);
  const accessTokenService = createAccessTokenService({
    accessSecret: TEST_ACCESS_SECRET,
    expiresInSeconds: 900,
  });

  const authService = createAuthService({
    userRepository,
    refreshTokenRepository,
    accessTokenService,
    refreshSecret: TEST_REFRESH_SECRET,
    refreshExpiresDays: 7,
    resolvePrisma: () => ctx.prisma,
    logger,
  });

  const adminGovernanceService = createAdminGovernanceService({
    userRepository,
    auditLogger,
  });

  const authController = createAuthController({
    authService,
    nodeEnv: 'test',
    refreshExpiresDays: 7,
  });

  const adminController = createAdminController({
    adminGovernanceService,
  });

  const requireAuth = createRequireAuth({
    accessTokenService,
    userRepository,
  });

  const { authRateLimiter, apiRateLimiter } = createRateLimiters({
    trustProxy: false,
    auth: { windowMs: 60_000, limit: 100 },
    api: { windowMs: 60_000, limit: 200 },
  });

  const csrfOriginGuard = createCsrfOriginGuard({
    allowedOrigins: resolveCsrfAllowedOrigins({
      corsOrigins: [TRUSTED_WEB_ORIGIN],
      nodeEnv: 'development',
      port: 5000,
    }),
  });

  const app = express();
  app.use(express.json({ limit: '100kb' }));
  app.use(cookieParser());
  app.use(createRequestLoggerMiddleware(logger));

  app.use(
    '/api/auth',
    createAuthRouter({
      authController,
      requireAuth,
      authRateLimiter,
      apiRateLimiter,
      csrfOriginGuard,
    }),
  );

  app.use(
    '/api/admin',
    createAdminRouter({
      adminController,
      requireAuth,
      apiRateLimiter,
      auditLogger,
    }),
  );

  app.use(notFoundHandler);
  app.use(createErrorHandler({ logger }));

  const server = http.createServer(app);
  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', resolve);
  });

  const address = server.address();
  if (!address || typeof address === 'string') {
    server.close();
    throw new Error('Could not resolve test HTTP server port.');
  }

  try {
    return await work({
      baseUrl: `http://127.0.0.1:${address.port}`,
      logSink,
      userRepository,
      refreshTokenRepository,
    });
  } finally {
    await new Promise<void>((resolve, reject) => {
      server.close((error) => (error ? reject(error) : resolve()));
    });
  }
}

void describe('Phase P3.4 — Authentication Endpoints, Super Admin Bootstrap & Governance', () => {
  let ctx: TestDatabaseContext;
  let initialDevSnapshot: DevDatabaseSnapshot;

  before(async () => {
    ctx = await setupVerifiedTestDbContext();
    initialDevSnapshot = await readDevDatabaseSnapshot(ctx.devUrl);
  });

  beforeEach(async () => {
    await resetVerifiedTestDatabaseTables(ctx.testPool);
  });

  after(async () => {
    try {
      await resetVerifiedTestDatabaseTables(ctx.testPool);
      const afterDevSnapshot = await readDevDatabaseSnapshot(ctx.devUrl);
      assert.deepEqual(afterDevSnapshot, initialDevSnapshot);
    } finally {
      await teardownTestDbContext(ctx);
    }
  });

  void it('enforces controlled Super Admin bootstrap, database single-super-admin uniqueness, and safety guards', async () => {
    // Missing env vars fail fast
    await assert.rejects(
      () =>
        bootstrapSuperAdmin({
          pool: ctx.testPool,
          allowTestDatabase: true,
          envSource: { SUPER_ADMIN_EMAIL: 'root@devtrace.local' },
        }),
      EnvConfigurationError,
    );

    // Weak password fails validation without leaking password text
    await assert.rejects(
      () =>
        bootstrapSuperAdmin({
          pool: ctx.testPool,
          allowTestDatabase: true,
          envSource: {
            SUPER_ADMIN_NAME: 'Root Operator',
            SUPER_ADMIN_EMAIL: 'root@devtrace.local',
            SUPER_ADMIN_PASSWORD: 'short',
          },
        }),
      EnvConfigurationError,
    );

    // Running without allowTestDatabase rejects ransora_devtrace_l3_test safely
    await assert.rejects(
      () =>
        bootstrapSuperAdmin({
          pool: ctx.testPool,
          allowTestDatabase: false,
          envSource: {
            SUPER_ADMIN_NAME: 'Root Operator',
            SUPER_ADMIN_EMAIL: 'root@devtrace.local',
            SUPER_ADMIN_PASSWORD: 'SuperStrongPassword!2026',
          },
        }),
      DatabaseSafetyError,
    );

    // Authorized bootstrap creates exactly one super_admin without exposing hash
    const firstBootstrap = await bootstrapSuperAdmin({
      pool: ctx.testPool,
      allowTestDatabase: true,
      envSource: {
        SUPER_ADMIN_NAME: 'Ransom SuperAdmin',
        SUPER_ADMIN_EMAIL: 'ROOT@DevTrace.Local',
        SUPER_ADMIN_PASSWORD: 'SuperStrongPassword!2026',
      },
    });
    assert.equal(firstBootstrap.databaseName, LEVEL3_TEST_DATABASE_NAME);
    assert.equal(firstBootstrap.user.role, 'super_admin');
    assert.equal(firstBootstrap.user.email, 'root@devtrace.local');
    assertNoSensitiveUserFields(firstBootstrap.user);

    // Second bootstrap refuses safely
    await assert.rejects(
      () =>
        bootstrapSuperAdmin({
          pool: ctx.testPool,
          allowTestDatabase: true,
          envSource: {
            SUPER_ADMIN_NAME: 'Second SuperAdmin',
            SUPER_ADMIN_EMAIL: 'second-root@devtrace.local',
            SUPER_ADMIN_PASSWORD: 'AnotherStrongPassword!2026',
          },
        }),
      (error: unknown) =>
        error instanceof Error &&
        'code' in error &&
        error.code === 'SUPER_ADMIN_ALREADY_EXISTS',
    );

    // Reset and verify concurrent raw DB inserts obey uq_users_single_super_admin
    await resetVerifiedTestDatabaseTables(ctx.testPool);
    const repo = createUserRepository(() => ctx.prisma);
    const [r1, r2] = await Promise.allSettled([
      repo.createBootstrapSuperAdmin({
        name: 'Concurrent Root 1',
        email: 'concurrent1@devtrace.local',
        passwordHash: 'scrypt:16384:8:1:salt:hash',
      }),
      repo.createBootstrapSuperAdmin({
        name: 'Concurrent Root 2',
        email: 'concurrent2@devtrace.local',
        passwordHash: 'scrypt:16384:8:1:salt:hash',
      }),
    ]);

    const fulfilled = [r1, r2].filter((r) => r.status === 'fulfilled');
    const rejected = [r1, r2].filter((r) => r.status === 'rejected');
    assert.equal(fulfilled.length, 1);
    assert.equal(rejected.length, 1);
    assert.equal(await repo.countByRole('super_admin'), 1);

    // P3.4.1: Bootstrap refuses colliding with an existing member email without promoting them
    await resetVerifiedTestDatabaseTables(ctx.testPool);
    await repo.createUser({
      name: 'Existing Member',
      email: 'existing.user@devtrace.local',
      passwordHash: 'scrypt$16384$8$1$0011223344556677$hash',
      role: 'member',
    });
    await assert.rejects(
      () =>
        bootstrapSuperAdmin({
          pool: ctx.testPool,
          allowTestDatabase: true,
          envSource: {
            SUPER_ADMIN_NAME: 'Hijack Attempt',
            SUPER_ADMIN_EMAIL: 'EXISTING.USER@DevTrace.Local',
            SUPER_ADMIN_PASSWORD: 'SuperStrongPassword!2026',
          },
        }),
      (err: unknown) =>
        err instanceof Error && 'code' in err && err.code === 'EMAIL_CONFLICT',
    );
    assert.equal(await repo.countByRole('super_admin'), 0);

    // P3.4.1: Injected envSource.NODE_ENV governs target validation cleanly:
    // Production mode must NEVER permit _test databases even when allowTestDatabase=true
    await assert.rejects(
      () =>
        bootstrapSuperAdmin({
          pool: ctx.testPool,
          allowTestDatabase: true,
          envSource: {
            NODE_ENV: 'production',
            SUPER_ADMIN_NAME: 'Prod Guard',
            SUPER_ADMIN_EMAIL: 'prod@devtrace.local',
            SUPER_ADMIN_PASSWORD: 'SuperStrongPassword!2026',
          },
        }),
      DatabaseSafetyError,
    );

    // Non-standard DB name rejected when envSource.NODE_ENV=development, allowed when production
    const makeMockDbClient = (dbName: string) => ({
      query: <R>() =>
        Promise.resolve({
          rows: [{ current_db: dbName } as unknown as R],
          rowCount: 1,
          command: 'SELECT',
          oid: 0,
          fields: [],
        }),
    });
    await assert.rejects(
      () =>
        verifyOperatorDatabaseTarget(makeMockDbClient('custom_managed_pg'), {
          envSource: { NODE_ENV: 'development' },
          operationName: 'Bootstrap',
        }),
      DatabaseSafetyError,
    );
    const verifiedProdDb = await verifyOperatorDatabaseTarget(
      makeMockDbClient('custom_managed_pg'),
      {
        envSource: { NODE_ENV: 'production' },
        operationName: 'Bootstrap',
      },
    );
    assert.equal(verifiedProdDb, 'custom_managed_pg');
  });

  void it('enforces P3.4.1 Super Admin operator recovery safety checks, credential rotation, and controlled atomic replacement', async () => {
    // CLI parser rejects secret arguments and --target=test
    assert.throws(
      () => parseRecoverCliArgs(['--password=SecretInProcessList']),
      EnvConfigurationError,
    );
    assert.throws(() => parseRecoverCliArgs(['-p=leak']), EnvConfigurationError);
    assert.throws(() => parseRecoverCliArgs(['--target=test']), DatabaseSafetyError);

    const logSink = createMemoryLogSink();
    const auditLogger = createAuditLogger(
      createAppLogger({ level: 'info', stream: logSink.stream }),
    );
    const initialRootPassword = 'InitialRecoveryPass!2026';
    const rotatedRootPassword = 'RotatedRecoveryPass!2026';
    const replacementPassword = 'ReplacementRootPass!2026';

    // Unsafe target refused when allowTestDatabase=false
    await assert.rejects(
      () =>
        recoverSuperAdmin({
          pool: ctx.testPool,
          mode: 'inspect',
          allowTestDatabase: false,
          auditLogger,
        }),
      DatabaseSafetyError,
    );

    const bootstrapped = await bootstrapSuperAdmin({
      pool: ctx.testPool,
      allowTestDatabase: true,
      envSource: {
        SUPER_ADMIN_NAME: 'Original Root',
        SUPER_ADMIN_EMAIL: 'orig.root@devtrace.local',
        SUPER_ADMIN_PASSWORD: initialRootPassword,
      },
    });

    await withP34HttpServer(ctx, async ({ baseUrl, userRepository }) => {
      // Root logs in creating an active session, then simulate accidental disablement
      const loginBefore = await fetch(`${baseUrl}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: 'orig.root@devtrace.local',
          password: initialRootPassword,
        }),
      });
      assert.equal(loginBefore.status, 200);
      const rootCookieBefore = extractRefreshCookiePair(loginBefore.headers);
      assert.ok(rootCookieBefore);

      // Inspect (dry-run) reads safely without mutating sessions or credentials
      const inspected = await recoverSuperAdmin({
        pool: ctx.testPool,
        mode: 'inspect',
        allowTestDatabase: true,
        auditLogger,
      });
      assert.equal(inspected.dryRun, true);
      assert.equal(inspected.superAdmin?.id, bootstrapped.user.id);
      assert.equal(inspected.revokedSessionCount, 0);

      // Rotate requires explicit confirmation phrase and production double-confirm
      await assert.rejects(
        () =>
          recoverSuperAdmin({
            pool: ctx.testPool,
            mode: 'rotate',
            allowTestDatabase: true,
            envSource: { SUPER_ADMIN_RECOVERY_PASSWORD: rotatedRootPassword },
            auditLogger,
          }),
        EnvConfigurationError,
      );
      await assert.rejects(
        () =>
          recoverSuperAdmin({
            pool: ctx.testPool,
            mode: 'rotate',
            confirmPhrase: CONFIRM_ROTATE_PHRASE,
            allowTestDatabase: true,
            envSource: {
              NODE_ENV: 'production',
              SUPER_ADMIN_RECOVERY_PASSWORD: rotatedRootPassword,
            },
            auditLogger,
          }),
        DatabaseSafetyError,
      );

      // Simulate out-of-band lock/disablement then recover via operator rotate + reactivate
      await ctx.testPool.query('UPDATE users SET is_active = FALSE WHERE id = $1;', [
        bootstrapped.user.id,
      ]);

      const rotated = await recoverSuperAdmin({
        pool: ctx.testPool,
        mode: 'rotate',
        confirmPhrase: CONFIRM_ROTATE_PHRASE,
        reactivate: true,
        allowTestDatabase: true,
        envSource: { SUPER_ADMIN_RECOVERY_PASSWORD: rotatedRootPassword },
        auditLogger,
      });
      assert.equal(rotated.dryRun, false);
      assert.equal(rotated.reactivated, true);
      assert.equal(rotated.revokedSessionCount, 1);
      assert.equal(rotated.superAdmin?.isActive, true);

      // Old refresh cookie revoked; old password invalid; rotated password works!
      const refreshAfterRotate = await fetch(`${baseUrl}/api/auth/refresh`, {
        method: 'POST',
        headers: {
          Origin: TRUSTED_WEB_ORIGIN,
          Cookie: `${REFRESH_COOKIE_NAME}=${rootCookieBefore.tokenValue}`,
        },
      });
      assert.equal(refreshAfterRotate.status, 401);

      const loginRotated = await fetch(`${baseUrl}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: 'orig.root@devtrace.local',
          password: rotatedRootPassword,
        }),
      });
      assert.equal(loginRotated.status, 200);

      // Controlled atomic replacement: mismatched outgoing email aborted cleanly
      await assert.rejects(
        () =>
          recoverSuperAdmin({
            pool: ctx.testPool,
            mode: 'replace',
            confirmPhrase: CONFIRM_REPLACE_PHRASE,
            outgoingEmail: 'wrong@devtrace.local',
            allowTestDatabase: true,
            envSource: {
              SUPER_ADMIN_NAME: 'New Root',
              SUPER_ADMIN_EMAIL: 'new.root@devtrace.local',
              SUPER_ADMIN_PASSWORD: replacementPassword,
            },
            auditLogger,
          }),
        /does not match/,
      );

      // Duplicate target email triggers rollback without demoting original super_admin!
      await userRepository.createUser({
        name: 'Conflict User',
        email: 'taken@devtrace.local',
        passwordHash: 'scrypt$16384$8$1$0011223344556677$hash',
      });
      await assert.rejects(() =>
        recoverSuperAdmin({
          pool: ctx.testPool,
          mode: 'replace',
          confirmPhrase: CONFIRM_REPLACE_PHRASE,
          outgoingEmail: 'orig.root@devtrace.local',
          allowTestDatabase: true,
          envSource: {
            SUPER_ADMIN_NAME: 'New Root',
            SUPER_ADMIN_EMAIL: 'taken@devtrace.local',
            SUPER_ADMIN_PASSWORD: replacementPassword,
          },
          auditLogger,
        }),
      );
      assert.equal(
        (await userRepository.findById(bootstrapped.user.id))?.role,
        'super_admin',
      );

      // Valid atomic replacement demotes/disables outgoing & provisions successor
      const replaced = await recoverSuperAdmin({
        pool: ctx.testPool,
        mode: 'replace',
        confirmPhrase: CONFIRM_REPLACE_PHRASE,
        outgoingEmail: 'orig.root@devtrace.local',
        allowTestDatabase: true,
        envSource: {
          SUPER_ADMIN_NAME: 'Successor Root',
          SUPER_ADMIN_EMAIL: 'successor.root@devtrace.local',
          SUPER_ADMIN_PASSWORD: replacementPassword,
        },
        auditLogger,
      });
      assert.equal(replaced.superAdmin?.role, 'super_admin');
      assert.equal(replaced.superAdmin?.email, 'successor.root@devtrace.local');
      assert.equal(await userRepository.countByRole('super_admin'), 1);

      const oldUserAfter = await userRepository.findById(bootstrapped.user.id);
      assert.equal(oldUserAfter?.role, 'member');
      assert.equal(oldUserAfter?.isActive, false);

      const rawRecoveryLogs = logSink.getRawOutput();
      assert.equal(rawRecoveryLogs.includes(initialRootPassword), false);
      assert.equal(rawRecoveryLogs.includes(rotatedRootPassword), false);
      assert.equal(rawRecoveryLogs.includes(replacementPassword), false);
    });
  });

  void it('supports registration, forced member role, duplicate email rejection, login, /me sanitization, and account-state enforcement', async () => {
    await withP34HttpServer(ctx, async ({ baseUrl, logSink, userRepository }) => {
      const registerPassword = 'RegPassword!2026';

      // Attempt role self-elevation on public registration -> 400 VALIDATION_ERROR
      for (const attemptedRole of ['member', 'admin', 'super_admin']) {
        const escalateRes = await fetch(`${baseUrl}/api/auth/register`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            name: 'Attacker',
            email: `attack-${attemptedRole}@example.com`,
            password: registerPassword,
            role: attemptedRole,
          }),
        });
        assert.equal(escalateRes.status, 400);
        const errBody = (await escalateRes.json()) as ApiErrorResponse;
        assert.equal(errBody.error.code, 'VALIDATION_ERROR');
      }

      // Valid public registration -> 201 Created, forced role='member', no-store, HttpOnly cookie
      const regRes = await fetch(`${baseUrl}/api/auth/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: '  Elena Vance  ',
          email: 'Elena.Vance@Example.COM',
          password: registerPassword,
        }),
      });
      assert.equal(regRes.status, 201);
      assert.equal(regRes.headers.get('cache-control'), 'no-store');

      const regCookie = extractRefreshCookiePair(regRes.headers);
      assert.ok(regCookie);
      assert.match(regCookie.rawHeader, /HttpOnly/i);
      assert.match(regCookie.rawHeader, /SameSite=Lax/i);
      assert.ok(regCookie.rawHeader.includes(`Path=${REFRESH_COOKIE_PATH}`));

      const regBody = (await regRes.json()) as ApiSuccessResponse<AuthSessionPayload>;
      assert.equal(regBody.success, true);
      assert.equal(regBody.data.tokenType, 'Bearer');
      assert.equal(regBody.data.user.role, 'member');
      assert.equal(regBody.data.user.email, 'elena.vance@example.com');
      assertNoSensitiveUserFields(regBody.data.user);
      assertNoSensitiveUserFields(regBody.data);

      // Verify DB stores hashed refresh token only (never raw cookie token)
      const dbHashCheck = await ctx.testPool.query<{ token_hash: string }>(
        'SELECT token_hash FROM refresh_tokens WHERE user_id = $1;',
        [regBody.data.user.id],
      );
      assert.equal(dbHashCheck.rows.length, 1);
      assert.equal(
        dbHashCheck.rows[0]?.token_hash,
        hashRefreshToken(regCookie.tokenValue, TEST_REFRESH_SECRET),
      );
      assert.notEqual(dbHashCheck.rows[0]?.token_hash, regCookie.tokenValue);

      // Case-insensitive duplicate email -> 409 EMAIL_CONFLICT
      const dupRes = await fetch(`${baseUrl}/api/auth/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: 'Elena Duplicate',
          email: 'ELENA.VANCE@example.com',
          password: registerPassword,
        }),
      });
      assert.equal(dupRes.status, 409);
      const dupBody = (await dupRes.json()) as ApiErrorResponse;
      assert.equal(dupBody.error.code, 'EMAIL_CONFLICT');

      // Wrong password & unknown email both yield 401 INVALID_CREDENTIALS
      const wrongPwRes = await fetch(`${baseUrl}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: 'elena.vance@example.com',
          password: 'WrongPassword!2026',
        }),
      });
      assert.equal(wrongPwRes.status, 401);
      assert.equal(
        ((await wrongPwRes.json()) as ApiErrorResponse).error.code,
        'INVALID_CREDENTIALS',
      );

      const unknownEmailRes = await fetch(`${baseUrl}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: 'does-not-exist@example.com',
          password: registerPassword,
        }),
      });
      assert.equal(unknownEmailRes.status, 401);
      assert.equal(
        ((await unknownEmailRes.json()) as ApiErrorResponse).error.code,
        'INVALID_CREDENTIALS',
      );

      // GET /api/auth/me with Bearer JWT
      const meRes = await fetch(`${baseUrl}/api/auth/me`, {
        headers: { Authorization: `Bearer ${regBody.data.accessToken}` },
      });
      assert.equal(meRes.status, 200);
      assert.equal(meRes.headers.get('cache-control'), 'no-store');
      const meBody = (await meRes.json()) as ApiSuccessResponse<UserPublic>;
      assert.equal(meBody.data.email, 'elena.vance@example.com');
      assertNoSensitiveUserFields(meBody.data);

      // Disabled user behavior: wrong password -> 401 (prevent enumeration); valid password -> 403; /me -> 403
      await userRepository.updateAdminUserFields(regBody.data.user.id, {
        isActive: false,
      });

      const disabledWrongPw = await fetch(`${baseUrl}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: 'elena.vance@example.com',
          password: 'WrongPassword!2026',
        }),
      });
      assert.equal(disabledWrongPw.status, 401);

      const disabledLogin = await fetch(`${baseUrl}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: 'elena.vance@example.com',
          password: registerPassword,
        }),
      });
      assert.equal(disabledLogin.status, 403);
      assert.equal(
        ((await disabledLogin.json()) as ApiErrorResponse).error.code,
        'ACCOUNT_DISABLED',
      );

      const disabledMe = await fetch(`${baseUrl}/api/auth/me`, {
        headers: { Authorization: `Bearer ${regBody.data.accessToken}` },
      });
      assert.equal(disabledMe.status, 403);
      assert.equal(
        ((await disabledMe.json()) as ApiErrorResponse).error.code,
        'ACCOUNT_DISABLED',
      );

      // Ensure raw credentials and tokens never leaked into logs
      const rawLogs = logSink.getRawOutput();
      assert.equal(rawLogs.includes(registerPassword), false);
      assert.equal(rawLogs.includes(regCookie.tokenValue), false);
      assert.equal(rawLogs.includes(regBody.data.accessToken), false);
    });
  });

  void it('rotates refresh tokens with CSRF checks, revokes whole compromised family on replay, isolates concurrent sessions, and handles logout & password changes', async () => {
    await withP34HttpServer(
      ctx,
      async ({ baseUrl, logSink, refreshTokenRepository, userRepository }) => {
        const initialPassword = 'RotatePassword!111';
        const updatedPassword = 'UpdatedPassword!222';

        const regRes = await fetch(`${baseUrl}/api/auth/register`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            name: 'Marcus Chen',
            email: 'marcus.chen@example.com',
            password: initialPassword,
          }),
        });
        assert.equal(regRes.status, 201);
        const regBody = (await regRes.json()) as ApiSuccessResponse<AuthSessionPayload>;
        const session1CookieA = extractRefreshCookiePair(regRes.headers);
        assert.ok(session1CookieA);

        // Second independent login session creates distinct family
        const login2Res = await fetch(`${baseUrl}/api/auth/login`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            email: 'marcus.chen@example.com',
            password: initialPassword,
          }),
        });
        assert.equal(login2Res.status, 200);
        const session2CookieA = extractRefreshCookiePair(login2Res.headers);
        assert.ok(session2CookieA);

        // Missing Origin/Referer on /refresh and /logout rejected by CSRF guard (403)
        // without revoking the refresh token in PostgreSQL
        const noOriginRefresh = await fetch(`${baseUrl}/api/auth/refresh`, {
          method: 'POST',
          headers: { Cookie: `${REFRESH_COOKIE_NAME}=${session1CookieA.tokenValue}` },
        });
        assert.equal(noOriginRefresh.status, 403);

        const noOriginLogout = await fetch(`${baseUrl}/api/auth/logout`, {
          method: 'POST',
          headers: { Cookie: `${REFRESH_COOKIE_NAME}=${session1CookieA.tokenValue}` },
        });
        assert.equal(noOriginLogout.status, 403);

        const untrustedOriginLogout = await fetch(`${baseUrl}/api/auth/logout`, {
          method: 'POST',
          headers: {
            Origin: 'https://evil.example',
            Cookie: `${REFRESH_COOKIE_NAME}=${session1CookieA.tokenValue}`,
          },
        });
        assert.equal(untrustedOriginLogout.status, 403);

        const unrevokedAfterBadLogout = await refreshTokenRepository.findByTokenHash(
          hashRefreshToken(session1CookieA.tokenValue, TEST_REFRESH_SECRET),
        );
        assert.ok(unrevokedAfterBadLogout && unrevokedAfterBadLogout.revokedAt === null);

        // Concurrent HTTP POST /api/auth/refresh race with the same cookie:
        // Exact one returns 200, the other returns 401 and triggers whole-family revocation
        // so even the winning descendant cookie is immediately unusable!
        const [concRef1, concRef2] = await Promise.all([
          fetch(`${baseUrl}/api/auth/refresh`, {
            method: 'POST',
            headers: {
              Origin: TRUSTED_WEB_ORIGIN,
              Cookie: `${REFRESH_COOKIE_NAME}=${session1CookieA.tokenValue}`,
            },
          }),
          fetch(`${baseUrl}/api/auth/refresh`, {
            method: 'POST',
            headers: {
              Origin: TRUSTED_WEB_ORIGIN,
              Cookie: `${REFRESH_COOKIE_NAME}=${session1CookieA.tokenValue}`,
            },
          }),
        ]);
        const concStatuses = [concRef1.status, concRef2.status].sort((a, b) => a - b);
        assert.deepEqual(concStatuses, [200, 401]);
        const winningRefreshRes = concRef1.status === 200 ? concRef1 : concRef2;
        const concurrentChildCookie = extractRefreshCookiePair(winningRefreshRes.headers);
        assert.ok(concurrentChildCookie && concurrentChildCookie.tokenValue.length > 0);
        const childAfterConcurrentReplay = await fetch(`${baseUrl}/api/auth/refresh`, {
          method: 'POST',
          headers: {
            Origin: TRUSTED_WEB_ORIGIN,
            Cookie: `${REFRESH_COOKIE_NAME}=${concurrentChildCookie.tokenValue}`,
          },
        });
        assert.equal(childAfterConcurrentReplay.status, 401);

        // Fresh login for sequential rotation + replay verification on session 1
        const seqSeedLogin = await fetch(`${baseUrl}/api/auth/login`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            email: 'marcus.chen@example.com',
            password: initialPassword,
          }),
        });
        const seqCookieA = extractRefreshCookiePair(seqSeedLogin.headers);
        assert.ok(seqCookieA);

        // Valid refresh rotates cookie and returns fresh access token
        const rotRes = await fetch(`${baseUrl}/api/auth/refresh`, {
          method: 'POST',
          headers: {
            Origin: TRUSTED_WEB_ORIGIN,
            Cookie: `${REFRESH_COOKIE_NAME}=${seqCookieA.tokenValue}`,
          },
        });
        assert.equal(rotRes.status, 200);
        assert.equal(rotRes.headers.get('cache-control'), 'no-store');
        const session1CookieB = extractRefreshCookiePair(rotRes.headers);
        assert.ok(session1CookieB);
        assert.notEqual(session1CookieB.tokenValue, seqCookieA.tokenValue);

        // Replaying stale seqCookieA detects reuse -> 401 & revokes ENTIRE family 1 (including session1CookieB!)
        const replayRes = await fetch(`${baseUrl}/api/auth/refresh`, {
          method: 'POST',
          headers: {
            Origin: TRUSTED_WEB_ORIGIN,
            Cookie: `${REFRESH_COOKIE_NAME}=${seqCookieA.tokenValue}`,
          },
        });
        assert.equal(replayRes.status, 401);
        const clearedCookie = extractRefreshCookiePair(replayRes.headers);
        assert.ok(clearedCookie);
        assert.equal(clearedCookie.tokenValue, '');

        // Now even valid descendant session1CookieB from family 1 is rejected
        const childAfterRevokeRes = await fetch(`${baseUrl}/api/auth/refresh`, {
          method: 'POST',
          headers: {
            Origin: TRUSTED_WEB_ORIGIN,
            Cookie: `${REFRESH_COOKIE_NAME}=${session1CookieB.tokenValue}`,
          },
        });
        assert.equal(childAfterRevokeRes.status, 401);

        // Independent session 2 STILL rotates cleanly!
        const session2RotRes = await fetch(`${baseUrl}/api/auth/refresh`, {
          method: 'POST',
          headers: {
            Origin: TRUSTED_WEB_ORIGIN,
            Cookie: `${REFRESH_COOKIE_NAME}=${session2CookieA.tokenValue}`,
          },
        });
        assert.equal(session2RotRes.status, 200);
        const session2CookieB = extractRefreshCookiePair(session2RotRes.headers);
        assert.ok(session2CookieB);

        // Logout clears cookie & revokes presented session token
        const logoutRes = await fetch(`${baseUrl}/api/auth/logout`, {
          method: 'POST',
          headers: {
            Origin: TRUSTED_WEB_ORIGIN,
            Cookie: `${REFRESH_COOKIE_NAME}=${session2CookieB.tokenValue}`,
          },
        });
        assert.equal(logoutRes.status, 200);
        const logoutBody =
          (await logoutRes.json()) as ApiSuccessResponse<LogoutConfirmationPayload>;
        assert.equal(logoutBody.data.loggedOut, true);
        const logoutCookieHeader = extractRefreshCookiePair(logoutRes.headers);
        assert.ok(logoutCookieHeader);
        assert.equal(logoutCookieHeader.tokenValue, '');

        const afterLogoutRefresh = await fetch(`${baseUrl}/api/auth/refresh`, {
          method: 'POST',
          headers: {
            Origin: TRUSTED_WEB_ORIGIN,
            Cookie: `${REFRESH_COOKIE_NAME}=${session2CookieB.tokenValue}`,
          },
        });
        assert.equal(afterLogoutRefresh.status, 401);

        // Establish two new login sessions, then change password -> revokes ALL active sessions & clears cookie
        const freshLogin1 = await fetch(`${baseUrl}/api/auth/login`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            email: 'marcus.chen@example.com',
            password: initialPassword,
          }),
        });
        const freshCookie1 = extractRefreshCookiePair(freshLogin1.headers);
        const freshSession1 =
          (await freshLogin1.json()) as ApiSuccessResponse<AuthSessionPayload>;

        const freshLogin2 = await fetch(`${baseUrl}/api/auth/login`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            email: 'marcus.chen@example.com',
            password: initialPassword,
          }),
        });
        const freshCookie2 = extractRefreshCookiePair(freshLogin2.headers);
        assert.ok(freshCookie1 && freshCookie2);

        // Wrong current password rejected
        const badChangeRes = await fetch(`${baseUrl}/api/auth/change-password`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${freshSession1.data.accessToken}`,
          },
          body: JSON.stringify({
            currentPassword: 'WrongCurrentPassword!',
            newPassword: updatedPassword,
          }),
        });
        assert.equal(badChangeRes.status, 401);

        // Identical currentPassword and newPassword rejected with 400 VALIDATION_ERROR
        const samePwChangeRes = await fetch(`${baseUrl}/api/auth/change-password`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${freshSession1.data.accessToken}`,
          },
          body: JSON.stringify({
            currentPassword: initialPassword,
            newPassword: initialPassword,
          }),
        });
        assert.equal(samePwChangeRes.status, 400);

        // Concurrent password changes using identical stale initialPassword:
        // Row-locking inside transaction ensures exact one succeeds (200) and the second
        // fails (401 INVALID_CREDENTIALS), rather than silently overwriting with stale auth.
        const [concPw1, concPw2] = await Promise.all([
          fetch(`${baseUrl}/api/auth/change-password`, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${freshSession1.data.accessToken}`,
            },
            body: JSON.stringify({
              currentPassword: initialPassword,
              newPassword: updatedPassword,
            }),
          }),
          fetch(`${baseUrl}/api/auth/change-password`, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${freshSession1.data.accessToken}`,
            },
            body: JSON.stringify({
              currentPassword: initialPassword,
              newPassword: 'AlternativeRacePass!333',
            }),
          }),
        ]);
        const concPwStatuses = [concPw1.status, concPw2.status].sort((a, b) => a - b);
        assert.deepEqual(concPwStatuses, [200, 401]);
        const winningChangeRes = concPw1.status === 200 ? concPw1 : concPw2;
        const winningPassword =
          concPw1.status === 200 ? updatedPassword : 'AlternativeRacePass!333';

        const changeBody =
          (await winningChangeRes.json()) as ApiSuccessResponse<ChangePasswordConfirmationPayload>;
        assert.equal(changeBody.data.passwordChanged, true);
        assert.equal(changeBody.data.revokedSessionCount, 2);
        const changeCleared = extractRefreshCookiePair(winningChangeRes.headers);
        assert.ok(changeCleared && changeCleared.tokenValue === '');

        // Both previous refresh cookies now fail
        for (const oldCookie of [freshCookie1.tokenValue, freshCookie2.tokenValue]) {
          const res = await fetch(`${baseUrl}/api/auth/refresh`, {
            method: 'POST',
            headers: {
              Origin: TRUSTED_WEB_ORIGIN,
              Cookie: `${REFRESH_COOKIE_NAME}=${oldCookie}`,
            },
          });
          assert.equal(res.status, 401);
        }

        // Old password fails; new password works, and logout-all revokes all sessions
        const oldPwLogin = await fetch(`${baseUrl}/api/auth/login`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            email: 'marcus.chen@example.com',
            password: initialPassword,
          }),
        });
        assert.equal(oldPwLogin.status, 401);

        const newPwLogin = await fetch(`${baseUrl}/api/auth/login`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            email: 'marcus.chen@example.com',
            password: winningPassword,
          }),
        });
        assert.equal(newPwLogin.status, 200);
        const newPwCookie = extractRefreshCookiePair(newPwLogin.headers);
        const newPwSession =
          (await newPwLogin.json()) as ApiSuccessResponse<AuthSessionPayload>;
        assert.ok(newPwCookie);

        const logoutAllRes = await fetch(`${baseUrl}/api/auth/logout-all`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${newPwSession.data.accessToken}` },
        });
        assert.equal(logoutAllRes.status, 200);
        const logoutAllBody =
          (await logoutAllRes.json()) as ApiSuccessResponse<LogoutAllConfirmationPayload>;
        assert.equal(logoutAllBody.data.loggedOut, true);
        assert.equal(logoutAllBody.data.revokedCount, 1);

        // Disabling active user during refresh attempt revokes remaining tokens
        const postDisableLogin = await fetch(`${baseUrl}/api/auth/login`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            email: 'marcus.chen@example.com',
            password: winningPassword,
          }),
        });
        const postDisableCookie = extractRefreshCookiePair(postDisableLogin.headers);
        assert.ok(postDisableCookie);
        await userRepository.updateAdminUserFields(regBody.data.user.id, {
          isActive: false,
        });
        const disabledRefresh = await fetch(`${baseUrl}/api/auth/refresh`, {
          method: 'POST',
          headers: {
            Origin: TRUSTED_WEB_ORIGIN,
            Cookie: `${REFRESH_COOKIE_NAME}=${postDisableCookie.tokenValue}`,
          },
        });
        assert.equal(disabledRefresh.status, 403);
        const tokenRow = await refreshTokenRepository.findByTokenHash(
          hashRefreshToken(postDisableCookie.tokenValue, TEST_REFRESH_SECRET),
        );
        assert.ok(tokenRow && tokenRow.revokedAt !== null);

        const rawLogs = logSink.getRawOutput();
        assert.equal(rawLogs.includes(initialPassword), false);
        assert.equal(rawLogs.includes(updatedPassword), false);
        assert.equal(rawLogs.includes(session1CookieA.tokenValue), false);
        assert.equal(rawLogs.includes(session2CookieB.tokenValue), false);
      },
    );
  });

  void it('enforces exclusive Super Admin governance, prevents self/super_admin modification, handles concurrent role updates, and emits sanitized Pino audit logs', async () => {
    const superAdminPassword = 'RootGovPassword!2026';
    const userPassword = 'UserGovPassword!2026';

    const rootResult = await bootstrapSuperAdmin({
      pool: ctx.testPool,
      allowTestDatabase: true,
      envSource: {
        SUPER_ADMIN_NAME: 'Root Governance',
        SUPER_ADMIN_EMAIL: 'root.gov@devtrace.local',
        SUPER_ADMIN_PASSWORD: superAdminPassword,
      },
    });

    await withP34HttpServer(ctx, async ({ baseUrl, logSink, userRepository }) => {
      // Register Alice and Bob as standard members
      const regAlice = await fetch(`${baseUrl}/api/auth/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: 'Alice Member',
          email: 'alice.gov@example.com',
          password: userPassword,
        }),
      });
      const aliceSession =
        (await regAlice.json()) as ApiSuccessResponse<AuthSessionPayload>;

      const regBob = await fetch(`${baseUrl}/api/auth/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: 'Bob Disabled',
          email: 'bob.disabled@example.com',
          password: userPassword,
        }),
      });
      const bobSession = (await regBob.json()) as ApiSuccessResponse<AuthSessionPayload>;
      await userRepository.updateAdminUserFields(bobSession.data.user.id, {
        isActive: false,
      });

      // Super Admin logs in
      const rootLogin = await fetch(`${baseUrl}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: 'root.gov@devtrace.local',
          password: superAdminPassword,
        }),
      });
      assert.equal(rootLogin.status, 200);
      const rootSession =
        (await rootLogin.json()) as ApiSuccessResponse<AuthSessionPayload>;
      assert.equal(rootSession.data.user.role, 'super_admin');

      // Member cannot access /api/admin/users or appoint roles -> 403 + denied audit
      const memberListRes = await fetch(`${baseUrl}/api/admin/users`, {
        headers: { Authorization: `Bearer ${aliceSession.data.accessToken}` },
      });
      assert.equal(memberListRes.status, 403);

      const memberPatchRes = await fetch(
        `${baseUrl}/api/admin/users/${aliceSession.data.user.id}/role`,
        {
          method: 'PATCH',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${aliceSession.data.accessToken}`,
          },
          body: JSON.stringify({ role: 'admin' }),
        },
      );
      assert.equal(memberPatchRes.status, 403);

      // Super Admin lists users cleanly (no passwordHash returned)
      const listRes = await fetch(`${baseUrl}/api/admin/users?limit=10`, {
        headers: { Authorization: `Bearer ${rootSession.data.accessToken}` },
      });
      assert.equal(listRes.status, 200);
      assert.equal(listRes.headers.get('cache-control'), 'no-store');
      const listBody = (await listRes.json()) as ApiSuccessResponse<
        UserPublic[],
        PaginationMeta
      >;
      const listMeta = listBody.meta as PaginationMeta;
      assert.equal(listBody.data.length, 3);
      assert.equal(listMeta.total, 3);
      for (const listedUser of listBody.data) {
        assertNoSensitiveUserFields(listedUser);
      }

      // Super Admin promotes eligible Alice ('member' -> 'admin')
      const promoteRes = await fetch(
        `${baseUrl}/api/admin/users/${aliceSession.data.user.id}/role`,
        {
          method: 'PATCH',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${rootSession.data.accessToken}`,
          },
          body: JSON.stringify({ role: 'admin' }),
        },
      );
      assert.equal(promoteRes.status, 200);
      const promotedUser = ((await promoteRes.json()) as ApiSuccessResponse<UserPublic>)
        .data;
      assert.equal(promotedUser.role, 'admin');

      // Alice's EXISTING JWT still had informational claim 'member', yet DB-authoritative /me reflects 'admin' immediately
      const aliceMeAfterPromote = await fetch(`${baseUrl}/api/auth/me`, {
        headers: { Authorization: `Bearer ${aliceSession.data.accessToken}` },
      });
      assert.equal(
        ((await aliceMeAfterPromote.json()) as ApiSuccessResponse<UserPublic>).data.role,
        'admin',
      );

      // Even after becoming 'admin', Alice STILL CANNOT access Super Admin governance endpoints!
      const adminDeniedList = await fetch(`${baseUrl}/api/admin/users`, {
        headers: { Authorization: `Bearer ${aliceSession.data.accessToken}` },
      });
      assert.equal(adminDeniedList.status, 403);

      const adminDeniedPromote = await fetch(
        `${baseUrl}/api/admin/users/${bobSession.data.user.id}/role`,
        {
          method: 'PATCH',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${aliceSession.data.accessToken}`,
          },
          body: JSON.stringify({ role: 'admin' }),
        },
      );
      assert.equal(adminDeniedPromote.status, 403);

      const adminDeniedRoot = await fetch(
        `${baseUrl}/api/admin/users/${rootResult.user.id}/role`,
        {
          method: 'PATCH',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${aliceSession.data.accessToken}`,
          },
          body: JSON.stringify({ role: 'member' }),
        },
      );
      assert.equal(adminDeniedRoot.status, 403);

      // Disabled user cannot be promoted to admin -> 400 VALIDATION_ERROR
      const promoteDisabledRes = await fetch(
        `${baseUrl}/api/admin/users/${bobSession.data.user.id}/role`,
        {
          method: 'PATCH',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${rootSession.data.accessToken}`,
          },
          body: JSON.stringify({ role: 'admin' }),
        },
      );
      assert.equal(promoteDisabledRes.status, 400);

      // Super Admin cannot assign role='super_admin' via HTTP -> 400 VALIDATION_ERROR
      const assignSuperAdminRes = await fetch(
        `${baseUrl}/api/admin/users/${aliceSession.data.user.id}/role`,
        {
          method: 'PATCH',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${rootSession.data.accessToken}`,
          },
          body: JSON.stringify({ role: 'super_admin' }),
        },
      );
      assert.equal(assignSuperAdminRes.status, 400);

      // Super Admin cannot modify or demote themselves -> 409 SELF_MODIFICATION_FORBIDDEN
      const selfDemoteRes = await fetch(
        `${baseUrl}/api/admin/users/${rootResult.user.id}/role`,
        {
          method: 'PATCH',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${rootSession.data.accessToken}`,
          },
          body: JSON.stringify({ role: 'member' }),
        },
      );
      assert.equal(selfDemoteRes.status, 409);
      assert.equal(
        ((await selfDemoteRes.json()) as ApiErrorResponse).error.code,
        'SELF_MODIFICATION_FORBIDDEN',
      );
      assert.equal(
        (await userRepository.findById(rootResult.user.id))?.role,
        'super_admin',
      );

      // Super Admin revokes Alice back to member ('admin' -> 'member')
      const revokeRes = await fetch(
        `${baseUrl}/api/admin/users/${aliceSession.data.user.id}/role`,
        {
          method: 'PATCH',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${rootSession.data.accessToken}`,
          },
          body: JSON.stringify({ role: 'member' }),
        },
      );
      assert.equal(revokeRes.status, 200);
      assert.equal(
        ((await revokeRes.json()) as ApiSuccessResponse<UserPublic>).data.role,
        'member',
      );

      // Concurrent governance role mutations serialize cleanly via row locks without database conflict
      const [conc1, conc2] = await Promise.all([
        fetch(`${baseUrl}/api/admin/users/${aliceSession.data.user.id}/role`, {
          method: 'PATCH',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${rootSession.data.accessToken}`,
          },
          body: JSON.stringify({ role: 'admin' }),
        }),
        fetch(`${baseUrl}/api/admin/users/${aliceSession.data.user.id}/role`, {
          method: 'PATCH',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${rootSession.data.accessToken}`,
          },
          body: JSON.stringify({ role: 'member' }),
        }),
      ]);
      assert.equal(conc1.status, 200);
      assert.equal(conc2.status, 200);
      const finalAlice = await userRepository.findById(aliceSession.data.user.id);
      assert.ok(finalAlice?.role === 'admin' || finalAlice?.role === 'member');
      assert.equal(await userRepository.countByRole('super_admin'), 1);

      // Verify structured Pino audit logs captured allowed & denied governance actions without secrets
      const logLines = logSink.getLines();
      const auditEvents = logLines.filter((entry) => entry.audit === true);
      assert.ok(
        auditEvents.some(
          (entry) =>
            entry.event === 'admin.user_role.promoted' &&
            entry.outcome === 'allowed' &&
            entry.actorAdminId === rootResult.user.id &&
            entry.targetId === aliceSession.data.user.id,
        ),
      );
      assert.ok(
        auditEvents.some(
          (entry) =>
            entry.event === 'admin.user_role.revoked' &&
            entry.outcome === 'allowed' &&
            entry.actorAdminId === rootResult.user.id &&
            entry.targetId === aliceSession.data.user.id,
        ),
      );
      assert.ok(
        auditEvents.some(
          (entry) =>
            entry.event === 'admin.user_role.update' &&
            entry.outcome === 'denied' &&
            entry.actorAdminId === aliceSession.data.user.id,
        ),
      );
      assert.ok(
        auditEvents.some(
          (entry) =>
            entry.event === 'admin.user_role.update' &&
            entry.outcome === 'denied' &&
            entry.actorAdminId === rootResult.user.id &&
            entry.targetId === rootResult.user.id,
        ),
      );

      const rawLogs = logSink.getRawOutput();
      assert.equal(rawLogs.includes(superAdminPassword), false);
      assert.equal(rawLogs.includes(userPassword), false);
      assert.equal(rawLogs.includes(rootSession.data.accessToken), false);
      assert.equal(rawLogs.includes(aliceSession.data.accessToken), false);
    });
  });
});
