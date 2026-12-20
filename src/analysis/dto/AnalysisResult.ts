import type { UciScore } from '../../engine/uci/UciTypes';
import type { MoveLabel } from '../Scoring';
import type { CoachingExplanation } from './CoachingExplanation';

export interface RawMoveAnalysis {
  ply: number;
  san: string;
  uciMove: string;
  color: 'w' | 'b';
  fenBefore: string;
  fenAfter: string;
  bestMove: string;
  evalBefore: UciScore;
  evalAfter: UciScore;
  pv: string[];
}

export interface ScoringSettings {
  cpClamp: number;
  mateBaseCp: number;
  mateDistanceCap: number;
  cplCeiling: number;
  swingThresholdCp: number;
  highCplThreshold: number;
  decisiveCp: number;
}

export type GamePhase = 'opening' | 'middlegame' | 'endgame';

export interface AnalyzedMove extends RawMoveAnalysis {
  evalBestAfter: UciScore;
  cpl: number;
  label: MoveLabel;
  gamePhase: GamePhase;
  isCritical: boolean;
  criticalReasons: string[];
  evalSwingCp: number;
  coaching?: CoachingExplanation;
}

export interface RawAnalysisResult {
  pgn?: string;
  game: {
    event?: string;
    white?: string;
    black?: string;
    result?: string;
    headers: Record<string, string>;
  };
  settings: {
    depth: number;
    deepDepth: number;
    deepReanalyzedPlies: number;
    /** Scoring rules the derived fields were computed with (absent on v1 data). */
    scoring?: ScoringSettings;
    /** Which coaching fields the stored explanations carry (absent or 1 means no missedTactic). */
    coachingVersion?: number;
    cache: {
      hits: number;
      misses: number;
      size: number;
    };
  };
  moves: AnalyzedMove[];
  summary: {
    accuracyWhite: number;
    accuracyBlack: number;
    counts: {
      white: {
        best: number;
        excellent: number;
        good: number;
        inaccuracy: number;
        mistake: number;
        blunder: number;
      };
      black: {
        best: number;
        excellent: number;
        good: number;
        inaccuracy: number;
        mistake: number;
        blunder: number;
      };
    };
    criticalMoments: number;
    phases: {
      white: { opening: number; middlegame: number; endgame: number };
      black: { opening: number; middlegame: number; endgame: number };
    };
  };
}