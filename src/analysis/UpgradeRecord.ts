import type { PersistedAnalysisRecord } from '../storage/AnalysisResultStore';
import { CoachingClassifier } from './CoachingClassifier';
import { detectGamePhase, summarizePhaseAccuracy } from './GamePhase';
import { rescoreMoves } from './Rescore';
import { CURRENT_ANALYSIS_VERSION, currentScoringSettings } from './dto/schema';

/**
 * Upgrade an older persisted record to the current schema in memory. Pure and idempotent: records already at the
 * current version, or whose shape is unusable, are returned unchanged.
 */
export function upgradeRecord(record: PersistedAnalysisRecord, now: () => string = () => new Date().toISOString()): PersistedAnalysisRecord {
  if (record.analysisVersion >= CURRENT_ANALYSIS_VERSION) {
    return record;
  }

  const result = record.result;
  if (!Array.isArray(result.moves) || typeof result.summary !== 'object' || result.summary === null) {
    return record;
  }

  const withPhases = result.moves.map((move) => ({
    ...move,
    gamePhase: move.gamePhase ?? detectGamePhase(move.fenBefore, move.ply),
  }));
  const rescored = rescoreMoves(withPhases, record.analysisVersion);
  const classifier = new CoachingClassifier();
  rescored.moves = rescored.moves.map((move) => (move.coaching ? { ...move, coaching: classifier.recoach(move) } : move));

  return {
    ...record,
    analysisVersion: CURRENT_ANALYSIS_VERSION,
    migratedFrom: record.analysisVersion,
    migratedAt: now(),
    result: {
      ...result,
      settings: { ...result.settings, scoring: currentScoringSettings() },
      moves: rescored.moves,
      summary: {
        ...result.summary,
        ...rescored.summary,
        phases: summarizePhaseAccuracy(rescored.moves),
      },
    },
  };
}
