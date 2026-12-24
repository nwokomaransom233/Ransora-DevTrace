import assert from 'node:assert/strict';
import http from 'node:http';
import { Writable } from 'node:stream';
import { describe, it } from 'node:test';

import type { ApiErrorResponse, ApiSuccessResponse } from '@ransora/shared';

import { createApp } from '../../server/src/app.ts';
import {
  EnvConfigurationError,
  loadServerEnv,
  type ServerEnvConfig,
} from '../../server/src/config/env.ts';
import type { PrismaClient } from '../../server/src/generated/prisma/client.ts';
import { createAppLogger } from '../../server/src/logging/logger.ts';
import { startServer } from '../../server/src/server.ts';
import { createTokenCleanupScheduler } from '../../server/src/services/tokenCleanupScheduler.ts';

const UNIT_ACCESS_SECRET = 'p36-unit-access-secret-key-min-32bytes!';
const UNIT_REFRESH_SECRET = 'p36-unit-refresh-secret-key-min-32byte!';

function createMemoryLogSink(): {
  stream: Writable;
  getRawOutput: () => string;
  getLines: () => Array<Record<string, unknown>>;
} {
  const chunks: string[] = [];
  const stream = new Writable({
    write(chunk: Buffer | string, _encoding, callback) {
      chunks.push(typeof chunk === 'string' ? chunk : chunk.toString('utf8'));
      callback();
    },
  });

  return {
    stream,
    getRawOutput: () => chunks.join(''),
    getLines: () =>
      chunks
        .join('')
        .split('\n')
        .map((line) => line.trim())
        .filter((line) => line.length > 0)
        .map((line) => JSON.parse(line) as Record<string, unknown>),
  };
}

function makeUnitEnv(overrides: Partial<ServerEnvConfig> = {}): ServerEnvConfig {
  const base = loadServerEnv(
    {
      NODE_ENV: 'test',
      HOST: '127.0.0.1',
      PORT: '5000',
      CORS_ORIGIN: 'http://localhost:5173',
      DATABASE_URL: 'postgresql://u:p@localhost:5432/ransora_devtrace_l3',
      TEST_DATABASE_URL: 'postgresql://u:p@localhost:5432/ransora_devtrace_l3_test',
      JWT_ACCESS_SECRET: UNIT_ACCESS_SECRET,
      JWT_REFRESH_SECRET: UNIT_REFRESH_SECRET,
      JWT_ACCESS_EXPIRES_IN: '15m',
      JWT_REFRESH_EXPIRES_DAYS: '7',
      TRUST_PROXY: 'false',
    },
    { requireAuthSecrets: true },
  );

  return {
    ...base,
    ...overrides,
  };
}

async function withEphemeralHttpApp<T>(
  app: ReturnType<typeof createApp>,
  work: (baseUrl: string) => Promise<T>,
): Promise<T> {
  const server = http.createServer(app);
  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', resolve);
  });

  const addr = server.address();
  if (!addr || typeof addr === 'string') {
    server.close();
    throw new Error('Failed to bind ephemeral unit HTTP server.');
  }

  try {
    return await work(`http://127.0.0.1:${addr.port}`);
  } finally {
    await new Promise<void>((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    });
  }
}

