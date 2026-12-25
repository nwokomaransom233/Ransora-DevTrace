import http, { type Server } from 'node:http';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

import { createConfiguredApp, type CreateAppOptions } from './app.ts';
import {
  checkDatabaseHealth,
  type DatabaseHealthCheckResult,
  DEFAULT_STARTUP_HEALTH_CHECK_TIMEOUT_MS,
  getPool,
} from './config/db.ts';
import { loadServerEnv, requireAuthEnvSecrets } from './config/env.ts';
import { getPrismaClient, shutdownDatabase } from './config/prisma.ts';
import { type AppLogger, createAppLogger } from './logging/logger.ts';
import type { SocketRateLimitSettings } from './realtime/realtimeTypes.ts';
import { createSocketServer, type ManagedSocketServer } from './realtime/socketServer.ts';
import {
  createTokenCleanupScheduler,
  DEFAULT_TOKEN_CLEANUP_BATCH_SIZE,
  DEFAULT_TOKEN_CLEANUP_INTERVAL_MS,
  DEFAULT_TOKEN_CLEANUP_RETENTION_DAYS,
  type TokenCleanupScheduler,
} from './services/tokenCleanupScheduler.ts';

export const DEFAULT_SHUTDOWN_TIMEOUT_MS = 10_000;

export interface StartServerOptions {
  readonly envSource?: NodeJS.ProcessEnv;
  readonly listenPort?: number;
  readonly logger?: AppLogger;
  readonly resolvePrisma?: CreateAppOptions['resolvePrisma'];
  readonly checkDbHealth?: (options?: {
    readonly signal?: AbortSignal;
  }) => Promise<DatabaseHealthCheckResult>;
  readonly rateLimitOverrides?: CreateAppOptions['rateLimitOverrides'];
  readonly socketOptions?: {
    readonly pingIntervalMs?: number;
    readonly pingTimeoutMs?: number;
    readonly connectTimeoutMs?: number;
    readonly maxHttpBufferSize?: number;
    readonly maxEventPayloadBytes?: number;
    readonly revalidationIntervalMs?: number;
    readonly rateLimits?: SocketRateLimitSettings;
  };
  readonly closeDatabase?: () => Promise<void>;
  readonly shutdownTimeoutMs?: number;
  readonly cleanupIntervalMs?: number;
  readonly cleanupRetentionDays?: number;
  readonly cleanupBatchSize?: number;
  readonly startupDbProbeMaxAttempts?: number;
  readonly startupDbProbeRetryDelayMs?: number;
  readonly startupDbProbeShutdownGraceMs?: number;
  readonly registerSignalHandlers?: boolean;
}

export interface RunningServerHandle {
  readonly server: Server;
  readonly socketServer: ManagedSocketServer;
  readonly host: string;
  readonly port: number;
  readonly cleanupScheduler: TokenCleanupScheduler;
  readonly waitForStartupProbe: () => Promise<void>;
  readonly shutdown: (signal?: string) => Promise<void>;
}

/**
 * Boots the Level 3 Express HTTP + Socket.IO server with strict environment/secret
 * validation, non-fatal PostgreSQL warmup probing (serving degraded 503 readiness
 * if temporarily unavailable without crashing on cold starts), DB-gated expired
 * refresh-token cleanup, and idempotent bounded graceful shutdown (`abort startupProbe &
 * cancel retry -> cleanupScheduler -> Socket.IO close -> HTTP server close ->
 * waitForStartupProbeSettled -> Prisma disconnect -> pg.Pool close`).
 */
