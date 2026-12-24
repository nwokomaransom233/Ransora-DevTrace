import assert from 'node:assert/strict';
import http from 'node:http';
import { describe, it } from 'node:test';

import express from 'express';
import jwt from 'jsonwebtoken';

import {
  assertValidJwtSecret,
  EnvConfigurationError,
  loadServerEnv,
  requireAuthEnvSecrets,
} from '../../server/src/config/env.ts';
import { AppError } from '../../server/src/errors/AppError.ts';
import { createAccessTokenService } from '../../server/src/security/jwt.ts';
import {
  buildClearRefreshCookieOptions,
  buildRefreshCookieOptions,
  clearRefreshCookie,
  generateOpaqueRefreshToken,
  hashRefreshToken,
  REFRESH_COOKIE_NAME,
  REFRESH_COOKIE_PATH,
  setRefreshCookie,
  verifyRefreshTokenHash,
} from '../../server/src/security/refreshToken.ts';

const TEST_ACCESS_SECRET = 'test-access-secret-key-min-32-chars!!';
const TEST_REFRESH_SECRET = 'test-refresh-secret-key-min-32-chars!';

async function withTestServer<T>(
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
    throw new Error('Failed to resolve ephemeral port for HTTP test server.');
  }

  try {
    return await work(`http://127.0.0.1:${addr.port}`);
  } finally {
    await new Promise<void>((resolve, reject) => {
      server.close((err) => {
        if (err) {
          reject(err);
          return;
        }
        resolve();
      });
    });
  }
}

