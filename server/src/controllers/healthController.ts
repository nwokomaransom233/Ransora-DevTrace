import type {
  ApiResponse,
  ApiSuccessResponse,
  LivenessStatusPayload,
  ReadinessStatusPayload,
} from '@ransora/shared';
import type { Request, RequestHandler, Response } from 'express';

import type { HealthService } from '../services/healthService.ts';

export interface HealthController {
  readonly getHealth: RequestHandler;
  readonly getLiveness: RequestHandler;
  readonly getReadiness: RequestHandler;
}

/**
 * Operational HTTP controller exposing unauthenticated liveness and database
 * readiness probes without returning credentials or internal errors.
 */
export function createHealthController(healthService: HealthService): HealthController {
  async function respondWithReadiness(
    _req: Request,
    res: Response<ApiResponse<ReadinessStatusPayload>>,
  ): Promise<void> {
    res.setHeader('Cache-Control', 'no-store');
    const result = await healthService.getReadiness();

    if (!result.ready) {
      res.status(503).json({
        success: false,
        error: {
          code: 'DATABASE_UNAVAILABLE',
          message: 'Service readiness check failed: database dependency is unavailable.',
        },
      });
      return;
    }

    res.status(200).json({
      success: true,
      data: result.payload,
    });
  }

  return {
    getHealth: respondWithReadiness,
    getReadiness: respondWithReadiness,

    getLiveness(
      _req: Request,
      res: Response<ApiSuccessResponse<LivenessStatusPayload>>,
    ): void {
      res.setHeader('Cache-Control', 'no-store');
      res.status(200).json({
        success: true,
        data: healthService.getLiveness(),
      });
    },
  };
}