export async function startServer(
  options: StartServerOptions = {},
): Promise<RunningServerHandle> {
  const logger = options.logger ?? createAppLogger();
  const env = loadServerEnv(options.envSource ?? process.env, {
    requireAuthSecrets: true,
  });
  requireAuthEnvSecrets(env);

  const usingExternalDbLifecycle =
    options.resolvePrisma !== undefined || options.checkDbHealth !== undefined;

  const resolvePrisma = options.resolvePrisma ?? (() => getPrismaClient(env));
  const appCheckDbHealth =
    options.checkDbHealth ??
    ((probeOptions?: { readonly signal?: AbortSignal }) =>
      checkDatabaseHealth(getPool(env), probeOptions));
  const startupCheckDbHealth =
    options.checkDbHealth ??
    ((probeOptions?: { readonly signal?: AbortSignal }) =>
      checkDatabaseHealth(getPool(env), {
        timeoutMs: DEFAULT_STARTUP_HEALTH_CHECK_TIMEOUT_MS,
        ...(probeOptions?.signal ? { signal: probeOptions.signal } : {}),
      }));
  const closeDatabase =
    options.closeDatabase ??
    (usingExternalDbLifecycle ? () => Promise.resolve() : shutdownDatabase);

  const container = createConfiguredApp({
    env,
    resolvePrisma,
    checkDbHealth: appCheckDbHealth,
    logger,
    rateLimitOverrides: options.rateLimitOverrides,
  });

  const httpServer = http.createServer(container.app);
  const socketServer = createSocketServer({
    httpServer,
    allowedOrigins: container.allowedOrigins,
    accessTokenService: container.accessTokenService,
    userRepository: container.userRepository,
    logger,
    trustProxy: env.trustProxy,
    trustProxyHops: env.trustProxyHops,
    ...options.socketOptions,
  });
  container.attachRealtimePublisher(socketServer.publisher);

  const targetPort = options.listenPort ?? env.port;
  if (!Number.isInteger(targetPort) || targetPort < 0 || targetPort > 65535) {
    await socketServer.close();
    throw new Error('listenPort must be an integer between 0 and 65535.');
  }
  const shutdownTimeoutMs = Math.max(
    100,
    options.shutdownTimeoutMs ?? DEFAULT_SHUTDOWN_TIMEOUT_MS,
  );

  try {
    await new Promise<void>((resolve, reject) => {
      const onStartupError = (err: Error): void => {
        reject(err);
      };
      httpServer.once('error', onStartupError);
      httpServer.listen(targetPort, env.host, () => {
        httpServer.removeListener('error', onStartupError);
        resolve();
      });
    });
  } catch (error: unknown) {
    const errorName = error instanceof Error ? error.name : 'UnknownError';
    logger.error({ errorName }, 'HTTP server failed to bind listening socket.');
    await socketServer.close();
    await closeDatabase();
    throw error;
  }

  const boundAddress = httpServer.address();
  const actualHost =
    boundAddress && typeof boundAddress !== 'string' ? boundAddress.address : env.host;
  const actualPort =
    boundAddress && typeof boundAddress !== 'string' ? boundAddress.port : targetPort;

  let shutdownPromise: Promise<void> | null = null;
  let shuttingDown = false;
  const shutdownAbortController = new AbortController();

  const cleanupScheduler = createTokenCleanupScheduler({
    refreshTokenRepository: container.refreshTokenRepository,
    logger,
    checkDatabaseReady: async () => {
      if (shuttingDown) {
        return false;
      }
      const health = await appCheckDbHealth({
        signal: shutdownAbortController.signal,
      });
      return health.connected === true && health.schemaReady !== false;
    },
    intervalMs: options.cleanupIntervalMs ?? DEFAULT_TOKEN_CLEANUP_INTERVAL_MS,
    retentionDays: options.cleanupRetentionDays ?? DEFAULT_TOKEN_CLEANUP_RETENTION_DAYS,
    batchSize: options.cleanupBatchSize ?? DEFAULT_TOKEN_CLEANUP_BATCH_SIZE,
  });
  cleanupScheduler.start();

  logger.info(
    {
      host: actualHost,
      port: actualPort,
      nodeEnv: env.nodeEnv,
      cleanupIntervalMs: options.cleanupIntervalMs ?? DEFAULT_TOKEN_CLEANUP_INTERVAL_MS,
    },
    'Ransora DevTrace Level 3 HTTP server listening.',
  );

  let startupRetryTimer: ReturnType<typeof setTimeout> | null = null;
  let resolveStartupRetryWait: (() => void) | null = null;

  const cancelStartupRetryWait = (): void => {
    if (startupRetryTimer !== null) {
      clearTimeout(startupRetryTimer);
      startupRetryTimer = null;
    }
    if (resolveStartupRetryWait !== null) {
      const wake = resolveStartupRetryWait;
      resolveStartupRetryWait = null;
      wake();
    }
  };

  const waitWithShutdownAbort = (delayMs: number): Promise<void> =>
    new Promise<void>((resolve) => {
      if (shuttingDown || delayMs <= 0) {
        resolve();
        return;
      }
      resolveStartupRetryWait = resolve;
      startupRetryTimer = setTimeout(() => {
        startupRetryTimer = null;
        if (resolveStartupRetryWait === resolve) {
          resolveStartupRetryWait = null;
        }
        resolve();
      }, delayMs);
      startupRetryTimer.unref();
    });

  const maxStartupProbeAttempts = Math.max(
    1,
    Math.trunc(options.startupDbProbeMaxAttempts ?? 2),
  );
  const startupRetryDelayMs = Math.max(
    0,
    Math.trunc(options.startupDbProbeRetryDelayMs ?? 1_000),
  );

  const runStartupDbWarmupProbe = async (): Promise<void> => {
    for (let attempt = 1; attempt <= maxStartupProbeAttempts; attempt += 1) {
      if (shuttingDown) {
        return;
      }

      let health: DatabaseHealthCheckResult;
      try {
        health = await startupCheckDbHealth({
          signal: shutdownAbortController.signal,
        });
      } catch (error: unknown) {
        const errorName = error instanceof Error ? error.name : 'UnknownError';
        health = {
          connected: false,
          schemaReady: false,
          latencyMs: 0,
          errorCode: errorName,
        };
      }

      if (shuttingDown) {
        return;
      }

      if (health.connected && health.schemaReady !== false) {
        logger.info(
          {
            attempt,
            latencyMs: health.latencyMs,
          },
          'Initial PostgreSQL readiness probe succeeded.',
        );
        return;
      }

      if (health.connected && health.schemaReady === false) {
        logger.warn(
          {
            attempt,
            errorCode: health.errorCode ?? 'SCHEMA_NOT_READY',
          },
          'PostgreSQL connected cleanly, but required Level 3 schema/migrations (001..006) are incomplete; /api/health/ready will return 503 until migrations run.',
        );
        return;
      }

      if (attempt < maxStartupProbeAttempts) {
        logger.warn(
          {
            attempt,
            maxAttempts: maxStartupProbeAttempts,
            errorCode: health.errorCode ?? 'DB_CONNECTION_ERROR',
          },
          'Startup PostgreSQL warmup probe unavailable; retrying once before settling into degraded readiness.',
        );
        await waitWithShutdownAbort(startupRetryDelayMs);
      } else {
        logger.warn(
          {
            attempt,
            errorCode: health.errorCode ?? 'DB_CONNECTION_ERROR',
          },
          'PostgreSQL unavailable during startup warmup; HTTP server remains listening in degraded readiness mode with /api/health/ready returning 503.',
        );
      }
    }
  };

  const startupProbePromise = runStartupDbWarmupProbe().catch(() => undefined);

  const removeSignalHandlers = (): void => {
    process.removeListener('SIGINT', onSigInt);
    process.removeListener('SIGTERM', onSigTerm);
  };

  const probeShutdownGraceMs = Math.max(
    50,
    Math.min(options.startupDbProbeShutdownGraceMs ?? 1_000, shutdownTimeoutMs),
  );

  const waitForStartupProbeSettled = async (): Promise<void> => {
    let settled = false;
    let graceTimer: ReturnType<typeof setTimeout> | undefined;

    const monitoredProbe = startupProbePromise.then(
      () => {
        settled = true;
      },
      () => {
        settled = true;
      },
    );

    try {
      await Promise.race([
        monitoredProbe,
        new Promise<void>((resolve) => {
          // Keep timer referenced until cleared in `finally` so Node finishes
          // awaiting the bounded startup probe grace window and runs closeDatabase().
          graceTimer = setTimeout(resolve, probeShutdownGraceMs);
        }),
      ]);
    } finally {
      if (graceTimer !== undefined) {
        clearTimeout(graceTimer);
      }
    }

    if (!settled) {
      logger.warn(
        { probeShutdownGraceMs },
        'Startup database warmup probe did not settle within shutdown grace window; proceeding with database shutdown.',
      );
    }
  };

  const shutdown = (signal = 'MANUAL'): Promise<void> => {
    if (shutdownPromise !== null) {
      return shutdownPromise;
    }

    shuttingDown = true;
    shutdownAbortController.abort();
    cancelStartupRetryWait();

    shutdownPromise = (async () => {
      removeSignalHandlers();
      logger.info({ signal }, 'Initiating graceful HTTP server shutdown.');

      await cleanupScheduler.stop();

      if (typeof httpServer.closeIdleConnections === 'function') {
        httpServer.closeIdleConnections();
      }

      await new Promise<void>((resolve) => {
        let settled = false;

        const finishClose = (): void => {
          if (settled) {
            return;
          }
          settled = true;
          clearTimeout(forceCloseTimer);
          resolve();
        };

        const forceCloseTimer = setTimeout(() => {
          logger.warn(
            { shutdownTimeoutMs },
            'Graceful HTTP/Socket.IO shutdown timeout elapsed; forcing open sockets closed.',
          );
          if (typeof httpServer.closeAllConnections === 'function') {
            httpServer.closeAllConnections();
          }
          finishClose();
        }, shutdownTimeoutMs);
        forceCloseTimer.unref();

        void socketServer
          .close()
          .catch((error: unknown) => {
            const errorName = error instanceof Error ? error.name : 'UnknownError';
            logger.warn({ errorName }, 'Error closing Socket.IO server during shutdown.');
          })
          .finally(() => {
            if (!httpServer.listening) {
              finishClose();
              return;
            }
            httpServer.close(() => {
              finishClose();
            });
          });
      });

      await waitForStartupProbeSettled();
      await closeDatabase();
      logger.info({ signal }, 'Graceful HTTP server shutdown complete.');
    })();

    return shutdownPromise;
  };

  const onSigInt = (): void => {
    void shutdown('SIGINT')
      .then(() => {
        process.exitCode = 0;
      })
      .catch((error: unknown) => {
        const errorName = error instanceof Error ? error.name : 'UnknownError';
        logger.error({ errorName }, 'Error during SIGINT shutdown.');
        process.exitCode = 1;
      });
  };

  const onSigTerm = (): void => {
    void shutdown('SIGTERM')
      .then(() => {
        process.exitCode = 0;
      })
      .catch((error: unknown) => {
        const errorName = error instanceof Error ? error.name : 'UnknownError';
        logger.error({ errorName }, 'Error during SIGTERM shutdown.');
        process.exitCode = 1;
      });
  };

  if (options.registerSignalHandlers !== false) {
    process.once('SIGINT', onSigInt);
    process.once('SIGTERM', onSigTerm);
  }

  return {
    server: httpServer,
    socketServer,
    host: actualHost,
    port: actualPort,
    cleanupScheduler,
    waitForStartupProbe: () => startupProbePromise,
    shutdown,
  };
}

const isExecutedDirectly =
  process.argv[1] !== undefined &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;

if (isExecutedDirectly) {
  const bootLogger = createAppLogger();
  startServer({ logger: bootLogger }).catch(async (error: unknown) => {
    const safeMessage = error instanceof Error ? error.message : 'Unknown startup error.';
    bootLogger.error({ error: safeMessage }, 'Server startup aborted.');
    await shutdownDatabase();
    process.exitCode = 1;
  });
}
