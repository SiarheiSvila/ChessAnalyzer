import { Chess } from 'chess.js';

import { analysisQuality } from '../analysis/AnalysisQuality';
import type { AnalyzedMove } from '../analysis/dto/AnalysisResult';
import { detectOpportunity, tacticOutcome } from '../analysis/MissedTactics';
import { gameNames, resolvePlayerSide } from '../analysis/PlayerIdentity';
import { scoreToBoundedCp } from '../analysis/Scoring';
import type { PersistedAnalysisRecord } from '../storage/AnalysisResultStore';
import { isTacticConfirmed } from './tactics';
import { DECISIVE_FROM_CP, DECISIVE_TO_CP } from './thresholds';
import type { OpponentType, Outcome, OwnMove, PieceLetter, PlayerGameFacts, SkipReason } from './types';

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

export function pieceOf(san: string): PieceLetter {
  if (san.startsWith('O')) return 'K';
  return /^[KQRBN]/.test(san) ? (san[0] as PieceLetter) : 'P';
}

function opponentTypeOf(headers: Record<string, string>, opponentName: string): OpponentType {
  // The event header is the reliable marker; the name is only a fallback when it is missing.
  const event = (headers.Event ?? '').toLowerCase();
  if (event.length > 0) {
    return event.includes('bot') || event.includes('computer') ? 'bot' : 'human';
  }

  return /bot\b/i.test(opponentName) ? 'bot' : 'unknown';
}

function elo(value: string | undefined): number | undefined {
  const parsed = Number.parseInt(value ?? '', 10);
  return Number.isFinite(parsed) ? parsed : undefined;
}

function sanOf(fen: string, uci: string | undefined): string | undefined {
  if (!uci) return undefined;
  try {
    return new Chess(fen).move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci.length > 4 ? uci[4] : undefined }).san;
  } catch {
    return undefined;
  }
}

function ownMove(move: AnalyzedMove, color: 'w' | 'b', previous: AnalyzedMove | undefined, previousWasFound: boolean): { own: OwnMove; found: boolean } {
  const isError = ERROR_LABELS.has(move.label);
  const bestLine = move.coaching?.bestLine ?? move.pv;
  const detected = detectOpportunity(move.fenBefore, bestLine, previous?.uciMove);
  const outcome = tacticOutcome(move.cpl);
  // A combination counts once: moves that merely carry on a tactic the owner already found are not new chances.
  const opportunity = detected && !previousWasFound ? { ...detected, outcome } : undefined;

  return {
    found: detected !== undefined && outcome === 'found',
    own: {
      ply: move.ply,
      san: move.san,
      bestMove: move.bestMove,
      label: move.label,
      cpl: move.cpl,
      phase: move.gamePhase,
      evalBeforeCp: scoreToBoundedCp(move.evalBefore),
      evalAfterCp: scoreToBoundedCp(move.evalAfter),
      isError,
      fenBefore: move.fenBefore,
      piece: pieceOf(move.san),
      tactic: isError && move.coaching?.tacticalTheme
        ? {
            theme: move.coaching.tacticalTheme.theme,
            attackedPiece: move.coaching.tacticalTheme.attackedPiece,
            confirmed: isTacticConfirmed(move.fenAfter, move.coaching.threatLine, color),
          }
        : undefined,
      opportunity,
      // Only moves worth explaining need the engine's move in standard notation.
      bestSan: isError || opportunity ? sanOf(move.fenBefore, bestLine[0] ?? move.bestMove) : undefined,
    },
  };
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
  const allMoves = record.result.moves;
  const moves: OwnMove[] = [];
  let previousWasFound = false;
  allMoves.forEach((move, index) => {
    if (move.color !== color) return;
    const { own, found } = ownMove(move, color, allMoves[index - 1], previousWasFound);
    previousWasFound = found;
    moves.push(own);
  });

  if (moves.length === 0) {
    return 'no_moves';
  }

  const names = gameNames(record.result.game);
  const headers = record.result.game.headers ?? {};
  const summary = record.result.summary;
  const opponentName = (resolution.side === 'white' ? names.black : names.white) || 'Unknown';
  const outcome = outcomeFor(record.result.game.result ?? headers.Result, resolution.side);

  const decidedAt = outcome === 'loss'
    ? moves.find((move) => move.evalBeforeCp > DECISIVE_FROM_CP && move.evalAfterCp <= DECISIVE_TO_CP)
    : undefined;

  return {
    jobId: record.jobId,
    date: playedDate(record),
    createdAt: record.createdAt,
    opponent: opponentName,
    myColor: resolution.side,
    outcome,
    accuracy: resolution.side === 'white' ? summary.accuracyWhite : summary.accuracyBlack,
    myElo: elo(resolution.side === 'white' ? headers.WhiteElo : headers.BlackElo),
    opponentElo: elo(resolution.side === 'white' ? headers.BlackElo : headers.WhiteElo),
    opponentType: opponentTypeOf(headers, opponentName),
    eco: headers.ECO,
    moves,
    decisive: decidedAt
      ? {
          ply: decidedAt.ply,
          san: decidedAt.san,
          phase: decidedAt.phase,
          before: decidedAt.evalBeforeCp,
          after: decidedAt.evalAfterCp,
          cpl: decidedAt.cpl,
          fenBefore: decidedAt.fenBefore,
          bestSan: decidedAt.bestSan,
        }
      : undefined,
  };
}
