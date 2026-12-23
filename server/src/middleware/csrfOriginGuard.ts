import type { NextFunction, Request, RequestHandler, Response } from 'express';

import { EnvConfigurationError, type NodeEnvironment } from '../config/env.ts';
import { AppError } from '../errors/AppError.ts';

export interface CsrfOriginGuardOptions {
  readonly allowedOrigins: readonly string[];
}

/**
 * Parses a strict origin header (`http(s)://hostname[:port]`), rejecting paths,
 * credentials (`user:pass@`), `"null"`, queries, or fragments.
 */
export function parseStrictOriginHeader(rawOrigin: string): string | null {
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

/**
 * Parses a Referer header URL and returns only its canonical origin if valid HTTP(S).
 */
export function extractRefererOrigin(rawReferer: string): string | null {
  const trimmed = rawReferer.trim();
  if (trimmed.length === 0) {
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

  return parsed.origin;
}

/**
 * Resolves the explicit canonical CSRF allowlist from configured CORS origins
 * plus non-production localhost API origin when appropriate. Production relies
 * strictly on explicitly configured origins (never arbitrary reflected hosts).
 */
export function resolveCsrfAllowedOrigins(options: {
  readonly corsOrigins: readonly string[];
  readonly nodeEnv: NodeEnvironment;
  readonly port: number;
}): string[] {
  const normalized = new Set<string>();

  for (const origin of options.corsOrigins) {
    const parsed = parseStrictOriginHeader(origin);
    if (!parsed) {
      throw new EnvConfigurationError(
        `Invalid origin "${origin}" in CORS_ORIGIN configuration.`,
      );
    }
    normalized.add(parsed);
  }

  if (options.nodeEnv !== 'production') {
    normalized.add(`http://localhost:${options.port}`);
    normalized.add(`http://127.0.0.1:${options.port}`);
  }

  return [...normalized];
}

/**
 * Rejects cross-site or unverified state-changing cookie requests (such as
 * `/api/auth/refresh` and `/api/auth/logout`) when Origin/Referer is missing
 * or does not strictly match the configured origin allowlist.
 */
export function createCsrfOriginGuard(options: CsrfOriginGuardOptions): RequestHandler {
  const allowedOriginSet = new Set<string>();
  for (const entry of options.allowedOrigins) {
    const canonical = parseStrictOriginHeader(entry);
    if (!canonical) {
      throw new EnvConfigurationError(
        `Invalid allowed origin "${entry}" supplied to CSRF origin guard.`,
      );
    }
    allowedOriginSet.add(canonical);
  }

  return (req: Request, _res: Response, next: NextFunction): void => {
    const rawOrigin = req.get('origin');
    if (rawOrigin !== undefined) {
      const parsedOrigin = parseStrictOriginHeader(rawOrigin);
      if (!parsedOrigin || !allowedOriginSet.has(parsedOrigin)) {
        next(
          new AppError(
            403,
            'FORBIDDEN',
            'Untrusted request Origin for cookie-authenticated endpoint.',
          ),
        );
        return;
      }

      next();
      return;
    }

    const rawReferer = req.get('referer');
    if (rawReferer !== undefined) {
      const refererOrigin = extractRefererOrigin(rawReferer);
      if (!refererOrigin || !allowedOriginSet.has(refererOrigin)) {
        next(
          new AppError(
            403,
            'FORBIDDEN',
            'Untrusted request Referer for cookie-authenticated endpoint.',
          ),
        );
        return;
      }

      next();
      return;
    }

    next(
      new AppError(
        403,
        'FORBIDDEN',
        'Origin or Referer header is required for cookie-authenticated requests.',
      ),
    );
  };
}
