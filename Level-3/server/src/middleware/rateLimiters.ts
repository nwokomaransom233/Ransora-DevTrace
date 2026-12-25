import type { ApiErrorResponse } from '@ransora/shared';
import type { Request, Response } from 'express';
import {
  type ClientRateLimitInfo,
  ipKeyGenerator,
  type Options as ExpressRateLimitOptions,
  rateLimit,
  type RateLimitRequestHandler,
  type Store as ExpressRateLimitStore,
} from 'express-rate-limit';

export const DEFAULT_AUTH_RATE_WINDOW_MS = 15 * 60 * 1000;
export const DEFAULT_AUTH_RATE_LIMIT = 20;
export const DEFAULT_API_RATE_WINDOW_MS = 60 * 1000;
export const DEFAULT_API_RATE_LIMIT = 120;
export const DEFAULT_MAX_RATE_LIMIT_ENTRIES = 10_000;

export interface RateLimitTierConfig {
  readonly windowMs?: number;
  readonly limit?: number;
  readonly maxEntries?: number;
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

interface BoundedRateLimitEntry {
  totalHits: number;
  resetTimeMs: number;
}

export interface BoundedMemoryRateLimitStoreOptions {
  readonly prefix?: string;
  readonly maxEntries?: number;
  readonly windowMs?: number;
}

/**
 * Memory-bounded fixed-window `express-rate-limit` store capping tracked client
 * buckets (`maxEntries`, default 10,000 matching `socketRateLimiter`) with lazy
 * expired-entry pruning before oldest-entry eviction for constrained containers.
 */
export class BoundedMemoryRateLimitStore implements ExpressRateLimitStore {
  public readonly localKeys = true;
  public readonly prefix: string;
  private readonly maxEntries: number;
  private windowMs: number;
  private readonly entries = new Map<string, BoundedRateLimitEntry>();

  public constructor(options: BoundedMemoryRateLimitStoreOptions = {}) {
    this.prefix = options.prefix ?? 'rl:';
    this.maxEntries =
      typeof options.maxEntries === 'number' &&
      Number.isInteger(options.maxEntries) &&
      options.maxEntries >= 1
        ? options.maxEntries
        : DEFAULT_MAX_RATE_LIMIT_ENTRIES;
    this.windowMs =
      typeof options.windowMs === 'number' &&
      Number.isFinite(options.windowMs) &&
      options.windowMs >= 1
        ? Math.trunc(options.windowMs)
        : DEFAULT_API_RATE_WINDOW_MS;
  }

  public get size(): number {
    return this.entries.size;
  }

  public init(options: ExpressRateLimitOptions): void {
    if (Number.isFinite(options.windowMs) && options.windowMs >= 1) {
      this.windowMs = Math.trunc(options.windowMs);
    }
  }

  private pruneExpiredEntries(now: number): void {
    for (const [key, entry] of this.entries) {
      if (entry.resetTimeMs <= now) {
        this.entries.delete(key);
      }
    }
  }

  public get(key: string): ClientRateLimitInfo | undefined {
    const now = Date.now();
    const existing = this.entries.get(key);
    if (!existing) {
      return undefined;
    }
    if (existing.resetTimeMs <= now) {
      this.entries.delete(key);
      return undefined;
    }
    return {
      totalHits: existing.totalHits,
      resetTime: new Date(existing.resetTimeMs),
    };
  }

  public increment(key: string): ClientRateLimitInfo {
    const now = Date.now();
    const existing = this.entries.get(key);

    if (existing && existing.resetTimeMs > now) {
      existing.totalHits += 1;
      // Refresh insertion order so active clients are retained over stale ones
      this.entries.delete(key);
      this.entries.set(key, existing);
      return {
        totalHits: existing.totalHits,
        resetTime: new Date(existing.resetTimeMs),
      };
    }

    if (existing) {
      this.entries.delete(key);
    }

    if (this.entries.size >= this.maxEntries) {
      this.pruneExpiredEntries(now);
      if (this.entries.size >= this.maxEntries) {
        const oldestKey = this.entries.keys().next().value;
        if (oldestKey !== undefined) {
          this.entries.delete(oldestKey);
        }
      }
    }

    const resetTimeMs = now + this.windowMs;
    this.entries.set(key, { totalHits: 1, resetTimeMs });
    return {
      totalHits: 1,
      resetTime: new Date(resetTimeMs),
    };
  }

  public decrement(key: string): void {
    const now = Date.now();
    const existing = this.entries.get(key);
    if (!existing) {
      return;
    }
    if (existing.resetTimeMs <= now) {
      this.entries.delete(key);
      return;
    }
    existing.totalHits = Math.max(0, existing.totalHits - 1);
  }

  public resetKey(key: string): void {
    this.entries.delete(key);
  }

  public resetAll(): void {
    this.entries.clear();
  }

  public shutdown(): void {
    this.entries.clear();
  }
}

/**
 * Configures express-rate-limit protection tiers returning standard
 * `429 RATE_LIMITED` API envelopes.
 *
 * Uses `BoundedMemoryRateLimitStore` (10,000 tracked client keys per limiter)
 * for single-origin / single-process deployment. Multi-instance horizontal
 * scaling requires a shared external rate-limit store in future phases.
 */
export function createRateLimiters(
  options: CreateRateLimitersOptions = {},
): RateLimiters {
  const trustProxy = options.trustProxy ?? false;

  const authWindowMs = options.auth?.windowMs ?? DEFAULT_AUTH_RATE_WINDOW_MS;
  const authLimit = options.auth?.limit ?? DEFAULT_AUTH_RATE_LIMIT;
  const authMaxEntries = options.auth?.maxEntries ?? DEFAULT_MAX_RATE_LIMIT_ENTRIES;

  const apiWindowMs = options.api?.windowMs ?? DEFAULT_API_RATE_WINDOW_MS;
  const apiLimit = options.api?.limit ?? DEFAULT_API_RATE_LIMIT;
  const apiMaxEntries = options.api?.maxEntries ?? DEFAULT_MAX_RATE_LIMIT_ENTRIES;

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
    store: new BoundedMemoryRateLimitStore({
      prefix: 'auth:',
      maxEntries: authMaxEntries,
      windowMs: authWindowMs,
    }),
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
    store: new BoundedMemoryRateLimitStore({
      prefix: 'api:',
      maxEntries: apiMaxEntries,
      windowMs: apiWindowMs,
    }),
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
