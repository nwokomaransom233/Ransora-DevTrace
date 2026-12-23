import http, { type Server } from 'node:http';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

import { createConfiguredApp, type CreateAppOptions } from './app.ts';
import { checkDatabaseHealth, getPool } from './config/db.ts';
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
  readonly checkDbHealth?: CreateAppOptions['checkDbHealth'];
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
  readonly registerSignalHandlers?: boolean;
}

export interface RunningServerHandle {
  readonly server: Server;
  readonly socketServer: ManagedSocketServer;
  readonly host: string;
  readonly port: number;
  readonly cleanupScheduler: TokenCleanupScheduler;
  readonly shutdown: (signal?: string) => Promise<void>;
}

/**
 * Boots the Level 3 Express HTTP + Socket.IO server with strict environment/secret
 * validation, PostgreSQL connectivity verification, background quiescent
 * refresh-token cleanup, and idempotent bounded graceful shutdown
 * (`cleanupScheduler -> Socket.IO close -> HTTP server close -> Prisma disconnect
 * -> pg.Pool close`).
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

  const resolvePrisma = options.resolvePrisma ?? getPrismaClient;
  const checkDbHealth = options.checkDbHealth ?? (() => checkDatabaseHealth(getPool()));
  const closeDatabase =
    options.closeDatabase ??
    (usingExternalDbLifecycle ? () => Promise.resolve() : shutdownDatabase);

  const initialDbHealth = await checkDbHealth();
  if (!initialDbHealth.connected) {
    logger.error(
      {
        errorCode: initialDbHealth.errorCode ?? 'DB_CONNECTION_ERROR',
      },
      'Initial PostgreSQL health probe failed during server startup.',
    );
    await closeDatabase();
    throw new Error(
      `Failed initial PostgreSQL connectivity check (${initialDbHealth.errorCode ?? 'DB_CONNECTION_ERROR'}).`,
    );
  }

  const container = createConfiguredApp({
    env,
    resolvePrisma,
    checkDbHealth,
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

  const cleanupScheduler = createTokenCleanupScheduler({
    refreshTokenRepository: container.refreshTokenRepository,
    logger,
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

  let shutdownPromise: Promise<void> | null = null;

  const removeSignalHandlers = (): void => {
    process.removeListener('SIGINT', onSigInt);
    process.removeListener('SIGTERM', onSigTerm);
  };

  const shutdown = (signal = 'MANUAL'): Promise<void> => {
    if (shutdownPromise !== null) {
      return shutdownPromise;
    }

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
