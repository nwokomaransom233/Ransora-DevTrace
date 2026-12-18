import type { ApiSuccessResponse, HealthStatusPayload } from '@ransora/shared';
import type { Request, Response } from 'express';

import type { HealthService } from '../services/healthService.ts';

export interface HealthController {
  getHealth(
    req: Request,
    res: Response<ApiSuccessResponse<HealthStatusPayload>>,
  ): Promise<void>;
}

export function createHealthController(healthService: HealthService): HealthController {
  return {
    async getHealth(
      _req: Request,
      res: Response<ApiSuccessResponse<HealthStatusPayload>>,
    ): Promise<void> {
      const data = await healthService.getHealthStatus();
      res.status(200).json({
        success: true,
        data,
      });
    },
  };
}
