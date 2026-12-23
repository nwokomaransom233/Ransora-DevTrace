import { EnvConfigurationError } from '../config/env.ts';
import { parseStrictOriginHeader } from '../middleware/csrfOriginGuard.ts';

export interface OriginValidationResult {
  readonly allowed: boolean;
  readonly origin?: string;
  readonly reason?: string;
}

/**
 * Normalizes and freezes a trusted canonical origin set (`http(s)://host[:port]`)
 * rejecting invalid, relative, wildcard, or credentialed allowlist entries at startup.
 */
export function buildAllowedOriginSet(
  allowedOrigins: readonly string[],
): ReadonlySet<string> {
  const originSet = new Set<string>();
  for (const candidate of allowedOrigins) {
    const canonical = parseStrictOriginHeader(candidate);
    if (!canonical) {
      throw new EnvConfigurationError(
        `Invalid allowed origin "${candidate}" supplied to Socket.IO origin validator.`,
      );
    }
    originSet.add(canonical);
  }
  return originSet;
}

/**
 * Validates incoming WebSocket/Engine.IO handshake `Origin` headers against the
 * explicit allowlist, rejecting missing, array-duplicated, `"null"`, malformed,
 * credentialed, or untrusted origins without relying solely on CORS response headers.
 */
export function validateSocketHandshakeOrigin(
  rawOriginHeader: string | string[] | undefined,
  allowedOriginSet: ReadonlySet<string>,
): OriginValidationResult {
  if (rawOriginHeader === undefined) {
    return {
      allowed: false,
      reason: 'Origin header is required for Socket.IO connections.',
    };
  }

  if (Array.isArray(rawOriginHeader)) {
    return {
      allowed: false,
      reason: 'Multiple Origin headers are not permitted.',
    };
  }

  const parsedOrigin = parseStrictOriginHeader(rawOriginHeader);
  if (!parsedOrigin) {
    return {
      allowed: false,
      reason: 'Malformed or null Origin header rejected.',
    };
  }

  if (!allowedOriginSet.has(parsedOrigin)) {
    return {
      allowed: false,
      reason: 'Origin is not in the trusted Socket.IO allowlist.',
    };
  }

  return {
    allowed: true,
    origin: parsedOrigin,
  };
}
