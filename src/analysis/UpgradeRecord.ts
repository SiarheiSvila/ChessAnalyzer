import type { PersistedAnalysisRecord } from '../storage/AnalysisResultStore';
import { CoachingClassifier } from './CoachingClassifier';
import type { AnalyzedMove } from './dto/AnalysisResult';
import { detectGamePhase, summarizePhaseAccuracy } from './GamePhase';
import { rescoreMoves } from './Rescore';
import { CURRENT_ANALYSIS_VERSION, CURRENT_COACHING_VERSION, currentScoringSettings } from './dto/schema';

function recoachMoves(moves: AnalyzedMove[]): AnalyzedMove[] {
  const classifier = new CoachingClassifier();
  return moves.map((move, index) => (move.coaching ? { ...move, coaching: classifier.recoach(move, moves[index - 1]?.uciMove) } : move));
}

function hasStaleCoaching(record: PersistedAnalysisRecord): boolean {
  const moves = record.result.moves;
  return Array.isArray(moves)
    && (record.result.settings?.coachingVersion ?? 1) < CURRENT_COACHING_VERSION
    && moves.some((move) => move.coaching);
}

/**
 * Upgrade an older persisted record to the current schema in memory. Pure and idempotent: records that are already
 * current, or whose shape is unusable, are returned unchanged (the same object).
 *
 * Two independent steps: scoring (analysisVersion < current: rescore, repair, recoach) and coaching only
 * (coachingVersion < current: re-derive coaching from stored evals so new fields such as missedTactic appear).
 */
export function upgradeRecord(record: PersistedAnalysisRecord, now: () => string = () => new Date().toISOString()): PersistedAnalysisRecord {
  const needsScoring = record.analysisVersion < CURRENT_ANALYSIS_VERSION;
  const needsCoaching = hasStaleCoaching(record);
  if (!needsScoring && !needsCoaching) {
    return record;
  }

  const result = record.result;
  if (!Array.isArray(result.moves) || typeof result.summary !== 'object' || result.summary === null) {
    return record;
  }

  if (!needsScoring) {
    return {
      ...record,
      result: {
        ...result,
        settings: { ...result.settings, coachingVersion: CURRENT_COACHING_VERSION },
        moves: recoachMoves(result.moves),
      },
    };
  }

  const withPhases = result.moves.map((move) => ({
    ...move,
    gamePhase: move.gamePhase ?? detectGamePhase(move.fenBefore, move.ply),
  }));
  const rescored = rescoreMoves(withPhases, record.analysisVersion);
  const moves = recoachMoves(rescored.moves);
  const hasCoaching = moves.some((move) => move.coaching);

  return {
    ...record,
    analysisVersion: CURRENT_ANALYSIS_VERSION,
    migratedFrom: record.analysisVersion,
    migratedAt: now(),
    result: {
      ...result,
      settings: {
        ...result.settings,
        scoring: currentScoringSettings(),
        coachingVersion: hasCoaching ? CURRENT_COACHING_VERSION : result.settings.coachingVersion,
      },
      moves,
      summary: {
        ...result.summary,
        ...rescored.summary,
        phases: summarizePhaseAccuracy(moves),
      },
    },
  };
}
