import type { Request, Response } from 'express';

import { computeInsights } from '../../insights/computeInsights';
import { AppError } from '../../shared/errors/AppError';
import type { AnalysisResultStore } from '../../storage/AnalysisResultStore';

export class InsightsController {
  public constructor(private readonly analysisResultStore?: AnalysisResultStore) {}

  public getInsights = async (request: Request, response: Response): Promise<void> => {
    const playerOverride = typeof request.query.player === 'string' ? request.query.player : undefined;
    const recentGames = typeof request.query.recent === 'string' ? Number.parseInt(request.query.recent, 10) : undefined;

    try {
      const records = this.analysisResultStore?.listAll ? await this.analysisResultStore.listAll() : [];
      response.status(200).json(computeInsights(records, { playerOverride, recentGames }));
    } catch (error) {
      const appError = error instanceof AppError ? error : new AppError('Failed to compute insights.', 'INSIGHTS_ERROR', error);
      console.error('[InsightsController] Failed to compute insights', { error });
      response.status(500).json({ error: { code: appError.code, message: appError.message } });
    }
  };
}
