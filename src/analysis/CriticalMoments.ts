import type { UciScore } from '../engine/uci/UciTypes';

import { scoreToBoundedCp } from './Scoring';

export interface CriticalMomentResult {
  isCritical: boolean;
  reasons: string[];
  evalSwingCp: number;
}

export const SWING_THRESHOLD_CP = 150;
export const HIGH_CPL_THRESHOLD = 200;
export const DECISIVE_CP = 600;

function mateSide(score: UciScore): -1 | 0 | 1 {
  if (score.kind !== 'mate') {
    return 0;
  }

  return score.value < 0 ? -1 : 1;
}

export function detectCriticalMoment(input: {
  evalBeforeForMover: UciScore;
  evalAfterForMover: UciScore;
  cpl: number;
}): CriticalMomentResult {
  const beforeCp = scoreToBoundedCp(input.evalBeforeForMover);
  const afterCp = scoreToBoundedCp(input.evalAfterForMover);
  const deterioration = beforeCp - afterCp;
  const reasons: string[] = [];

  // A won position staying won (or a lost one staying lost) is not a turning point.
  const staysDecisive = Math.abs(beforeCp) >= DECISIVE_CP
    && Math.abs(afterCp) >= DECISIVE_CP
    && Math.sign(beforeCp) === Math.sign(afterCp);

  if (deterioration >= SWING_THRESHOLD_CP && !staysDecisive) {
    reasons.push('large_eval_swing');
  }

  if (input.cpl >= HIGH_CPL_THRESHOLD) {
    reasons.push('high_centipawn_loss');
  }

  // Only when the mate situation changes; finding a mate yourself is not a mistake to learn from.
  const mateBefore = mateSide(input.evalBeforeForMover);
  const mateAfter = mateSide(input.evalAfterForMover);
  if (mateBefore !== mateAfter && !(mateBefore === 0 && mateAfter === 1)) {
    reasons.push('mate_score_transition');
  }

  return {
    isCritical: reasons.length > 0,
    reasons,
    evalSwingCp: Math.abs(afterCp - beforeCp),
  };
}
