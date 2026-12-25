import { randomUUID } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';

import type { RequestHandler } from 'express';
import { pinoHttp } from 'pino-http';

import type { AppLogger } from '../logging/logger.ts';

const SAFE_REQUEST_ID_PATTERN = /^[A-Za-z0-9._-]{8,64}$/;

function resolveSafeRequestId(req: IncomingMessage, res: ServerResponse): string {
  const headerValue = req.headers['x-request-id'];
  const candidate = Array.isArray(headerValue) ? headerValue[0] : headerValue;

  const requestId =
    typeof candidate === 'string' && SAFE_REQUEST_ID_PATTERN.test(candidate.trim())
      ? candidate.trim()
      : randomUUID();

  if (!res.headersSent) {
    res.setHeader('X-Request-Id', requestId);
  }

  return requestId;
}

/**
 * Structured HTTP access logging middleware powered by Pino with correlation IDs
 * and explicit omission of Authorization / Cookie headers.
 */
export function createRequestLoggerMiddleware(logger: AppLogger): RequestHandler {
  const middleware = pinoHttp({
    logger,
    genReqId: resolveSafeRequestId,
    customLogLevel: (_req, res, error) => {
      if (error || res.statusCode >= 500) {
        return 'error';
      }
      if (res.statusCode >= 400) {
        return 'warn';
      }
      return 'info';
    },
    serializers: {
      req: (
        req: IncomingMessage & {
          id?: unknown;
          ip?: unknown;
          remoteAddress?: unknown;
          raw?: IncomingMessage & { ip?: unknown };
        },
      ) => {
        // pino-http wraps `req` with pino-std-serializers by default, moving Express `req.ip`
        // and the raw socket onto `req.raw`.
        const rawReq = req.raw ?? req;
        const resolvedRemoteAddress =
          typeof rawReq.ip === 'string' && rawReq.ip.trim().length > 0
            ? rawReq.ip.trim()
            : typeof req.remoteAddress === 'string' && req.remoteAddress.trim().length > 0
              ? req.remoteAddress.trim()
              : rawReq.socket?.remoteAddress;

        return {
          id: req.id,
          method: req.method,
          url: req.url ? req.url.split('?')[0] : undefined,
          remoteAddress: resolvedRemoteAddress,
          userAgent: req.headers['user-agent'],
        };
      },
      res: (res: ServerResponse) => ({
        statusCode: res.statusCode,
      }),
    },
  });

  return (req, res, next) => {
    middleware(req, res, next);
  };
}
