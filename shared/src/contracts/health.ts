/**
 * Health check payload returned by GET /api/health, reporting both
 * Express API uptime and PostgreSQL 17 connectivity.
 */

export type DatabaseConnectionStatus = 'connected' | 'disconnected';

export interface HealthStatusPayload {
  status: 'ok' | 'degraded';
  service: string;
  environment: string;
  database: DatabaseConnectionStatus;
  uptimeSeconds: number;
  timestamp: string;
}
