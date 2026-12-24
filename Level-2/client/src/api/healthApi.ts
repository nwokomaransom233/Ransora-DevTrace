import type { HealthStatusPayload } from '@ransora/shared';

import { type ApiCallOptions, apiClient } from './apiClient';

/**
 * Queries GET /api/health to verify Express API availability and live
 * PostgreSQL 17 connectivity. Throws ApiError (e.g. 503 DATABASE_UNAVAILABLE
 * or NETWORK_ERROR) when the API or database is unreachable.
 */
export function checkHealth(options: ApiCallOptions = {}): Promise<HealthStatusPayload> {
  return apiClient.get<HealthStatusPayload>('/health', options);
}