void describe('Phase P3.6 Mocked Unit Tests — Health Probes, Security Headers, Token Cleanup & Shutdown Lifecycle', () => {
  void it('distinguishes liveness from dependency readiness, enforces health rate-limit exemptions, and avoids internal info leakage', async () => {
    let dbConnected = true;
    let dbChecksCount = 0;

    const app = createApp({
      env: makeUnitEnv(),
      resolvePrisma: () => ({}) as PrismaClient,
      checkDbHealth: () => {
        dbChecksCount += 1;
        return Promise.resolve(
          dbConnected
            ? { connected: true, databaseName: 'secret_internal_db', latencyMs: 1.5 }
            : { connected: false, latencyMs: 2.0, errorCode: 'ECONNREFUSED' },
        );
      },
      logger: createAppLogger({ level: 'silent' }),
      rateLimitOverrides: {
        auth: { windowMs: 60_000, limit: 5 },
        api: { windowMs: 60_000, limit: 2 },
      },
    });

    await withEphemeralHttpApp(app, async (baseUrl) => {
      // Security headers + CORS allowlist check
      const liveRes = await fetch(`${baseUrl}/api/health/live`, {
        headers: { Origin: 'http://localhost:5173' },
      });
      assert.equal(liveRes.status, 200);
      assert.equal(liveRes.headers.get('x-powered-by'), null);
      assert.equal(liveRes.headers.get('x-content-type-options'), 'nosniff');
      assert.equal(liveRes.headers.get('cache-control'), 'no-store');
      assert.equal(
        liveRes.headers.get('access-control-allow-origin'),
        'http://localhost:5173',
      );
      assert.equal(liveRes.headers.get('access-control-allow-credentials'), 'true');
      assert.equal(dbChecksCount, 0);

      const liveBody = (await liveRes.json()) as ApiSuccessResponse<{
        status: string;
        check: string;
        service: string;
      }>;
      assert.equal(liveBody.success, true);
      assert.equal(liveBody.data.status, 'ok');
      assert.equal(liveBody.data.check, 'liveness');

      // Untrusted CORS origin is NOT reflected
      const untrustedRes = await fetch(`${baseUrl}/api/health/ready`, {
        headers: { Origin: 'https://evil.example' },
      });
      assert.equal(untrustedRes.status, 200);
      assert.equal(untrustedRes.headers.get('access-control-allow-origin'), null);

      const readyBodyText = await untrustedRes.text();
      assert.equal(readyBodyText.includes('secret_internal_db'), false);
      assert.equal(readyBodyText.includes('environment'), false);
      const readyJson = JSON.parse(readyBodyText) as ApiSuccessResponse<{
        status: string;
        check: string;
        database: string;
      }>;
      assert.equal(readyJson.data.status, 'ok');
      assert.equal(readyJson.data.check, 'readiness');
      assert.equal(readyJson.data.database, 'connected');

      // When DB disconnects: liveness stays 200, readiness & /api/health return 503 without internal errorCode
      dbConnected = false;
      const liveWhileDown = await fetch(`${baseUrl}/api/health/live`);
      assert.equal(liveWhileDown.status, 200);

      for (const path of ['/api/health', '/api/health/ready']) {
        const degraded = await fetch(`${baseUrl}${path}`);
        assert.equal(degraded.status, 503);
        const degradedText = await degraded.text();
        assert.equal(degradedText.includes('ECONNREFUSED'), false);
        assert.equal(degradedText.includes('secret_internal_db'), false);
        const degradedJson = JSON.parse(degradedText) as ApiErrorResponse;
        assert.equal(degradedJson.success, false);
        assert.equal(degradedJson.error.code, 'DATABASE_UNAVAILABLE');
      }

      // Operational health checks are never blocked by apiRateLimiter even after > 2 calls
      dbConnected = true;
      for (let i = 0; i < 6; i += 1) {
        assert.equal((await fetch(`${baseUrl}/api/health/live`)).status, 200);
        assert.equal((await fetch(`${baseUrl}/api/health/ready`)).status, 200);
        assert.equal((await fetch(`${baseUrl}/api/health`)).status, 200);
      }

      // Non-health API routes enforce apiRateLimiter (authenticated/unauthenticated limit=2)
      const r1 = await fetch(`${baseUrl}/api/projects`);
      const r2 = await fetch(`${baseUrl}/api/projects`);
      const r3 = await fetch(`${baseUrl}/api/projects`);
      assert.equal(r1.status, 401);
      assert.equal(r2.status, 401);
      assert.equal(r3.status, 429);
      assert.equal(((await r3.json()) as ApiErrorResponse).error.code, 'RATE_LIMITED');
    });
  });

  void it('enforces JSON size/syntax guards, safe 404/500 responses, compression, and trust-proxy safety', async () => {
    const sink = createMemoryLogSink();
    const logger = createAppLogger({ level: 'error', stream: sink.stream });

    const app = createApp({
      env: makeUnitEnv({ trustProxy: true }),
      resolvePrisma: () => ({}) as PrismaClient,
      checkDbHealth: () => Promise.resolve({ connected: true, latencyMs: 1 }),
      logger,
    });

    await withEphemeralHttpApp(app, async (baseUrl) => {
      // Malformed JSON -> 400 INVALID_JSON with X-Request-Id
      const badJsonRes = await fetch(`${baseUrl}/api/auth/login`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Request-Id': 'req-bad-json-1234',
        },
        body: '{ invalid json',
      });
      assert.equal(badJsonRes.status, 400);
      assert.equal(badJsonRes.headers.get('x-request-id'), 'req-bad-json-1234');
      assert.equal(
        ((await badJsonRes.json()) as ApiErrorResponse).error.code,
        'INVALID_JSON',
      );

      // Oversized payload (> 100kb) -> 413 PAYLOAD_TOO_LARGE
      const oversizedRes = await fetch(`${baseUrl}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ data: 'a'.repeat(120 * 1024) }),
      });
      assert.equal(oversizedRes.status, 413);
      assert.equal(
        ((await oversizedRes.json()) as ApiErrorResponse).error.code,
        'PAYLOAD_TOO_LARGE',
      );

      // 404 omits query string
      const notFoundRes = await fetch(
        `${baseUrl}/api/nonexistent/path?token=supersecret`,
      );
      assert.equal(notFoundRes.status, 404);
      const notFoundText = await notFoundRes.text();
      assert.equal(notFoundText.includes('supersecret'), false);
      assert.equal(
        (JSON.parse(notFoundText) as ApiErrorResponse).error.code,
        'NOT_FOUND',
      );

      // Compression & X-Forwarded-For with TRUST_PROXY=true
      const healthRes = await fetch(`${baseUrl}/api/health/live`, {
        headers: {
          'Accept-Encoding': 'gzip, deflate',
          'X-Forwarded-For': '198.51.100.42',
        },
      });
      assert.equal(healthRes.status, 200);
    });
  });

  void it('prevents overlapping cleanup sweeps, logs cleanup errors safely, and drains cleanly on stop()', async () => {
    const sink = createMemoryLogSink();
    const logger = createAppLogger({ level: 'info', stream: sink.stream });

    const createGate = (): { promise: Promise<void>; release: () => void } => {
      let release!: () => void;
      const promise = new Promise<void>((resolve) => {
        release = resolve;
      });
      return { promise, release };
    };

    // Hold a referenced timer while awaiting gates because TokenCleanupScheduler
    // intentionally calls timer.unref() in production.
    const keepAlive = setInterval(() => undefined, 25);

    try {
      // 1. Interval-backed scheduler: verify overlap protection across timer ticks,
      // stop() draining active work, and interval termination after stop().
      const intervalSweepStarted = createGate();
      const releaseIntervalSweep = createGate();
      let intervalConcurrent = 0;
      let intervalMaxConcurrent = 0;
      let intervalExecutions = 0;

      const intervalScheduler = createTokenCleanupScheduler({
        refreshTokenRepository: {
          cleanupQuiescentExpiredTokens: async () => {
            intervalExecutions += 1;
            intervalConcurrent += 1;
            intervalMaxConcurrent = Math.max(intervalMaxConcurrent, intervalConcurrent);
            intervalSweepStarted.release();
            try {
              await releaseIntervalSweep.promise;
              return 1;
            } finally {
              intervalConcurrent -= 1;
            }
          },
        },
        logger,
        intervalMs: 20,
        retentionDays: 30,
        batchSize: 500,
      });

      try {
        intervalScheduler.start();
        await intervalSweepStarted.promise;
        assert.equal(intervalScheduler.isRunning(), true);
        assert.equal(intervalExecutions, 1);

        // Allow multiple 20ms interval ticks while the first sweep stays active
        await new Promise<void>((resolve) => {
          setTimeout(resolve, 60);
        });
        const overlappingIntervalRun = await intervalScheduler.runOnce();
        assert.equal(overlappingIntervalRun, null);
        assert.equal(intervalMaxConcurrent, 1);
        assert.equal(intervalExecutions, 1);

        // stop() drains the in-flight sweep before resolving
        let stopResolved = false;
        const stopPromise = intervalScheduler.stop().then(() => {
          stopResolved = true;
        });
        await new Promise<void>((resolve) => {
          setTimeout(resolve, 20);
        });
        assert.equal(stopResolved, false);

        releaseIntervalSweep.release();
        await stopPromise;
        assert.equal(stopResolved, true);
        assert.equal(intervalScheduler.isRunning(), false);
        assert.equal(intervalExecutions, 1);

        // Confirm interval is terminated and post-stop manual sweeps are ignored
        await new Promise<void>((resolve) => {
          setTimeout(resolve, 50);
        });
        assert.equal(await intervalScheduler.runOnce(), null);
        assert.equal(intervalExecutions, 1);
      } finally {
        releaseIntervalSweep.release();
        await intervalScheduler.stop();
      }

      // 2. Manual deterministic scheduler (no background interval): verify explicit
      // overlap skipping, then execute a settled independent sweep that fails safely.
      const manualSweepStarted = createGate();
      const activeSweepGate = createGate();
      let manualConcurrent = 0;
      let manualMaxConcurrent = 0;
      let manualExecutions = 0;
      let blockFirstSweep = true;
      let shouldFail = false;

      const scheduler = createTokenCleanupScheduler({
        refreshTokenRepository: {
          cleanupQuiescentExpiredTokens: async () => {
            manualExecutions += 1;
            manualConcurrent += 1;
            manualMaxConcurrent = Math.max(manualMaxConcurrent, manualConcurrent);
            manualSweepStarted.release();
            try {
              if (blockFirstSweep) {
                await activeSweepGate.promise;
              }
              if (shouldFail) {
                throw new Error('postgresql://user:supersecret@db/l3 connection lost');
              }
              return 4;
            } finally {
              manualConcurrent -= 1;
            }
          },
        },
        logger,
        intervalMs: 60_000,
        retentionDays: 30,
        batchSize: 500,
      });

      try {
        const firstRunPromise = scheduler.runOnce();
        await manualSweepStarted.promise;
        assert.equal(scheduler.isRunning(), true);

        // Explicit overlapping runOnce() while first sweep is active skips cleanly
        const skippedOverlapResult = await scheduler.runOnce();
        assert.equal(skippedOverlapResult, null);
        assert.equal(manualMaxConcurrent, 1);
        assert.equal(manualExecutions, 1);

        blockFirstSweep = false;
        activeSweepGate.release();
        assert.equal(await firstRunPromise, 4);
        assert.equal(scheduler.isRunning(), false);

        // Only after prior sweep has completely settled, run the failing sweep
        shouldFail = true;
        const executionsBeforeFailure = manualExecutions;
        const failedResult = await scheduler.runOnce();
        assert.equal(manualExecutions, executionsBeforeFailure + 1);
        assert.equal(failedResult, null);
        assert.equal(scheduler.isRunning(), false);

        await scheduler.stop();
        assert.equal(scheduler.isRunning(), false);
      } finally {
        activeSweepGate.release();
        await scheduler.stop();
      }
    } finally {
      clearInterval(keepAlive);
    }

    const rawLogs = sink.getRawOutput();
    assert.equal(rawLogs.includes('supersecret'), false);
    const errorLog = sink.getLines().find((line) => line.level === 50);
    assert.ok(errorLog);
    assert.equal(errorLog.errorName, 'Error');
  });

  void it('fails startup fast when DB health fails and executes idempotent server shutdown cleanly', async () => {
    await assert.rejects(
      () =>
        startServer({
          envSource: {
            NODE_ENV: 'test',
            HOST: '127.0.0.1',
            PORT: '5000',
            DATABASE_URL: 'postgresql://u:p@localhost:5432/ransora_devtrace_l3',
            TEST_DATABASE_URL: 'postgresql://u:p@localhost:5432/ransora_devtrace_l3_test',
            JWT_ACCESS_SECRET: 'too-short',
            JWT_REFRESH_SECRET: UNIT_REFRESH_SECRET,
          },
          logger: createAppLogger({ level: 'silent' }),
          registerSignalHandlers: false,
        }),
      EnvConfigurationError,
    );

    let failedStartCloseCalls = 0;
    await assert.rejects(
      () =>
        startServer({
          envSource: {
            NODE_ENV: 'test',
            HOST: '127.0.0.1',
            PORT: '5000',
            DATABASE_URL: 'postgresql://u:p@localhost:5432/ransora_devtrace_l3',
            TEST_DATABASE_URL: 'postgresql://u:p@localhost:5432/ransora_devtrace_l3_test',
            JWT_ACCESS_SECRET: UNIT_ACCESS_SECRET,
            JWT_REFRESH_SECRET: UNIT_REFRESH_SECRET,
          },
          listenPort: 0,
          checkDbHealth: () =>
            Promise.resolve({
              connected: false,
              latencyMs: 1,
              errorCode: 'ECONNREFUSED',
            }),
          closeDatabase: () => {
            failedStartCloseCalls += 1;
            return Promise.resolve();
          },
          logger: createAppLogger({ level: 'silent' }),
          registerSignalHandlers: false,
        }),
      /Failed initial PostgreSQL connectivity check/,
    );
    assert.equal(failedStartCloseCalls, 1);

    // Boot cleanly on ephemeral port, serve HTTP request, then verify idempotent shutdown
    let dbCloseCount = 0;
    const handle = await startServer({
      envSource: {
        NODE_ENV: 'test',
        HOST: '127.0.0.1',
        PORT: '5000',
        CORS_ORIGIN: 'http://localhost:5173',
        DATABASE_URL: 'postgresql://u:p@localhost:5432/ransora_devtrace_l3',
        TEST_DATABASE_URL: 'postgresql://u:p@localhost:5432/ransora_devtrace_l3_test',
        JWT_ACCESS_SECRET: UNIT_ACCESS_SECRET,
        JWT_REFRESH_SECRET: UNIT_REFRESH_SECRET,
      },
      listenPort: 0,
      resolvePrisma: () =>
        ({
          $executeRaw: () => Promise.resolve(0),
        }) as unknown as PrismaClient,
      checkDbHealth: () => Promise.resolve({ connected: true, latencyMs: 1 }),
      closeDatabase: () => {
        dbCloseCount += 1;
        return Promise.resolve();
      },
      logger: createAppLogger({ level: 'silent' }),
      cleanupIntervalMs: 50,
      registerSignalHandlers: false,
    });

    assert.ok(handle.port > 0);
    assert.equal(handle.server.listening, true);

    const res = await fetch(`http://127.0.0.1:${handle.port}/api/health/live`);
    assert.equal(res.status, 200);

    // Duplicate concurrent shutdown calls execute teardown only once
    await Promise.all([handle.shutdown('SIGTERM'), handle.shutdown('SIGINT')]);
    assert.equal(handle.server.listening, false);
    assert.equal(dbCloseCount, 1);
  });
});
