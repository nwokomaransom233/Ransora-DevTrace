import type { LivenessStatusPayload, ReadinessStatusPayload } from '@ransora/shared';

import type { DatabaseHealthCheckResult } from '../config/db.ts';

export const HEALTH_SERVICE_NAME = 'ransora-devtrace-api';

export interface ReadinessCheckResult {
  readonly ready: boolean;
  readonly payload: ReadinessStatusPayload;
}

export interface HealthServiceDependencies {
  readonly checkDbHealth: () => Promise<DatabaseHealthCheckResult>;
  readonly getUptimeSeconds?: () => number;
  readonly getNow?: () => Date;
}

export interface HealthService {
  getLiveness(): LivenessStatusPayload;
  getReadiness(): Promise<ReadinessCheckResult>;
}

/**
 * Operational health service separating lightweight process liveness from
 * dependency-backed readiness without exposing connection strings, DB names,
 * internal error details, or deployment environment metadata.
 */
export function createHealthService(deps: HealthServiceDependencies): HealthService {
  const getUptimeSeconds = deps.getUptimeSeconds ?? (() => Math.floor(process.uptime()));
  const getNow = deps.getNow ?? (() => new Date());

  return {
    getLiveness(): LivenessStatusPayload {
      return {
        status: 'ok',
        check: 'liveness',
        service: HEALTH_SERVICE_NAME,
        uptimeSeconds: Math.max(0, Math.floor(getUptimeSeconds())),
        timestamp: getNow().toISOString(),
      };
    },

    async getReadiness(): Promise<ReadinessCheckResult> {
      let connected = false;
      let schemaReady = false;
      try {
        const dbHealth = await deps.checkDbHealth();
        connected = dbHealth.connected === true;
        schemaReady = dbHealth.schemaReady !== false;
      } catch {
        connected = false;
        schemaReady = false;
      }

      const ready = connected && schemaReady;

      return {
        ready,
        payload: {
          status: ready ? 'ok' : 'degraded',
          check: 'readiness',
          service: HEALTH_SERVICE_NAME,
          database: ready ? 'connected' : 'disconnected',
          uptimeSeconds: Math.max(0, Math.floor(getUptimeSeconds())),
          timestamp: getNow().toISOString(),
        },
      };
    },
  };
}
