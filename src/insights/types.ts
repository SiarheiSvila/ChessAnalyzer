import type { GamePhase } from '../analysis/dto/AnalysisResult';
import type { MoveLabel } from '../analysis/Scoring';

export type InsightKind = 'phase_weakness' | 'early_error' | 'conversion' | 'context';
export type Confidence = 'low' | 'medium' | 'high';
export type Outcome = 'win' | 'loss' | 'draw' | 'unknown';
export type PositionContext = 'decided_winning' | 'better' | 'equal' | 'worse' | 'decided_losing';

export interface OwnMove {
  ply: number;
  san: string;
  bestMove: string;
  label: MoveLabel;
  cpl: number;
  phase?: GamePhase;
  /** Bounded cp from the mover's view before and after the move. */
  evalBeforeCp: number;
  evalAfterCp: number;
  isError: boolean;
  fenBefore: string;
}

export interface PlayerGameFacts {
  jobId: string;
  date: string;
  opponent: string;
  myColor: 'white' | 'black';
  outcome: Outcome;
  accuracy: number;
  moves: OwnMove[];
}

export type SkipReason = 'player_not_found' | 'low_depth' | 'no_moves';

export interface InsightExample {
  jobId: string;
  ply: number;
  san: string;
  bestMove: string;
  label: string;
  cpl: number;
  fenBefore: string;
  opponent: string;
  date: string;
}

export interface Insight {
  id: string;
  kind: InsightKind;
  title: string;
  summary: string;
  metric: { name: string; value: number; unit: string; baseline?: number };
  sample: { games: number; moves: number; occurrences: number };
  confidence: Confidence;
  /** Impact (share of own centipawn loss involved) times a confidence weight; the ranking key. */
  score: number;
  examples: InsightExample[];
  advice?: string;
}

export interface PerformanceSummary {
  games: number;
  wins: number;
  losses: number;
  draws: number;
  meanAccuracy: number;
  ownMoves: number;
  errorsPer100Moves: number;
  blundersPer100Moves: number;
}

export interface InsightsReport {
  player: { names: string[]; source: 'configured' | 'query' | 'inferred' };
  generatedAt: string;
  gamesConsidered: number;
  gamesSkipped: Array<{ jobId: string; reason: SkipReason }>;
  summary: PerformanceSummary;
  insights: Insight[];
  /** Shown instead of insights while there are too few games. */
  needMoreGames?: { have: number; need: number };
}
