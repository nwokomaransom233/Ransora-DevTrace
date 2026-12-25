import { existsSync } from 'node:fs';
import path from 'node:path';

import cookieParser from 'cookie-parser';
import compression from 'compression';
import cors from 'cors';
import express, { type Express } from 'express';
import helmet from 'helmet';

import {
  checkDatabaseHealth,
  type DatabaseHealthCheckResult,
  getPool,
} from './config/db.ts';
import {
  EnvConfigurationError,
  loadServerEnv,
  requireAuthEnvSecrets,
  resolveWorkspaceRoot,
  type ServerEnvConfig,
} from './config/env.ts';
import { getPrismaClient } from './config/prisma.ts';
import { createAdminController } from './controllers/adminController.ts';
import { createAuthController } from './controllers/authController.ts';
import { createHealthController } from './controllers/healthController.ts';
import { createNotificationController } from './controllers/notificationController.ts';
import { createProjectController } from './controllers/projectController.ts';
import { createProjectMemberController } from './controllers/projectMemberController.ts';
import { createTaskController } from './controllers/taskController.ts';
import { createUserController } from './controllers/userController.ts';
import type { PrismaClient } from './generated/prisma/client.ts';
import { type AuditLogger, createAuditLogger } from './logging/auditLogger.ts';
import { type AppLogger, createAppLogger } from './logging/logger.ts';
import { createRequireAuth } from './middleware/authenticate.ts';
import {
  createCsrfOriginGuard,
  parseStrictOriginHeader,
  resolveCsrfAllowedOrigins,
} from './middleware/csrfOriginGuard.ts';
import { createErrorHandler } from './middleware/errorHandler.ts';
import { notFoundHandler } from './middleware/notFoundHandler.ts';
import {
  createRateLimiters,
  type CreateRateLimitersOptions,
} from './middleware/rateLimiters.ts';
import { createRequestLoggerMiddleware } from './middleware/requestLogger.ts';
import {
  createNotificationRepository,
  createProjectMemberRepository,
  createProjectRepository,
  createRefreshTokenRepository,
  createTaskRepository,
  createUserRepository,
  type RefreshTokenRepository,
  type UserRepository,
} from './repositories/index.ts';
import { createNoopRealtimePublisher } from './realtime/realtimePublisher.ts';
import type { RealtimePublisher } from './realtime/realtimeTypes.ts';
import { createApiRouter } from './routes/index.ts';
import { type AccessTokenService, createAccessTokenService } from './security/jwt.ts';
import { createAdminGovernanceService } from './services/adminGovernanceService.ts';
import { createAuthService } from './services/authService.ts';
import { createHealthService } from './services/healthService.ts';
import { createNotificationService } from './services/notificationService.ts';
import { createProjectMembershipService } from './services/projectMembershipService.ts';
import { createProjectOwnershipService } from './services/projectOwnershipService.ts';
import { createProjectService } from './services/projectService.ts';
import { createTaskService } from './services/taskService.ts';
import { createUserService } from './services/userService.ts';

export interface CreateAppOptions {
  readonly env?: ServerEnvConfig;
  readonly resolvePrisma?: () => PrismaClient;
  readonly checkDbHealth?: () => Promise<DatabaseHealthCheckResult>;
  readonly logger?: AppLogger;
  readonly rateLimitOverrides?: Omit<CreateRateLimitersOptions, 'trustProxy'>;
  readonly realtimePublisher?: RealtimePublisher;
  readonly clientDistDir?: string;
}

export interface ConfiguredAppContainer {
  readonly app: Express;
  readonly env: ServerEnvConfig;
  readonly logger: AppLogger;
  readonly auditLogger: AuditLogger;
  readonly allowedOrigins: readonly string[];
  readonly accessTokenService: AccessTokenService;
  readonly userRepository: UserRepository;
  readonly refreshTokenRepository: RefreshTokenRepository;
  readonly realtimePublisher: RealtimePublisher;
  attachRealtimePublisher(publisher: RealtimePublisher): void;
}

