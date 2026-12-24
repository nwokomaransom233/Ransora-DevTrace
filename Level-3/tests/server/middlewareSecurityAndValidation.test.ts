import assert from 'node:assert/strict';
import http from 'node:http';
import { describe, it } from 'node:test';

import {
  type ApiErrorResponse,
  type UserPublic,
  validateAdminUsersQuery,
  validateRegisterInput,
} from '@ransora/shared';
import cookieParser from 'cookie-parser';
import express from 'express';
import jwt from 'jsonwebtoken';

import { AppError } from '../../server/src/errors/AppError.ts';
import {
  createRequireAuth,
  getAuthenticatedUser,
} from '../../server/src/middleware/authenticate.ts';
import { requireGlobalRole } from '../../server/src/middleware/authorize.ts';
import {
  createCsrfOriginGuard,
  resolveCsrfAllowedOrigins,
} from '../../server/src/middleware/csrfOriginGuard.ts';
import { createErrorHandler } from '../../server/src/middleware/errorHandler.ts';
import { notFoundHandler } from '../../server/src/middleware/notFoundHandler.ts';
import { createRateLimiters } from '../../server/src/middleware/rateLimiters.ts';
import {
  getValidatedBody,
  getValidatedParam,
  getValidatedQuery,
  validateBody,
  validateIntParam,
  validateQuery,
} from '../../server/src/middleware/validateRequest.ts';
import type { UserRepository } from '../../server/src/repositories/userRepository.ts';
import { createAccessTokenService } from '../../server/src/security/jwt.ts';

const ACCESS_SECRET = 'middleware-test-access-secret-32chars!';

async function withExpressServer<T>(
  app: express.Express,
  work: (baseUrl: string) => Promise<T>,
): Promise<T> {
  const server = http.createServer(app);
  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', resolve);
  });

  const addr = server.address();
  if (!addr || typeof addr === 'string') {
    server.close();
    throw new Error('Could not determine test server port.');
  }

  try {
    return await work(`http://127.0.0.1:${addr.port}`);
  } finally {
    await new Promise<void>((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    });
  }
}

function makeUser(overrides: Partial<UserPublic> = {}): UserPublic {
  return {
    id: 1,
    name: 'Test User',
    email: 'test@example.com',
    role: 'member',
    isActive: true,
    createdAt: '2026-12-22T00:00:00.000Z',
    updatedAt: '2026-12-22T00:00:00.000Z',
    ...overrides,
  };
}

