import cors from 'cors';
import express, { type Express } from 'express';
import helmet from 'helmet';

import {
  checkDatabaseHealth,
  type DatabaseHealthCheckResult,
  getPool,
  type Queryable,
} from './config/db.ts';
import {
  createPrismaClientFromQueryable,
  getPrismaClient,
} from './config/prisma.ts';
import { createHealthController } from './controllers/healthController.ts';
import { createProjectController } from './controllers/projectController.ts';
import { createTaskController } from './controllers/taskController.ts';
import type { PrismaClient } from './generated/prisma/client.ts';
import { errorHandler } from './middleware/errorHandler.ts';
import { notFoundHandler } from './middleware/notFoundHandler.ts';
import {
  createProjectRepository,
  type ProjectRepository,
} from './repositories/projectRepository.ts';
import {
  createTaskRepository,
  type TaskRepository,
} from './repositories/taskRepository.ts';
import { createApiRouter } from './routes/index.ts';
import { createHealthService } from './services/healthService.ts';
import { createProjectService } from './services/projectService.ts';
import { createTaskService } from './services/taskService.ts';

export interface CreateAppOptions {
  readonly corsOrigins?: readonly string[];
  readonly resolveQueryable?: () => Queryable;
  readonly resolvePrisma?: () => PrismaClient;
  readonly checkDbHealth?: () => Promise<DatabaseHealthCheckResult>;
  readonly getEnvironment?: () => string;
  readonly projectRepository?: ProjectRepository;
  readonly taskRepository?: TaskRepository;
}

function parseCorsOriginsFromEnv(): readonly string[] {
  const raw = process.env.CORS_ORIGIN;
  if (!raw || raw.trim() === '') {
    return [];
  }
  return raw
    .split(',')
    .map((origin) => origin.trim())
    .filter((origin) => origin.length > 0);
}

/**
 * Builds and returns the configured Express 5 application without binding a TCP socket,
 * enabling ephemeral-port HTTP integration testing against PostgreSQL via Prisma ORM.
 */
export function createApp(options: CreateAppOptions = {}): Express {
  const app = express();

  const resolveQueryable = options.resolveQueryable ?? getPool;
  const corsOrigins = options.corsOrigins ?? parseCorsOriginsFromEnv();

  let cachedShimPrisma: PrismaClient | null = null;
  let cachedShimQueryable: Queryable | null = null;

  const resolvePrisma: () => PrismaClient =
    options.resolvePrisma ??
    (options.resolveQueryable
      ? () => {
          const current = resolveQueryable();
          if (cachedShimPrisma && cachedShimQueryable === current) {
            return cachedShimPrisma;
          }
          cachedShimQueryable = current;
          cachedShimPrisma = createPrismaClientFromQueryable(current);
          return cachedShimPrisma;
        }
      : getPrismaClient);

  app.use(helmet());
  app.use(
    cors({
      origin: corsOrigins.length > 0 ? [...corsOrigins] : true,
      methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
      allowedHeaders: ['Content-Type', 'Accept'],
    }),
  );
  app.use(express.json({ limit: '100kb' }));

  const projectRepository =
    options.projectRepository ?? createProjectRepository(resolvePrisma);
  const taskRepository =
    options.taskRepository ?? createTaskRepository(resolvePrisma);

  const healthService = createHealthService({
    checkDbHealth: options.checkDbHealth ?? (() => checkDatabaseHealth(resolveQueryable())),
    getEnvironment: options.getEnvironment,
  });
  const projectService = createProjectService(projectRepository);
  const taskService = createTaskService(taskRepository, projectRepository);

  const healthController = createHealthController(healthService);
  const projectController = createProjectController(projectService);
  const taskController = createTaskController(taskService);

  app.use(
    '/api',
    createApiRouter({
      healthController,
      projectController,
      taskController,
    }),
  );

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
