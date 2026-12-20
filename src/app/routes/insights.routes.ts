import { Router } from 'express';

import type { InsightsController } from '../controllers/insights.controller';

export function createInsightsRoutes(controller: InsightsController): Router {
  const router = Router();

  router.get('/insights', controller.getInsights);

  return router;
}
