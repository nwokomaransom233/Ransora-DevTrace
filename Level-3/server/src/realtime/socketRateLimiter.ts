import type { IncomingMessage } from 'node:http';

export const DEFAULT_SOCKET_HANDSHAKE_WINDOW_MS = 60_000;
export const DEFAULT_SOCKET_HANDSHAKE_MAX_ATTEMPTS = 40;
export const DEFAULT_SOCKET_EVENT_WINDOW_MS = 5_000;
export const DEFAULT_SOCKET_EVENT_MAX_COUNT = 25;

const MAX_TRACKED_IP_BUCKETS = 10_000;

export interface HandshakeRateLimiterOptions {
  readonly windowMs?: number;
  readonly maxAttempts?: number;
  readonly trustProxy?: boolean;
  readonly now?: () => number;
}

export interface RateCheckResult {
  readonly allowed: boolean;
  readonly remaining: number;
  readonly retryAfterMs: number;
}

export interface HandshakeRateLimiter {
  consume(req: IncomingMessage): RateCheckResult;
  reset(): void;
}

export interface SocketEventRateLimiter {
  consume(): RateCheckResult;
}

function normalizeRemoteAddress(rawAddress: string | undefined): string {
  const trimmed = (rawAddress ?? '').trim();
  if (!trimmed) {
    return 'unknown';
  }
  if (trimmed.startsWith('::ffff:')) {
    return trimmed.slice('::ffff:'.length);
  }
  return trimmed;
}

export function extractHandshakeClientIp(
  req: IncomingMessage,
  trustProxy: boolean,
): string {
  if (trustProxy) {
    const rawForwarded = req.headers['x-forwarded-for'];
    const headerStr = Array.isArray(rawForwarded) ? rawForwarded[0] : rawForwarded;
    if (typeof headerStr === 'string' && headerStr.trim().length > 0) {
      const firstHop = headerStr.split(',')[0];
      const normalized = normalizeRemoteAddress(firstHop);
      if (normalized !== 'unknown') {
        return normalized;
      }
    }
  }

  return normalizeRemoteAddress(req.socket?.remoteAddress);
}

/**
 * In-memory sliding-window handshake rate limiter protecting Engine.IO handshakes
 * against brute-force or flood attempts before JWT/PostgreSQL auth executes.
 * Suitable for single-instance deployment; multi-replica clusters require a
 * centralized shared store.
 */
export function createHandshakeRateLimiter(
  options: HandshakeRateLimiterOptions = {},
): HandshakeRateLimiter {
  const windowMs = options.windowMs ?? DEFAULT_SOCKET_HANDSHAKE_WINDOW_MS;
  const maxAttempts = options.maxAttempts ?? DEFAULT_SOCKET_HANDSHAKE_MAX_ATTEMPTS;
  const trustProxy = options.trustProxy ?? false;
  const now = options.now ?? (() => Date.now());

  if (!Number.isInteger(windowMs) || windowMs < 100) {
    throw new Error('HandshakeRateLimiter windowMs must be >= 100ms.');
  }
  if (!Number.isInteger(maxAttempts) || maxAttempts < 1) {
    throw new Error('HandshakeRateLimiter maxAttempts must be >= 1.');
  }

  const buckets = new Map<string, number[]>();

  function pruneExpiredBuckets(currentTimeMs: number): void {
    const cutoff = currentTimeMs - windowMs;
    for (const [key, timestamps] of buckets.entries()) {
      while (timestamps.length > 0 && (timestamps[0] ?? 0) <= cutoff) {
        timestamps.shift();
      }
      if (timestamps.length === 0) {
        buckets.delete(key);
      }
    }
  }

  return {
    consume(req: IncomingMessage): RateCheckResult {
      const currentTimeMs = now();
      const cutoff = currentTimeMs - windowMs;
      const clientIp = extractHandshakeClientIp(req, trustProxy);

      if (buckets.size >= MAX_TRACKED_IP_BUCKETS && !buckets.has(clientIp)) {
        pruneExpiredBuckets(currentTimeMs);
        if (buckets.size >= MAX_TRACKED_IP_BUCKETS) {
          const oldestKey = buckets.keys().next().value;
          if (oldestKey !== undefined) {
            buckets.delete(oldestKey);
          }
        }
      }

      const history = buckets.get(clientIp) ?? [];
      while (history.length > 0 && (history[0] ?? 0) <= cutoff) {
        history.shift();
      }

      if (history.length >= maxAttempts) {
        const oldestRelevant = history[0] ?? currentTimeMs;
        buckets.set(clientIp, history);
        return {
          allowed: false,
          remaining: 0,
          retryAfterMs: Math.max(1, oldestRelevant + windowMs - currentTimeMs),
        };
      }

      history.push(currentTimeMs);
      buckets.set(clientIp, history);
      return {
        allowed: true,
        remaining: Math.max(0, maxAttempts - history.length),
        retryAfterMs: 0,
      };
    },

    reset(): void {
      buckets.clear();
    },
  };
}

/**
 * Per-connection sliding-window event rate limiter protecting established
 * Socket.IO connections against incoming event flooding.
 */
export function createSocketEventRateLimiter(
  options: {
    readonly windowMs?: number;
    readonly maxEvents?: number;
    readonly now?: () => number;
  } = {},
): SocketEventRateLimiter {
  const windowMs = options.windowMs ?? DEFAULT_SOCKET_EVENT_WINDOW_MS;
  const maxEvents = options.maxEvents ?? DEFAULT_SOCKET_EVENT_MAX_COUNT;
  const now = options.now ?? (() => Date.now());

  if (!Number.isInteger(windowMs) || windowMs < 100) {
    throw new Error('SocketEventRateLimiter windowMs must be >= 100ms.');
  }
  if (!Number.isInteger(maxEvents) || maxEvents < 1) {
    throw new Error('SocketEventRateLimiter maxEvents must be >= 1.');
  }

  const timestamps: number[] = [];

  return {
    consume(): RateCheckResult {
      const currentTimeMs = now();
      const cutoff = currentTimeMs - windowMs;
      while (timestamps.length > 0 && (timestamps[0] ?? 0) <= cutoff) {
        timestamps.shift();
      }

      if (timestamps.length >= maxEvents) {
        const oldest = timestamps[0] ?? currentTimeMs;
        return {
          allowed: false,
          remaining: 0,
          retryAfterMs: Math.max(1, oldest + windowMs - currentTimeMs),
        };
      }

      timestamps.push(currentTimeMs);
      return {
        allowed: true,
        remaining: Math.max(0, maxEvents - timestamps.length),
        retryAfterMs: 0,
      };
    },
  };
}
