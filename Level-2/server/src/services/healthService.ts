import type { HealthStatusPayload } from '@ransora/shared';

import { checkDatabaseHealth, type DatabaseHealthCheckResult } from '../config/db.ts';
import { AppError } from '../errors/AppError.ts';

export interface HealthServiceDependencies {
  checkDbHealth?: () => Promise<DatabaseHealthCheckResult>;
  getEnvironment?: () => string;
}

export interface HealthService {
  getHealthStatus(): Promise<HealthStatusPayload>;
}

export function createHealthService(
  deps: HealthServiceDependencies = {},
): HealthService {
  const checkDbHealthFn = deps.checkDbHealth ?? (() => checkDatabaseHealth());
  const getEnvironmentFn =
    deps.getEnvironment ?? (() => process.env.NODE_ENV?.trim() || 'development');

  return {
    async getHealthStatus(): Promise<HealthStatusPayload> {
      const dbStatus = await checkDbHealthFn();

      if (!dbStatus.connected) {
        throw new AppError(
          503,
          'DATABASE_UNAVAILABLE',
          'PostgreSQL database connectivity check failed.',
        );
      }

      return {
        status: 'ok',
        service: 'Ransora DevTrace API',
        environment: getEnvironmentFn(),
        database: 'connected',
        uptimeSeconds: Math.floor(process.uptime()),
        timestamp: new Date().toISOString(),
      };
    },
  };
}
