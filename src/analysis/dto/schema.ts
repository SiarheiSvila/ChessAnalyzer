import type { ScoringSettings } from './AnalysisResult';
import { CPL_CEILING, CP_CLAMP, MATE_BASE_CP, MATE_DISTANCE_CAP } from '../Scoring';
import { DECISIVE_CP, HIGH_CPL_THRESHOLD, SWING_THRESHOLD_CP } from '../CriticalMoments';

/**
 * v1: heterogeneous legacy files. Mate scores were unbounded (~99,000 cp), Black evalBefore had the wrong sign,
 *     evalBestAfter lost its mate kind, and gamePhase/summary.phases were missing in early files.
 * v2: bounded scoring, correct evalBefore, evalBestAfter keeps its kind, selective critical moments, settings.scoring.
 * Bump when a change alters derived fields (cpl, label, critical flags, summary) or required fields.
 */
export const CURRENT_ANALYSIS_VERSION = 2;

/**
 * Version of the stored coaching fields, separate from the analysis version because coaching can be re-derived from
 * stored data without an engine. 1: no missedTactic. 2: adds coaching.missedTactic.
 */
export const CURRENT_COACHING_VERSION = 2;

export function currentScoringSettings(): ScoringSettings {
  return {
    cpClamp: CP_CLAMP,
    mateBaseCp: MATE_BASE_CP,
    mateDistanceCap: MATE_DISTANCE_CAP,
    cplCeiling: CPL_CEILING,
    swingThresholdCp: SWING_THRESHOLD_CP,
    highCplThreshold: HIGH_CPL_THRESHOLD,
    decisiveCp: DECISIVE_CP,
  };
}
