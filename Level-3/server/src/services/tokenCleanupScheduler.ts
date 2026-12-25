import type { AppLogger } from '../logging/logger.ts';
import type { RefreshTokenRepository } from '../repositories/refreshTokenRepository.ts';

export const DEFAULT_TOKEN_CLEANUP_INTERVAL_MS = 60 * 60 * 1000;
export const DEFAULT_TOKEN_CLEANUP_RETENTION_DAYS = 30;
export const DEFAULT_TOKEN_CLEANUP_BATCH_SIZE = 1000;

export interface TokenCleanupSchedulerDependencies {
  readonly refreshTokenRepository: Pick<
    RefreshTokenRepository,
    'cleanupQuiescentExpiredTokens'
  >;
  readonly logger: AppLogger;
  readonly checkDatabaseReady?: () => Promise<boolean>;
  readonly intervalMs?: number;
  readonly retentionDays?: number;
  readonly batchSize?: number;
}

export interface TokenCleanupScheduler {
  start(): void;
  stop(): Promise<void>;
  runOnce(): Promise<number | null>;
  isRunning(): boolean;
}

/**
 * Interval-based background retention cleaner for quiescent expired/revoked
 * refresh-token rows (`cleanupQuiescentExpiredTokens`).
 *
 * Guarantees at-most-once overlapping protection (`activeRunPromise`), structured
 * error logging without unhandled rejections, and deterministic teardown during
 * HTTP server shutdown before Prisma/pg.Pool disposal.
 *
 * Limitation: in-process timers are intended for single-instance deployment;
 * horizontally scaled deployments should run cleanup via a centralized worker
 * or coordinated database job to avoid redundant sweeps across replicas.
 */
export function createTokenCleanupScheduler(
  deps: TokenCleanupSchedulerDependencies,
): TokenCleanupScheduler {
  const intervalMs = deps.intervalMs ?? DEFAULT_TOKEN_CLEANUP_INTERVAL_MS;
  const retentionDays = deps.retentionDays ?? DEFAULT_TOKEN_CLEANUP_RETENTION_DAYS;
  const batchSize = deps.batchSize ?? DEFAULT_TOKEN_CLEANUP_BATCH_SIZE;

  if (!Number.isFinite(intervalMs) || intervalMs < 10) {
    throw new Error('TokenCleanupScheduler intervalMs must be at least 10ms.');
  }

  let timer: ReturnType<typeof setInterval> | null = null;
  let activeRunPromise: Promise<number | null> | null = null;
  let stopped = false;

  async function executeCleanupSweep(): Promise<number | null> {
    if (stopped) {
      return null;
    }

    try {
      if (deps.checkDatabaseReady) {
        const dbReady = await deps.checkDatabaseReady();
        if (stopped) {
          return null;
        }
        if (!dbReady) {
          deps.logger.warn(
            {
              retentionDays,
              batchSize,
            },
            'Skipping refresh-token cleanup sweep because PostgreSQL or required schema is not ready.',
          );
          return null;
        }
      }

      const deletedCount =
        await deps.refreshTokenRepository.cleanupQuiescentExpiredTokens(
          retentionDays,
          batchSize,
        );

      if (deletedCount > 0) {
        deps.logger.info(
          {
            deletedCount,
            retentionDays,
            batchSize,
          },
          'Cleaned up quiescent expired refresh tokens.',
        );
      }

      return deletedCount;
    } catch (error: unknown) {
      const errorName = error instanceof Error ? error.name : 'UnknownError';
      deps.logger.error(
        {
          errorName,
          retentionDays,
          batchSize,
        },
        'Background quiescent refresh-token cleanup sweep failed.',
      );
      return null;
    }
  }

  function runOnce(): Promise<number | null> {
    if (stopped || activeRunPromise !== null) {
      return Promise.resolve(null);
    }

    const currentRun = executeCleanupSweep().finally(() => {
      if (activeRunPromise === currentRun) {
        activeRunPromise = null;
      }
    });

    activeRunPromise = currentRun;
    return currentRun;
  }

  return {
    start(): void {
      if (stopped || timer !== null) {
        return;
      }

      timer = setInterval(() => {
        void runOnce();
      }, intervalMs);
      timer.unref();
    },

    async stop(): Promise<void> {
      stopped = true;
      if (timer !== null) {
        clearInterval(timer);
        timer = null;
      }

      if (activeRunPromise !== null) {
        await activeRunPromise;
      }
    },

    runOnce,

    isRunning(): boolean {
      return activeRunPromise !== null;
    },
  };
}
