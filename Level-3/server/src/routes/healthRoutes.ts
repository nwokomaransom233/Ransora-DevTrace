import { Router } from 'express';

import type { HealthController } from '../controllers/healthController.ts';

export interface HealthRouterDependencies {
  readonly healthController: HealthController;
}

/**
 * Public unauthenticated operational endpoints distinguishing process liveness
 * (`/live`) from dependency-checked database readiness (`/ready` and `/`).
 */
export function createHealthRouter(deps: HealthRouterDependencies): Router {
  const router = Router();

  router.get('/', deps.healthController.getHealth);
  router.get('/live', deps.healthController.getLiveness);
  router.get('/ready', deps.healthController.getReadiness);

  return router;
}
