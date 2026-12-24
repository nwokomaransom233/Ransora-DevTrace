import type { ApiErrorResponse } from '@ransora/shared';
import type { Request, Response } from 'express';
import {
  ipKeyGenerator,
  rateLimit,
  type RateLimitRequestHandler,
} from 'express-rate-limit';

export const DEFAULT_AUTH_RATE_WINDOW_MS = 15 * 60 * 1000;
export const DEFAULT_AUTH_RATE_LIMIT = 20;
export const DEFAULT_API_RATE_WINDOW_MS = 60 * 1000;
export const DEFAULT_API_RATE_LIMIT = 120;

export interface RateLimitTierConfig {
  readonly windowMs?: number;
  readonly limit?: number;
}

export interface CreateRateLimitersOptions {
  readonly trustProxy?: boolean;
  readonly auth?: RateLimitTierConfig;
  readonly api?: RateLimitTierConfig;
}

export interface RateLimiters {
  readonly authRateLimiter: RateLimitRequestHandler;
  readonly apiRateLimiter: RateLimitRequestHandler;
}

function sendRateLimitedEnvelope(
  _req: Request,
  res: Response<ApiErrorResponse>,
  message: string,
): void {
  res.status(429).json({
    success: false,
    error: {
      code: 'RATE_LIMITED',
      message,
    },
  });
}

function normalizeClientKey(req: Request): string {
  const clientIp = req.ip ?? req.socket?.remoteAddress ?? '127.0.0.1';
  return ipKeyGenerator(clientIp);
}

function isHealthCheckRequest(req: Request): boolean {
  if (req.method !== 'GET') {
    return false;
  }
  const cleanOriginalPath = (req.originalUrl ?? '').split('?')[0];
  return (
    req.path === '/health' ||
    req.path === '/health/live' ||
    req.path === '/health/ready' ||
    cleanOriginalPath === '/api/health' ||
    cleanOriginalPath === '/api/health/live' ||
    cleanOriginalPath === '/api/health/ready'
  );
}

/**
 * Configures express-rate-limit protection tiers returning standard
 * `429 RATE_LIMITED` API envelopes.
 *
 * Uses built-in in-memory storage (MemoryStore), appropriate for single-origin /
 * single-process deployment. Multi-instance horizontal scaling requires a shared
 * external rate-limit store in future infrastructure phases.
 */
export function createRateLimiters(
  options: CreateRateLimitersOptions = {},
): RateLimiters {
  const trustProxy = options.trustProxy ?? false;

  const authWindowMs = options.auth?.windowMs ?? DEFAULT_AUTH_RATE_WINDOW_MS;
  const authLimit = options.auth?.limit ?? DEFAULT_AUTH_RATE_LIMIT;

  const apiWindowMs = options.api?.windowMs ?? DEFAULT_API_RATE_WINDOW_MS;
  const apiLimit = options.api?.limit ?? DEFAULT_API_RATE_LIMIT;

  // When TRUST_PROXY=false, Express already ignores X-Forwarded-For (`req.ip` comes
  // from the TCP socket). Setting xForwardedForHeader validation to `trustProxy`
  // keeps permissive `trust proxy: true` flagged while preventing false errors on
  // spoofed client headers when proxy trust is intentionally disabled.
  const validateOptions = {
    trustProxy: true,
    xForwardedForHeader: trustProxy,
  };

  const authRateLimiter = rateLimit({
    windowMs: authWindowMs,
    limit: authLimit,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    keyGenerator: normalizeClientKey,
    validate: validateOptions,
    handler: (req, res) => {
      sendRateLimitedEnvelope(
        req,
        res as Response<ApiErrorResponse>,
        'Too many authentication attempts. Please try again later.',
      );
    },
  });

  const apiRateLimiter = rateLimit({
    windowMs: apiWindowMs,
    limit: apiLimit,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    keyGenerator: normalizeClientKey,
    validate: validateOptions,
    skip: isHealthCheckRequest,
    handler: (req, res) => {
      sendRateLimitedEnvelope(
        req,
        res as Response<ApiErrorResponse>,
        'Too many API requests. Please slow down and try again shortly.',
      );
    },
  });

  return {
    authRateLimiter,
    apiRateLimiter,
  };
}