/**
 * Composes the full Level 3 Express 5 HTTP application, wiring security
 * middleware, compression, Pino HTTP logging, rate limiting, CSRF origin
 * enforcement, shared request validation, controllers, domain services,
 * Prisma repositories, and centralized JSON error handling without binding a port.
 *
 * Middleware ordering:
 * 1. `x-powered-by` disabled + `trust proxy` hop count (`1` when enabled so
 *    express-rate-limit uses verified proxy client IPs without permissive bypass)
 * 2. `helmet()` security headers
 * 3. `cors()` strict allowlist with `credentials: true` for HttpOnly refresh cookie
 * 4. `compression()` gzip/deflate response compression
 * 5. Pino HTTP access logging (`X-Request-Id`, stripped auth/cookie headers)
 * 6. Bounded JSON body parser (`100kb`) & `cookie-parser()`
 * 7. `/api` modular domain routers + `/api` JSON 404 boundary
 * 8. Static React frontend serving + SPA history fallback (when `SERVE_CLIENT=true`)
 * 9. `notFoundHandler` (`404 NOT_FOUND`)
 * 10. Centralized `errorHandler` (safe mapped domain errors; zero stack/SQL leaks)
 */
export function createConfiguredApp(
  options: CreateAppOptions = {},
): ConfiguredAppContainer {
  const env = options.env ?? loadServerEnv(process.env, { requireAuthSecrets: true });
  const authSecrets = requireAuthEnvSecrets(env);
  const logger = options.logger ?? createAppLogger();
  const auditLogger = createAuditLogger(logger);

  const resolvePrisma = options.resolvePrisma ?? getPrismaClient;
  const checkDbHealth = options.checkDbHealth ?? (() => checkDatabaseHealth(getPool()));

  const userRepository = createUserRepository(resolvePrisma);
  const refreshTokenRepository = createRefreshTokenRepository(resolvePrisma);
  const projectRepository = createProjectRepository(resolvePrisma);
  const projectMemberRepository = createProjectMemberRepository(resolvePrisma);
  const taskRepository = createTaskRepository(resolvePrisma);
  const notificationRepository = createNotificationRepository(resolvePrisma);

  const accessTokenService = createAccessTokenService({
    accessSecret: authSecrets.accessSecret,
    expiresInSeconds: authSecrets.accessExpiresInSeconds,
  });

  const authService = createAuthService({
    userRepository,
    refreshTokenRepository,
    accessTokenService,
    refreshSecret: authSecrets.refreshSecret,
    refreshExpiresDays: authSecrets.refreshExpiresDays,
    resolvePrisma,
    logger,
  });

  let attachedRealtimePublisher: RealtimePublisher =
    options.realtimePublisher ?? createNoopRealtimePublisher();

  const realtimePublisher: RealtimePublisher = {
    publishNotificationCreated: (notification) => {
      attachedRealtimePublisher.publishNotificationCreated(notification);
    },
    publishNotificationUpdated: (notification) => {
      attachedRealtimePublisher.publishNotificationUpdated(notification);
    },
    publishNotificationsReadAll: (recipientId, updatedCount) => {
      attachedRealtimePublisher.publishNotificationsReadAll(recipientId, updatedCount);
    },
    disconnectUserSockets: (userId, reason) =>
      attachedRealtimePublisher.disconnectUserSockets(userId, reason),
  };

  const adminGovernanceService = createAdminGovernanceService({
    userRepository,
    auditLogger,
    realtimePublisher,
  });

  const healthService = createHealthService({
    checkDbHealth,
  });

  const userService = createUserService({
    userRepository,
  });

  const projectService = createProjectService({
    projectRepository,
    projectMemberRepository,
    userRepository,
    resolvePrisma,
  });

  const projectMembershipService = createProjectMembershipService({
    projectRepository,
    projectMemberRepository,
    userRepository,
    notificationRepository,
    resolvePrisma,
    realtimePublisher,
  });

  const projectOwnershipService = createProjectOwnershipService({
    projectRepository,
    projectMemberRepository,
    userRepository,
    notificationRepository,
    resolvePrisma,
    realtimePublisher,
  });

  const taskService = createTaskService({
    taskRepository,
    projectRepository,
    projectMemberRepository,
    userRepository,
    notificationRepository,
    resolvePrisma,
    realtimePublisher,
  });

  const notificationService = createNotificationService({
    notificationRepository,
    userRepository,
    realtimePublisher,
  });

  const controllers = {
    healthController: createHealthController(healthService),
    authController: createAuthController({
      authService,
      nodeEnv: env.nodeEnv,
      refreshExpiresDays: authSecrets.refreshExpiresDays,
    }),
    userController: createUserController({ userService }),
    projectController: createProjectController({
      projectService,
      projectOwnershipService,
    }),
    projectMemberController: createProjectMemberController({
      projectMembershipService,
    }),
    taskController: createTaskController({ taskService }),
    notificationController: createNotificationController({ notificationService }),
    adminController: createAdminController({ adminGovernanceService }),
  };

  const requireAuth = createRequireAuth({
    accessTokenService,
    userRepository,
  });

  const { authRateLimiter, apiRateLimiter } = createRateLimiters({
    trustProxy: env.trustProxy,
    ...options.rateLimitOverrides,
  });

  const allowedOrigins = resolveCsrfAllowedOrigins({
    corsOrigins: env.corsOrigins,
    nodeEnv: env.nodeEnv,
    port: env.port,
  });
  const allowedOriginSet = new Set(allowedOrigins);

  const csrfOriginGuard = createCsrfOriginGuard({
    allowedOrigins,
  });

  const app = express();

  app.disable('x-powered-by');
  app.set('trust proxy', env.trustProxy ? env.trustProxyHops : false);

  app.use(helmet());
  app.use(
    cors({
      origin: (requestOrigin, callback) => {
        if (!requestOrigin) {
          callback(null, false);
          return;
        }
        const canonical = parseStrictOriginHeader(requestOrigin);
        if (canonical !== null && allowedOriginSet.has(canonical)) {
          callback(null, true);
          return;
        }
        callback(null, false);
      },
      credentials: true,
      methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
      allowedHeaders: ['Content-Type', 'Authorization', 'Accept', 'X-Request-Id'],
    }),
  );
  app.use(compression());
  app.use(createRequestLoggerMiddleware(logger));
  app.use(express.json({ limit: '100kb' }));
  app.use(cookieParser());

  app.use(
    '/api',
    createApiRouter({
      controllers,
      requireAuth,
      authRateLimiter,
      apiRateLimiter,
      csrfOriginGuard,
      auditLogger,
    }),
  );

  // Guard all /api routes from falling through into SPA HTML fallback when SERVE_CLIENT=true.
  app.use('/api', notFoundHandler);

  if (env.serveClient) {
    const clientDistDir = path.resolve(
      options.clientDistDir ?? path.join(resolveWorkspaceRoot(), 'client', 'dist'),
    );
    const indexHtmlPath = path.join(clientDistDir, 'index.html');

    if (!existsSync(indexHtmlPath)) {
      throw new EnvConfigurationError(
        `SERVE_CLIENT is enabled but compiled frontend entry point was not found at "${indexHtmlPath}". Build @ransora/client before starting in static-serving mode.`,
      );
    }

    const staticAssetMiddleware = express.static(clientDistDir, {
      index: false,
      dotfiles: 'ignore',
      fallthrough: true,
      setHeaders: (res, filePath) => {
        if (filePath.endsWith('.html')) {
          res.setHeader('Cache-Control', 'no-cache');
        } else if (filePath.includes(`${path.sep}assets${path.sep}`)) {
          res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
        }
      },
    });

    app.use((req, res, next) => {
      if (
        req.path === '/api' ||
        req.path.startsWith('/api/') ||
        req.path === '/socket.io' ||
        req.path.startsWith('/socket.io/')
      ) {
        next();
        return;
      }
      staticAssetMiddleware(req, res, next);
    });

    app.use((req, res, next) => {
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        next();
        return;
      }

      if (
        req.path === '/api' ||
        req.path.startsWith('/api/') ||
        req.path === '/socket.io' ||
        req.path.startsWith('/socket.io/') ||
        req.path === '/assets' ||
        req.path.startsWith('/assets/') ||
        /(^|\/)\./.test(req.path)
      ) {
        next();
        return;
      }

      res.setHeader('Cache-Control', 'no-cache');
      res.sendFile(indexHtmlPath, (err) => {
        if (err) {
          next(err);
        }
      });
    });
  }

  app.use(notFoundHandler);
  app.use(createErrorHandler({ logger }));

  return {
    app,
    env,
    logger,
    auditLogger,
    allowedOrigins,
    accessTokenService,
    userRepository,
    refreshTokenRepository,
    realtimePublisher,
    attachRealtimePublisher(nextPublisher: RealtimePublisher): void {
      attachedRealtimePublisher = nextPublisher;
    },
  };
}

/**
 * Returns the configured Express 5 application instance for runtime execution
 * or HTTP integration test harnesses.
 */
export function createApp(options: CreateAppOptions = {}): Express {
  return createConfiguredApp(options).app;
}
