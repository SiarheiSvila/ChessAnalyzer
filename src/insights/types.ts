import type { GamePhase } from '../analysis/dto/AnalysisResult';
import type { MoveLabel } from '../analysis/Scoring';

export type InsightKind =
  | 'phase_weakness'
  | 'early_error'
  | 'conversion'
  | 'context'
  | 'tactic_vulnerability'
  | 'missed_tactic'
  | 'piece_errors'
  | 'loss_pattern';
export type PieceLetter = 'K' | 'Q' | 'R' | 'B' | 'N' | 'P';
export type OpponentType = 'bot' | 'human' | 'unknown';
export type Confidence = 'low' | 'medium' | 'high';
export type Outcome = 'win' | 'loss' | 'draw' | 'unknown';
export type ProgressStatus = 'recovered' | 'improving' | 'persistent' | 'worsening' | 'emerging' | 'not_enough_data';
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
  /** Stored tactical label on an error, with whether the engine line confirms it cost material. */
  tactic?: { theme: string; confirmed: boolean; attackedPiece?: string };
  /** A tactic the engine's best line started here, and whether the owner found it. */
  opportunity?: { kind: string; mateIn?: number; target?: string; gain: number; outcome: 'found' | 'missed' | 'partial' };
  piece: PieceLetter;
  /** The engine's best move in standard notation, when it matters for display. */
  bestSan?: string;
}

export interface PlayerGameFacts {
  jobId: string;
  date: string;
  /** Tie-break for games played on the same day. */
  createdAt: string;
  opponent: string;
  myColor: 'white' | 'black';
  outcome: Outcome;
  accuracy: number;
  myElo?: number;
  opponentElo?: number;
  opponentType: OpponentType;
  eco?: string;
  moves: OwnMove[];
  /** For lost games: the first own move that took the game from level to clearly lost. */
  decisive?: { ply: number; san: string; phase?: GamePhase; before: number; after: number; cpl: number; fenBefore: string; bestSan?: string };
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
  /** For example "mate in 1" or "free rook". */
  note?: string;
  bestSan?: string;
}

export interface WindowValue {
  value: number | null;
  games: number;
  /** Observations behind the value (own moves, errors or games, depending on the pattern). */
  evidence: number;
}

export interface Progress {
  status: ProgressStatus;
  direction: 'lower_is_better' | 'higher_is_better';
  /** The same measure over all games. */
  overall: WindowValue;
  recent: WindowValue;
  baseline: WindowValue;
  note: string;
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
  progress?: Progress;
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

export interface TimelinePoint {
  jobId: string;
  date: string;
  outcome: Outcome;
  accuracy: number;
  errorsPer100Moves: number;
  blundersPer100Moves: number;
  recent: boolean;
}

export interface BreakdownRow {
  label: string;
  games: number;
  wins: number;
  losses: number;
  draws: number;
  /** Percent of games won. */
  winRate: number;
  accuracy: number;
  errorsPer100Moves: number;
}

export interface GameSummary {
  jobId: string;
  date: string;
  opponent: string;
  opponentElo?: number;
  opponentType: OpponentType;
  color: 'white' | 'black';
  outcome: Outcome;
  accuracy: number;
  errorsPer100Moves: number;
  blundersPer100Moves: number;
  eco?: string;
  worst?: { ply: number; san: string; bestSan?: string; cpl: number };
  decisive?: { ply: number; san: string; phase?: GamePhase };
  tacticsMissed: number;
  tacticsFound: number;
  recent: boolean;
}

export interface InsightsReport {
  player: { names: string[]; source: 'configured' | 'query' | 'inferred' };
  generatedAt: string;
  gamesConsidered: number;
  gamesSkipped: Array<{ jobId: string; reason: SkipReason }>;
  /** All games, the most recent games, and the games before those. */
  summary: PerformanceSummary;
  recentSummary: PerformanceSummary;
  baselineSummary: PerformanceSummary;
  window: { recentGames: number; recentFrom?: string; baselineGames: number; progressAvailable: boolean };
  /** Weaknesses seen in all games that the recent games still show (or cannot rule out), ranked by impact. */
  insights: Insight[];
  /** Weaknesses seen in all games that the recent games no longer show. */
  recovered: Insight[];
  /** Weaknesses that are new in the recent games only. */
  emerging: Insight[];
  timeline: TimelinePoint[];
  /** Neutral comparisons that are not weaknesses. */
  breakdowns: { opponentStrength: BreakdownRow[]; opponentType: BreakdownRow[]; color: BreakdownRow[] };
  /** One line per game, newest first. */
  games: GameSummary[];
  /** Shown instead of insights while there are too few games. */
  needMoreGames?: { have: number; need: number };
}
