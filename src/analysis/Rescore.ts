import type { UciScore } from '../engine/uci/UciTypes';
import type { AnalyzedMove } from './dto/AnalysisResult';
import { detectCriticalMoment } from './CriticalMoments';
import { calculateCpl, classifyMove, scoreToBoundedCp, summarizeBySide } from './Scoring';
import type { SideSummary } from './Scoring';

const LEGACY_MATE_BASE = 100_000;
const LEGACY_MATE_STEP = 1_000;
const LEGACY_MIN_ENCODED = 10_000;

/** v1 stored evalBestAfter as a cp number; a mate was encoded as sign * (100000 - n * 1000). */
export function decodeLegacyBestAfter(score: UciScore): UciScore {
  if (score.kind !== 'cp') {
    return score;
  }

  const magnitude = Math.abs(score.value);
  if (magnitude >= LEGACY_MIN_ENCODED && magnitude % LEGACY_MATE_STEP === 0 && magnitude <= LEGACY_MATE_BASE) {
    const mateIn = (LEGACY_MATE_BASE - magnitude) / LEGACY_MATE_STEP;
    return { kind: 'mate', value: Math.sign(score.value) * mateIn };
  }

  return score;
}

/**
 * Recompute every derived per-move field (cpl, label, critical flags, swing) from the stored engine evals.
 * v1 files need two repairs first: Black's evalBefore was stored with the wrong sign, and evalBestAfter
 * had its mate score flattened into an encoded cp value.
 */
export function rescoreMove(move: AnalyzedMove, fromVersion: number): AnalyzedMove {
  const evalBefore: UciScore = fromVersion < 2 && move.color === 'b'
    ? { kind: move.evalBefore.kind, value: -move.evalBefore.value }
    : move.evalBefore;
  const evalBestAfter = fromVersion < 2 ? decodeLegacyBestAfter(move.evalBestAfter) : move.evalBestAfter;

  const cpl = calculateCpl(scoreToBoundedCp(evalBestAfter), scoreToBoundedCp(move.evalAfter));
  const critical = detectCriticalMoment({
    evalBeforeForMover: evalBefore,
    evalAfterForMover: move.evalAfter,
    cpl,
  });

  return {
    ...move,
    evalBefore,
    evalBestAfter,
    cpl,
    label: classifyMove(cpl),
    isCritical: critical.isCritical,
    criticalReasons: critical.reasons,
    evalSwingCp: critical.evalSwingCp,
  };
}

export function rescoreMoves(moves: AnalyzedMove[], fromVersion: number): {
  moves: AnalyzedMove[];
  summary: {
    accuracyWhite: number;
    accuracyBlack: number;
    counts: { white: SideSummary['counts']; black: SideSummary['counts'] };
    criticalMoments: number;
  };
} {
  const rescored = moves.map((move) => rescoreMove(move, fromVersion));
  const bySide = summarizeBySide(rescored);

  return {
    moves: rescored,
    summary: {
      accuracyWhite: bySide.white.accuracy,
      accuracyBlack: bySide.black.accuracy,
      counts: { white: bySide.white.counts, black: bySide.black.counts },
      criticalMoments: rescored.filter((move) => move.isCritical).length,
    },
  };
}
