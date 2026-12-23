/**
 * Health check payloads returned by GET /api/health, GET /api/health/live, and
 * GET /api/health/ready without exposing internal credentials, connection
 * strings, error details, or deployment environment metadata.
 */

export type DatabaseConnectionStatus = 'connected' | 'disconnected';

export interface LivenessStatusPayload {
  status: 'ok';
  check: 'liveness';
  service: string;
  uptimeSeconds: number;
  timestamp: string;
}

export interface HealthStatusPayload {
  status: 'ok' | 'degraded';
  check: 'readiness';
  service: string;
  database: DatabaseConnectionStatus;
  uptimeSeconds: number;
  timestamp: string;
}

export type ReadinessStatusPayload = HealthStatusPayload;
