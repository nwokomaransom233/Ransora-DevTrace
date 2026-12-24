import type { Server } from 'node:http';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

import { createApp } from './app.ts';
import { checkDatabaseHealth, closePool, getPool } from './config/db.ts';
import { loadServerEnv } from './config/env.ts';
import { closePrismaClient, getPrismaClient } from './config/prisma.ts';

export async function startServer(): Promise<Server> {
  const env = loadServerEnv();
  const pool = getPool();

  const initialDbCheck = await checkDatabaseHealth(pool);
  if (!initialDbCheck.connected) {
    throw new Error(
      `Failed initial PostgreSQL connectivity check (${initialDbCheck.errorCode ?? 'UNKNOWN_ERROR'}). Verify PostgreSQL 17 is running on ${env.devDbTarget.host}:${env.devDbTarget.port}.`,
    );
  }

  const app = createApp({
    corsOrigins: env.corsOrigins,
    resolveQueryable: () => pool,
    resolvePrisma: getPrismaClient,
    getEnvironment: () => env.nodeEnv,
  });

  const httpServer = await new Promise<Server>((resolve, reject) => {
    const serverInstance = app.listen(env.port, () => {
      console.log(
        `[server] Ransora DevTrace API listening on http://localhost:${env.port}/api (${env.nodeEnv}, db="${initialDbCheck.databaseName ?? env.devDbTarget.databaseName}")`,
      );
      resolve(serverInstance);
    });
    serverInstance.once('error', reject);
  });

  let shuttingDown = false;

  const gracefulShutdown = async (signal: string): Promise<void> => {
    if (shuttingDown) {
      return;
    }
    shuttingDown = true;
    console.log(`[server] Received ${signal}. Closing HTTP server and PostgreSQL pool...`);

    await new Promise<void>((resolve) => {
      httpServer.close(() => {
        resolve();
      });
    });

    await closePrismaClient();
    await closePool();
    console.log('[server] Graceful shutdown complete.');
  };

  process.once('SIGINT', () => {
    void gracefulShutdown('SIGINT').finally(() => {
      process.exit(0);
    });
  });

  process.once('SIGTERM', () => {
    void gracefulShutdown('SIGTERM').finally(() => {
      process.exit(0);
    });
  });

  return httpServer;
}

const isExecutedDirectly =
  process.argv[1] !== undefined &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;

if (isExecutedDirectly) {
  startServer().catch(async (error: unknown) => {
    const message = error instanceof Error ? error.message : 'Unknown startup error.';
    console.error(`[server] Startup failed: ${message}`);
    await closePrismaClient();
    await closePool();
    process.exitCode = 1;
  });
}
