import { analysisQuality } from '../analysis/AnalysisQuality';
import { gameNames, resolvePlayerSide } from '../analysis/PlayerIdentity';
import { scoreToBoundedCp } from '../analysis/Scoring';
import type { PersistedAnalysisRecord } from '../storage/AnalysisResultStore';
import { isTacticConfirmed } from './tactics';
import type { Outcome, OwnMove, PlayerGameFacts, SkipReason } from './types';

const ERROR_LABELS = new Set(['Inaccuracy', 'Mistake', 'Blunder']);

function outcomeFor(result: string | undefined, side: 'white' | 'black'): Outcome {
  if (result === '1/2-1/2') {
    return 'draw';
  }

  if (result === '1-0') {
    return side === 'white' ? 'win' : 'loss';
  }

  if (result === '0-1') {
    return side === 'black' ? 'win' : 'loss';
  }

  return 'unknown';
}

function playedDate(record: PersistedAnalysisRecord): string {
  const headers = record.result.game.headers ?? {};
  const raw = headers.EndDate ?? headers.Date;
  if (raw && /^\d{4}\.\d{2}\.\d{2}$/.test(raw)) {
    return raw.replace(/\./g, '-');
  }

  return record.completedAt.slice(0, 10);
}

/** Turns one stored analysis into the owner's view of the game, or says why it cannot be used. */
export function extractGameFacts(record: PersistedAnalysisRecord, aliases: string[]): PlayerGameFacts | SkipReason {
  const resolution = resolvePlayerSide(record.result.game, aliases);
  if (resolution.side === 'unknown') {
    return 'player_not_found';
  }

  if (analysisQuality(record.result) === 'low') {
    return 'low_depth';
  }

  const color = resolution.side === 'white' ? 'w' : 'b';
  const moves: OwnMove[] = record.result.moves
    .filter((move) => move.color === color)
    .map((move) => ({
      ply: move.ply,
      san: move.san,
      bestMove: move.bestMove,
      label: move.label,
      cpl: move.cpl,
      phase: move.gamePhase,
      evalBeforeCp: scoreToBoundedCp(move.evalBefore),
      evalAfterCp: scoreToBoundedCp(move.evalAfter),
      isError: ERROR_LABELS.has(move.label),
      fenBefore: move.fenBefore,
      tactic: ERROR_LABELS.has(move.label) && move.coaching?.tacticalTheme
        ? {
            theme: move.coaching.tacticalTheme.theme,
            attackedPiece: move.coaching.tacticalTheme.attackedPiece,
            confirmed: isTacticConfirmed(move.fenAfter, move.coaching.threatLine, color),
          }
        : undefined,
    }));

  if (moves.length === 0) {
    return 'no_moves';
  }

  const names = gameNames(record.result.game);
  const summary = record.result.summary;

  return {
    jobId: record.jobId,
    date: playedDate(record),
    createdAt: record.createdAt,
    opponent: (resolution.side === 'white' ? names.black : names.white) || 'Unknown',
    myColor: resolution.side,
    outcome: outcomeFor(record.result.game.result ?? record.result.game.headers?.Result, resolution.side),
    accuracy: resolution.side === 'white' ? summary.accuracyWhite : summary.accuracyBlack,
    moves,
  };
}