void describe('P3.3 Middleware — Auth, DB-Authoritative RBAC, CSRF Origin Guard, Rate Limiting, Validation & Errors', () => {
  void it('enforces Bearer JWT verification, deleted/disabled rejection, and DB-authoritative global roles', async () => {
    const accessTokenService = createAccessTokenService({
      accessSecret: ACCESS_SECRET,
      expiresInSeconds: 900,
    });

    const usersById = new Map<number, UserPublic>([
      // Case A: JWT claims 'admin', but DB user was demoted to 'member'
      [
        1,
        makeUser({ id: 1, email: 'demoted@example.com', role: 'member', isActive: true }),
      ],
      // Case B: JWT claims 'member', DB user was promoted to 'admin'
      [
        2,
        makeUser({ id: 2, email: 'promoted@example.com', role: 'admin', isActive: true }),
      ],
      // Case C: Active token whose DB user is now disabled
      [
        3,
        makeUser({
          id: 3,
          email: 'disabled@example.com',
          role: 'member',
          isActive: false,
        }),
      ],
      // Case D: userId=99 does not exist (deleted)
    ]);

    const mockUserRepo: Pick<UserRepository, 'findById'> = {
      findById: (id) => Promise.resolve(usersById.get(id) ?? null),
    };

    const requireAuth = createRequireAuth({
      accessTokenService,
      userRepository: mockUserRepo,
    });

    const app = express();
    app.get('/protected', requireAuth, (_req, res) => {
      const user = getAuthenticatedUser(res);
      res.status(200).json({ user });
    });
    app.get('/admin-only', requireAuth, requireGlobalRole('admin'), (_req, res) => {
      const user = getAuthenticatedUser(res);
      res.status(200).json({ adminId: user.id, role: user.role });
    });
    // Direct unauthenticated RBAC check guard
    app.get('/direct-admin', requireGlobalRole('admin'), (_req, res) => {
      res.status(200).json({ ok: true });
    });
    app.use(createErrorHandler());

    await withExpressServer(app, async (baseUrl) => {
      // Missing / malformed Authorization header
      const noAuth = await fetch(`${baseUrl}/protected`);
      assert.equal(noAuth.status, 401);
      assert.equal(
        ((await noAuth.json()) as ApiErrorResponse).error.code,
        'UNAUTHORIZED',
      );

      const badScheme = await fetch(`${baseUrl}/protected`, {
        headers: { Authorization: 'Basic dXNlcjpwYXNz' },
      });
      assert.equal(badScheme.status, 401);
      assert.equal(
        ((await badScheme.json()) as ApiErrorResponse).error.code,
        'UNAUTHORIZED',
      );

      // Expired JWT -> TOKEN_EXPIRED
      const expiredJwt = jwt.sign({ role: 'member', type: 'access' }, ACCESS_SECRET, {
        algorithm: 'HS256',
        subject: '1',
        jwtid: 'exp-1',
        expiresIn: -10,
      });
      const expRes = await fetch(`${baseUrl}/protected`, {
        headers: { Authorization: `Bearer ${expiredJwt}` },
      });
      assert.equal(expRes.status, 401);
      assert.equal(
        ((await expRes.json()) as ApiErrorResponse).error.code,
        'TOKEN_EXPIRED',
      );

      // Deleted user -> 401 TOKEN_INVALID
      const deletedToken = accessTokenService.signAccessToken({
        userId: 99,
        role: 'admin',
      }).token;
      const delRes = await fetch(`${baseUrl}/protected`, {
        headers: { Authorization: `Bearer ${deletedToken}` },
      });
      assert.equal(delRes.status, 401);
      assert.equal(
        ((await delRes.json()) as ApiErrorResponse).error.code,
        'TOKEN_INVALID',
      );

      // Disabled user -> 403 ACCOUNT_DISABLED
      const disabledToken = accessTokenService.signAccessToken({
        userId: 3,
        role: 'member',
      }).token;
      const disRes = await fetch(`${baseUrl}/protected`, {
        headers: { Authorization: `Bearer ${disabledToken}` },
      });
      assert.equal(disRes.status, 403);
      assert.equal(
        ((await disRes.json()) as ApiErrorResponse).error.code,
        'ACCOUNT_DISABLED',
      );

      // CRITICAL: DB-authoritative role check overrides stale JWT 'admin' claim
      const staleAdminToken = accessTokenService.signAccessToken({
        userId: 1,
        role: 'admin',
      }).token;
      const demotedProtected = await fetch(`${baseUrl}/protected`, {
        headers: { Authorization: `Bearer ${staleAdminToken}` },
      });
      assert.equal(demotedProtected.status, 200);
      const protectedBody = (await demotedProtected.json()) as { user: UserPublic };
      assert.equal(protectedBody.user.role, 'member');

      const demotedAdminRoute = await fetch(`${baseUrl}/admin-only`, {
        headers: { Authorization: `Bearer ${staleAdminToken}` },
      });
      assert.equal(demotedAdminRoute.status, 403);
      assert.equal(
        ((await demotedAdminRoute.json()) as ApiErrorResponse).error.code,
        'FORBIDDEN',
      );

      // CRITICAL: Promoted DB admin granted access despite stale JWT 'member' claim
      const staleMemberToken = accessTokenService.signAccessToken({
        userId: 2,
        role: 'member',
      }).token;
      const promotedAdminRoute = await fetch(`${baseUrl}/admin-only`, {
        headers: { Authorization: `Bearer ${staleMemberToken}` },
      });
      assert.equal(promotedAdminRoute.status, 200);
      assert.deepEqual(await promotedAdminRoute.json(), { adminId: 2, role: 'admin' });

      // Direct unauthenticated authorize guard -> 401
      const directAdmin = await fetch(`${baseUrl}/direct-admin`);
      assert.equal(directAdmin.status, 401);
    });
  });

  void it('enforces strict CSRF Origin/Referer validation covering all untrusted, missing, malformed, and lookalike cases', async () => {
    const devOrigins = resolveCsrfAllowedOrigins({
      corsOrigins: ['http://localhost:5173', 'https://app.ransora.dev'],
      nodeEnv: 'development',
      port: 5000,
    });
    assert.equal(devOrigins.includes('http://localhost:5173'), true);
    assert.equal(devOrigins.includes('http://localhost:5000'), true);

    const prodOrigins = resolveCsrfAllowedOrigins({
      corsOrigins: ['https://app.ransora.dev'],
      nodeEnv: 'production',
      port: 5000,
    });
    assert.deepEqual(prodOrigins, ['https://app.ransora.dev']);

    const csrfGuard = createCsrfOriginGuard({
      allowedOrigins: ['http://localhost:5173', 'https://app.ransora.dev'],
    });

    const app = express();
    app.use(cookieParser());
    app.post('/api/auth/refresh', csrfGuard, (_req, res) => {
      res.status(200).json({ refreshed: true });
    });
    app.use(createErrorHandler());

    await withExpressServer(app, async (baseUrl) => {
      // 1. Trusted Origin
      const trusted = await fetch(`${baseUrl}/api/auth/refresh`, {
        method: 'POST',
        headers: { Origin: 'http://localhost:5173' },
      });
      assert.equal(trusted.status, 200);

      // 2. Valid Referer fallback when Origin is absent
      const validReferer = await fetch(`${baseUrl}/api/auth/refresh`, {
        method: 'POST',
        headers: { Referer: 'https://app.ransora.dev/settings?tab=security' },
      });
      assert.equal(validReferer.status, 200);

      // 3. Untrusted Origin, Missing Origin & Referer, Malformed Origin, Lookalike domains
      const rejectedHeadersList: Array<{
        label: string;
        headers: Record<string, string>;
      }> = [
        { label: 'missing both', headers: {} },
        { label: 'untrusted origin', headers: { Origin: 'https://evil.example' } },
        { label: 'null origin', headers: { Origin: 'null' } },
        { label: 'malformed origin', headers: { Origin: 'not-a-valid-url' } },
        {
          label: 'origin with path',
          headers: { Origin: 'http://localhost:5173/api/auth' },
        },
        {
          label: 'userinfo spoof',
          headers: { Origin: 'https://app.ransora.dev@evil.example' },
        },
        {
          label: 'lookalike suffix domain',
          headers: { Origin: 'https://app.ransora.dev.evil.example' },
        },
        {
          label: 'lookalike prefix subdomain',
          headers: { Origin: 'https://evilapp.ransora.dev' },
        },
        {
          label: 'scheme mismatch',
          headers: { Origin: 'http://app.ransora.dev' },
        },
        {
          label: 'port mismatch',
          headers: { Origin: 'http://localhost:5174' },
        },
        {
          label: 'untrusted referer when origin missing',
          headers: { Referer: 'https://app.ransora.dev.attacker.example/login' },
        },
        {
          label: 'malformed referer',
          headers: { Referer: ':::bad-referer:::' },
        },
        {
          label: 'bad origin overrides valid referer',
          headers: {
            Origin: 'https://attacker.example',
            Referer: 'https://app.ransora.dev/dashboard',
          },
        },
      ];

      for (const testCase of rejectedHeadersList) {
        const res = await fetch(`${baseUrl}/api/auth/refresh`, {
          method: 'POST',
          headers: testCase.headers,
        });
        assert.equal(res.status, 403, `Expected 403 for case "${testCase.label}"`);
        const body = (await res.json()) as ApiErrorResponse;
        assert.equal(body.error.code, 'FORBIDDEN');
      }
    });
  });

  void it('enforces authRateLimiter / apiRateLimiter with 429 RATE_LIMITED while exempting GET /api/health', async () => {
    const { authRateLimiter, apiRateLimiter } = createRateLimiters({
      trustProxy: false,
      auth: { windowMs: 60_000, limit: 2 },
      api: { windowMs: 60_000, limit: 3 },
    });

    const app = express();
    app.set('trust proxy', false);
    app.get('/api/health', apiRateLimiter, (_req, res) => {
      res.status(200).json({ ok: true });
    });
    app.post('/api/auth/login', authRateLimiter, (_req, res) => {
      res.status(200).json({ loggedIn: true });
    });
    app.get('/api/projects', apiRateLimiter, (_req, res) => {
      res.status(200).json({ items: [] });
    });

    await withExpressServer(app, async (baseUrl) => {
      // Auth limiter triggers 429 on 3rd request even if attacker spoofs X-Forwarded-For
      const auth1 = await fetch(`${baseUrl}/api/auth/login`, {
        method: 'POST',
        headers: { 'X-Forwarded-For': '203.0.113.10' },
      });
      const auth2 = await fetch(`${baseUrl}/api/auth/login`, {
        method: 'POST',
        headers: { 'X-Forwarded-For': '203.0.113.11' },
      });
      const auth3 = await fetch(`${baseUrl}/api/auth/login`, {
        method: 'POST',
        headers: { 'X-Forwarded-For': '203.0.113.12' },
      });

      assert.equal(auth1.status, 200);
      assert.equal(auth2.status, 200);
      assert.equal(auth3.status, 429);
      const limitedBody = (await auth3.json()) as ApiErrorResponse;
      assert.equal(limitedBody.success, false);
      assert.equal(limitedBody.error.code, 'RATE_LIMITED');

      // API limiter blocks 4th request on /api/projects
      assert.equal((await fetch(`${baseUrl}/api/projects`)).status, 200);
      assert.equal((await fetch(`${baseUrl}/api/projects`)).status, 200);
      assert.equal((await fetch(`${baseUrl}/api/projects`)).status, 200);
      const api4 = await fetch(`${baseUrl}/api/projects`);
      assert.equal(api4.status, 429);
      assert.equal(((await api4.json()) as ApiErrorResponse).error.code, 'RATE_LIMITED');

      // /api/health remains exempt from rate limiting
      for (let i = 0; i < 5; i += 1) {
        const health = await fetch(`${baseUrl}/api/health`);
        assert.equal(health.status, 200);
      }
    });
  });

  void it('validates body, query, and multiple route params and handles JSON/413/async Express 5 errors safely', async () => {
    const app = express();
    app.use(express.json({ limit: '1kb' }));

    app.post('/validate-body', validateBody(validateRegisterInput), (_req, res) => {
      const payload = getValidatedBody(res);
      res.status(200).json({ payload });
    });

    app.get('/validate-query', validateQuery(validateAdminUsersQuery), (_req, res) => {
      const query = getValidatedQuery(res);
      res.status(200).json({ query });
    });

    app.patch(
      '/projects/:id/members/:userId',
      validateIntParam('id'),
      validateIntParam('userId'),
      (_req, res) => {
        const projectId = getValidatedParam(res, 'id');
        const userId = getValidatedParam(res, 'userId');
        res.status(200).json({ projectId, userId });
      },
    );

    app.get('/async-app-error', async () => {
      await Promise.resolve();
      throw new AppError(409, 'PROJECT_NAME_CONFLICT', 'Duplicate project name.');
    });

    app.get('/async-internal-crash', async () => {
      await Promise.resolve();
      throw new Error('SECRET_DB_PASSWORD leaked in stack');
    });

    app.use(notFoundHandler);
    app.use(createErrorHandler());

    await withExpressServer(app, async (baseUrl) => {
      // Body validation pass & fail
      const validBody = await fetch(`${baseUrl}/validate-body`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: '  Ada Lovelace ',
          email: 'ADA@Example.com',
          password: 'ValidPassword123',
        }),
      });
      assert.equal(validBody.status, 200);

      const invalidBody = await fetch(`${baseUrl}/validate-body`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: 'X', email: 'bad', password: '123' }),
      });
      assert.equal(invalidBody.status, 400);
      const invalidBodyJson = (await invalidBody.json()) as ApiErrorResponse;
      assert.equal(invalidBodyJson.error.code, 'VALIDATION_ERROR');
      assert.equal(invalidBodyJson.error.details?.length, 3);

      // Malformed JSON -> 400 INVALID_JSON
      const malformedJson = await fetch(`${baseUrl}/validate-body`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: '{ "name": ',
      });
      assert.equal(malformedJson.status, 400);
      assert.equal(
        ((await malformedJson.json()) as ApiErrorResponse).error.code,
        'INVALID_JSON',
      );

      // Payload too large -> 413 PAYLOAD_TOO_LARGE
      const oversized = await fetch(`${baseUrl}/validate-body`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ data: 'x'.repeat(2048) }),
      });
      assert.equal(oversized.status, 413);
      assert.equal(
        ((await oversized.json()) as ApiErrorResponse).error.code,
        'PAYLOAD_TOO_LARGE',
      );

      // Query validation pass & fail
      const validQuery = await fetch(
        `${baseUrl}/validate-query?role=admin&isActive=true`,
      );
      assert.equal(validQuery.status, 200);
      assert.deepEqual(await validQuery.json(), {
        query: { role: 'admin', isActive: true },
      });

      const invalidQuery = await fetch(`${baseUrl}/validate-query?role=owner`);
      assert.equal(invalidQuery.status, 400);
      assert.equal(
        ((await invalidQuery.json()) as ApiErrorResponse).error.code,
        'VALIDATION_ERROR',
      );

      // Multi-param validation pass & fail
      const validParams = await fetch(`${baseUrl}/projects/12/members/34`, {
        method: 'PATCH',
      });
      assert.equal(validParams.status, 200);
      assert.deepEqual(await validParams.json(), { projectId: 12, userId: 34 });

      const badSecondParam = await fetch(`${baseUrl}/projects/12/members/abc`, {
        method: 'PATCH',
      });
      assert.equal(badSecondParam.status, 400);
      assert.equal(
        ((await badSecondParam.json()) as ApiErrorResponse).error.code,
        'VALIDATION_ERROR',
      );

      // Express 5 async AppError forwarding
      const asyncErr = await fetch(`${baseUrl}/async-app-error`);
      assert.equal(asyncErr.status, 409);
      assert.equal(
        ((await asyncErr.json()) as ApiErrorResponse).error.code,
        'PROJECT_NAME_CONFLICT',
      );

      // Express 5 async unknown Error -> 500 without leaking secret message
      const crashRes = await fetch(`${baseUrl}/async-internal-crash`);
      assert.equal(crashRes.status, 500);
      const crashJson = (await crashRes.json()) as ApiErrorResponse;
      assert.equal(crashJson.error.code, 'INTERNAL_SERVER_ERROR');
      assert.equal(crashJson.error.message.includes('SECRET_DB_PASSWORD'), false);

      // 404 Not Found handler (without echoing query strings)
      const missingRes = await fetch(`${baseUrl}/no-such-route?secret=abc`);
      assert.equal(missingRes.status, 404);
      const missingJson = (await missingRes.json()) as ApiErrorResponse;
      assert.equal(missingJson.error.code, 'NOT_FOUND');
      assert.equal(missingJson.error.message.includes('secret=abc'), false);
    });
  });
});