void describe('P3.3 Security — JWT Access Tokens, Opaque Refresh Tokens & Env Secret Enforcement', () => {
  void it('enforces strong distinct JWT secrets and parses access TTL strictly in env.ts', () => {
    const config = loadServerEnv(
      {
        NODE_ENV: 'test',
        DATABASE_URL: 'postgresql://u:p@localhost:5432/ransora_devtrace_l3',
        TEST_DATABASE_URL: 'postgresql://u:p@localhost:5432/ransora_devtrace_l3_test',
        JWT_ACCESS_SECRET: TEST_ACCESS_SECRET,
        JWT_REFRESH_SECRET: TEST_REFRESH_SECRET,
        JWT_ACCESS_EXPIRES_IN: '15m',
        JWT_REFRESH_EXPIRES_DAYS: '7',
      },
      { requireAuthSecrets: true },
    );

    assert.equal(config.jwt.accessExpiresIn, '15m');
    assert.equal(config.jwt.accessExpiresInSeconds, 900);

    const validated = requireAuthEnvSecrets(config);
    assert.equal(validated.accessSecret, TEST_ACCESS_SECRET);
    assert.equal(validated.refreshSecret, TEST_REFRESH_SECRET);

    assert.throws(
      () => assertValidJwtSecret('', 'JWT_ACCESS_SECRET'),
      EnvConfigurationError,
    );
    assert.throws(
      () => assertValidJwtSecret('short-secret', 'JWT_ACCESS_SECRET'),
      EnvConfigurationError,
    );
    assert.throws(
      () =>
        assertValidJwtSecret(
          'replace_with_min_32_char_random_access_secret',
          'JWT_ACCESS_SECRET',
        ),
      EnvConfigurationError,
    );

    assert.throws(
      () =>
        loadServerEnv({
          NODE_ENV: 'test',
          DATABASE_URL: 'postgresql://u:p@localhost:5432/ransora_devtrace_l3',
          TEST_DATABASE_URL: 'postgresql://u:p@localhost:5432/ransora_devtrace_l3_test',
          JWT_ACCESS_SECRET: TEST_ACCESS_SECRET,
          JWT_REFRESH_SECRET: TEST_REFRESH_SECRET,
          JWT_ACCESS_EXPIRES_IN: '0m',
        }),
      EnvConfigurationError,
    );

    assert.throws(
      () =>
        loadServerEnv({
          NODE_ENV: 'test',
          DATABASE_URL: 'postgresql://u:p@localhost:5432/ransora_devtrace_l3',
          TEST_DATABASE_URL: 'postgresql://u:p@localhost:5432/ransora_devtrace_l3_test',
          JWT_ACCESS_SECRET: TEST_ACCESS_SECRET,
          JWT_REFRESH_SECRET: TEST_REFRESH_SECRET,
          JWT_ACCESS_EXPIRES_IN: '48h',
        }),
      EnvConfigurationError,
    );
  });

  void it('signs and verifies HS256 JWT access tokens and rejects expired, tampered, wrong-alg, or malformed tokens', () => {
    assert.throws(
      () => createAccessTokenService({ accessSecret: 'too-short' }),
      EnvConfigurationError,
    );

    const tokenService = createAccessTokenService({
      accessSecret: TEST_ACCESS_SECRET,
      expiresInSeconds: 900,
    });

    const issued = tokenService.signAccessToken({ userId: 42, role: 'member' });
    assert.equal(issued.expiresInSeconds, 900);
    assert.ok(issued.jwtId.length > 0);

    const verified = tokenService.verifyAccessToken(issued.token);
    assert.equal(verified.userId, 42);
    assert.equal(verified.jwtId, issued.jwtId);
    assert.equal(verified.informationalRole, 'member');
    assert.equal(verified.expiresAt - verified.issuedAt, 900);

    // Expired token -> TOKEN_EXPIRED
    const expiredToken = jwt.sign(
      { role: 'member', type: 'access' },
      TEST_ACCESS_SECRET,
      {
        algorithm: 'HS256',
        subject: '42',
        jwtid: 'expired-jti-1',
        expiresIn: -5,
      },
    );
    assert.throws(
      () => tokenService.verifyAccessToken(expiredToken),
      (err: unknown) =>
        err instanceof AppError &&
        err.statusCode === 401 &&
        err.code === 'TOKEN_EXPIRED' &&
        !err.message.includes(TEST_ACCESS_SECRET),
    );

    // Invalid signature -> TOKEN_INVALID
    const wrongSignatureToken = jwt.sign(
      { role: 'admin', type: 'access' },
      'another-completely-different-secret-32chars!',
      {
        algorithm: 'HS256',
        subject: '42',
        jwtid: 'wrong-sig-1',
        expiresIn: 600,
      },
    );
    assert.throws(
      () => tokenService.verifyAccessToken(wrongSignatureToken),
      (err: unknown) =>
        err instanceof AppError && err.statusCode === 401 && err.code === 'TOKEN_INVALID',
    );

    // Wrong algorithm (HS384 or alg=none) -> TOKEN_INVALID
    const hs384Token = jwt.sign({ role: 'member', type: 'access' }, TEST_ACCESS_SECRET, {
      algorithm: 'HS384',
      subject: '42',
      jwtid: 'wrong-alg-1',
      expiresIn: 600,
    });
    assert.throws(
      () => tokenService.verifyAccessToken(hs384Token),
      (err: unknown) =>
        err instanceof AppError && err.statusCode === 401 && err.code === 'TOKEN_INVALID',
    );

    const headerNone = Buffer.from(JSON.stringify({ alg: 'none', typ: 'JWT' })).toString(
      'base64url',
    );
    const payloadNone = Buffer.from(
      JSON.stringify({ sub: '42', jti: 'n1', type: 'access', iat: 1, exp: 9999999999 }),
    ).toString('base64url');
    assert.throws(
      () => tokenService.verifyAccessToken(`${headerNone}.${payloadNone}.`),
      (err: unknown) =>
        err instanceof AppError && err.statusCode === 401 && err.code === 'TOKEN_INVALID',
    );

    // Wrong token type / non-positive sub / missing jti -> TOKEN_INVALID
    const wrongTypeToken = jwt.sign(
      { role: 'member', type: 'refresh' },
      TEST_ACCESS_SECRET,
      { algorithm: 'HS256', subject: '42', jwtid: 'bad-type', expiresIn: 600 },
    );
    assert.throws(
      () => tokenService.verifyAccessToken(wrongTypeToken),
      (err: unknown) =>
        err instanceof AppError && err.statusCode === 401 && err.code === 'TOKEN_INVALID',
    );

    const badSubjectToken = jwt.sign({ type: 'access' }, TEST_ACCESS_SECRET, {
      algorithm: 'HS256',
      subject: '0',
      jwtid: 'bad-sub',
      expiresIn: 600,
    });
    assert.throws(
      () => tokenService.verifyAccessToken(badSubjectToken),
      (err: unknown) =>
        err instanceof AppError && err.statusCode === 401 && err.code === 'TOKEN_INVALID',
    );

    const missingJtiToken = jwt.sign({ type: 'access' }, TEST_ACCESS_SECRET, {
      algorithm: 'HS256',
      subject: '42',
      expiresIn: 600,
    });
    assert.throws(
      () => tokenService.verifyAccessToken(missingJtiToken),
      (err: unknown) =>
        err instanceof AppError && err.statusCode === 401 && err.code === 'TOKEN_INVALID',
    );
  });

  void it('generates 32-byte base64url refresh tokens, HMAC-SHA256 digests matching CHAR(64), and constant-time checks', () => {
    const tokenA = generateOpaqueRefreshToken();
    const tokenB = generateOpaqueRefreshToken();

    assert.notEqual(tokenA, tokenB);
    assert.match(tokenA, /^[A-Za-z0-9_-]{43}$/);

    const digestA = hashRefreshToken(tokenA, TEST_REFRESH_SECRET);
    assert.match(digestA, /^[0-9a-f]{64}$/);
    assert.notEqual(digestA, tokenA);

    const digestAltSecret = hashRefreshToken(
      tokenA,
      'different-refresh-secret-minimum-32chars!',
    );
    assert.notEqual(digestA, digestAltSecret);

    assert.equal(verifyRefreshTokenHash(tokenA, digestA, TEST_REFRESH_SECRET), true);
    assert.equal(verifyRefreshTokenHash(tokenB, digestA, TEST_REFRESH_SECRET), false);
    assert.equal(verifyRefreshTokenHash(tokenA, 'bad-hex', TEST_REFRESH_SECRET), false);

    assert.throws(() => hashRefreshToken(tokenA, 'too-short'), EnvConfigurationError);
  });

  void it('configures secure HttpOnly, SameSite=Lax, Path=/api/auth cookie attributes for setting and clearing ransora_rt', async () => {
    const devOpts = buildRefreshCookieOptions({
      nodeEnv: 'development',
      refreshExpiresDays: 7,
    });
    assert.deepEqual(devOpts, {
      httpOnly: true,
      sameSite: 'lax',
      path: REFRESH_COOKIE_PATH,
      secure: false,
      maxAge: 7 * 24 * 60 * 60 * 1000,
    });

    const prodOpts = buildRefreshCookieOptions({
      nodeEnv: 'production',
      refreshExpiresDays: 14,
    });
    assert.equal(prodOpts.secure, true);
    assert.equal(prodOpts.httpOnly, true);
    assert.equal(prodOpts.sameSite, 'lax');
    assert.equal(prodOpts.path, '/api/auth');

    const clearOpts = buildClearRefreshCookieOptions('production');
    assert.deepEqual(clearOpts, {
      httpOnly: true,
      sameSite: 'lax',
      path: '/api/auth',
      secure: true,
    });

    // Verify Express Set-Cookie headers over real HTTP response
    const app = express();
    app.post('/api/auth/set', (_req, res) => {
      setRefreshCookie(res, 'sample-opaque-token', {
        nodeEnv: 'test',
        refreshExpiresDays: 7,
      });
      res.status(200).json({ ok: true });
    });
    app.post('/api/auth/clear', (_req, res) => {
      clearRefreshCookie(res, 'test');
      res.status(200).json({ ok: true });
    });

    await withTestServer(app, async (baseUrl) => {
      const setRes = await fetch(`${baseUrl}/api/auth/set`, { method: 'POST' });
      const setCookie = setRes.headers.getSetCookie()[0] ?? '';
      assert.match(setCookie, new RegExp(`^${REFRESH_COOKIE_NAME}=sample-opaque-token`));
      assert.match(setCookie, /Path=\/api\/auth/);
      assert.match(setCookie, /HttpOnly/);
      assert.match(setCookie, /SameSite=Lax/);

      const clearRes = await fetch(`${baseUrl}/api/auth/clear`, { method: 'POST' });
      const clearCookieHeader = clearRes.headers.getSetCookie()[0] ?? '';
      assert.match(clearCookieHeader, new RegExp(`^${REFRESH_COOKIE_NAME}=;`));
      assert.match(clearCookieHeader, /Path=\/api\/auth/);
      assert.match(clearCookieHeader, /HttpOnly/);
      assert.match(clearCookieHeader, /SameSite=Lax/);
    });
  });
});
