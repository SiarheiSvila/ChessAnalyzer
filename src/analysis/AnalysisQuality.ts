import type { RawAnalysisResult } from './dto/AnalysisResult';

export const MIN_RELIABLE_DEPTH = 10;

export type AnalysisQuality = 'ok' | 'low';

/** Depth below MIN_RELIABLE_DEPTH gives labels that are too noisy to aggregate; insights skip those games. */
export function analysisQuality(result: Pick<RawAnalysisResult, 'settings'>): AnalysisQuality {
  return result.settings.depth >= MIN_RELIABLE_DEPTH ? 'ok' : 'low';
}
