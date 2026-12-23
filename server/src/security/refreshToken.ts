import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

import type { CookieOptions, Request, Response } from 'express';

import { assertValidJwtSecret, type NodeEnvironment } from '../config/env.ts';

export const REFRESH_COOKIE_NAME = 'ransora_rt' as const;
export const REFRESH_COOKIE_PATH = '/api/auth' as const;
export const REFRESH_TOKEN_BYTES = 32;

const SHA256_HEX_PATTERN = /^[0-9a-f]{64}$/;

export interface RefreshCookieConfig {
  readonly nodeEnv: NodeEnvironment;
  readonly refreshExpiresDays: number;
}

/**
 * Generates a cryptographically strong opaque refresh token (32 CSPRNG bytes, base64url).
 */
export function generateOpaqueRefreshToken(): string {
  return randomBytes(REFRESH_TOKEN_BYTES).toString('base64url');
}

/**
 * Computes a 64-character lowercase hex HMAC-SHA256 digest matching PostgreSQL
 * `refresh_tokens.token_hash CHAR(64)` without storing raw refresh tokens.
 */
export function hashRefreshToken(rawToken: string, refreshSecret: string): string {
  if (typeof rawToken !== 'string' || rawToken.trim().length === 0) {
    throw new Error('Refresh token must be a non-empty string for hashing.');
  }

  const validatedSecret = assertValidJwtSecret(refreshSecret, 'JWT_REFRESH_SECRET');
  return createHmac('sha256', validatedSecret).update(rawToken, 'utf8').digest('hex');
}

/**
 * Constant-time comparison verifying whether a raw opaque refresh token matches
 * a persisted 64-hex HMAC-SHA256 digest.
 */
export function verifyRefreshTokenHash(
  rawToken: string,
  expectedDigestHex: string,
  refreshSecret: string,
): boolean {
  if (
    typeof rawToken !== 'string' ||
    rawToken.trim().length === 0 ||
    typeof expectedDigestHex !== 'string' ||
    !SHA256_HEX_PATTERN.test(expectedDigestHex)
  ) {
    return false;
  }

  const computedHex = hashRefreshToken(rawToken, refreshSecret);
  const computedBuffer = Buffer.from(computedHex, 'hex');
  const expectedBuffer = Buffer.from(expectedDigestHex, 'hex');

  if (computedBuffer.length === 0 || computedBuffer.length !== expectedBuffer.length) {
    return false;
  }

  return timingSafeEqual(computedBuffer, expectedBuffer);
}

/**
 * Builds HttpOnly, SameSite=Lax, /api/auth-scoped cookie attributes for setting `ransora_rt`.
 */
export function buildRefreshCookieOptions(config: RefreshCookieConfig): CookieOptions {
  if (!Number.isInteger(config.refreshExpiresDays) || config.refreshExpiresDays < 1) {
    throw new Error('refreshExpiresDays must be a positive integer.');
  }

  return {
    httpOnly: true,
    sameSite: 'lax',
    path: REFRESH_COOKIE_PATH,
    secure: config.nodeEnv === 'production',
    maxAge: config.refreshExpiresDays * 24 * 60 * 60 * 1000,
  };
}

/**
 * Builds matching attributes for clearing `ransora_rt` so browsers expire the exact cookie.
 */
export function buildClearRefreshCookieOptions(nodeEnv: NodeEnvironment): CookieOptions {
  return {
    httpOnly: true,
    sameSite: 'lax',
    path: REFRESH_COOKIE_PATH,
    secure: nodeEnv === 'production',
  };
}

export function setRefreshCookie(
  res: Response,
  rawToken: string,
  config: RefreshCookieConfig,
): void {
  res.cookie(REFRESH_COOKIE_NAME, rawToken, buildRefreshCookieOptions(config));
}

export function clearRefreshCookie(res: Response, nodeEnv: NodeEnvironment): void {
  res.clearCookie(REFRESH_COOKIE_NAME, buildClearRefreshCookieOptions(nodeEnv));
}

/**
 * Reads the raw refresh token strictly from the parsed `ransora_rt` HttpOnly cookie.
 */
export function extractRefreshTokenFromRequest(req: Request): string | null {
  const cookies: unknown = req.cookies;
  if (typeof cookies !== 'object' || cookies === null) {
    return null;
  }

  const candidate: unknown = (cookies as Record<string, unknown>)[REFRESH_COOKIE_NAME];
  if (typeof candidate !== 'string') {
    return null;
  }

  const trimmed = candidate.trim();
  return trimmed.length > 0 ? trimmed : null;
}
