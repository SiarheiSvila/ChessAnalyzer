export const MIN_GAMES_FOR_INSIGHTS = 3;

/** Phase comparison: every compared phase needs this many games with at least MIN_PHASE_MOVES own moves each. */
export const MIN_PHASE_GAMES = 5;
export const MIN_PHASE_MOVES = 8;
/** The weakest phase must have an error rate at least this many times the pooled rate of the other phases. */
export const PHASE_WEAKNESS_RATIO = 1.25;

export const EARLY_ERROR_PLY = 12;
export const EARLY_ERROR_MIN_GAMES = 5;
export const EARLY_ERROR_MIN_SHARE = 0.4;

export const WINNING_EVAL_CP = 300;
export const CONVERSION_MIN_GAMES = 5;

export const BETTER_CP = 150;
export const DECIDED_CP = 600;
export const CONTEXT_MIN_ERRORS = 10;
export const CONTEXT_MIN_SHARE = 0.5;

export const MAX_EXAMPLES = 5;
export const HEADLINE_COUNT = 5;

export const CONFIDENCE_WEIGHT = { high: 1, medium: 0.6, low: 0.3 } as const;

/** Progression: the most recent games are compared with the games before them. */
export const DEFAULT_RECENT_GAMES = 5;
export const MIN_RECENT_GAMES = 3;
export const MAX_RECENT_GAMES = 20;
export const MIN_BASELINE_GAMES = 3;
/** A metric must move by at least this relative amount to count as improving or worsening. */
export const PROGRESS_RELATIVE_CHANGE = 0.25;

/** Minimum evidence inside the recent window before it can say anything about a pattern. */
export const RECENT_MIN_PHASE_MOVES = 20;
export const RECENT_MIN_TIMING_GAMES = 3;
export const RECENT_MIN_AHEAD_GAMES = 3;
export const RECENT_MIN_ERRORS = 6;
export const RECENT_MIN_OWN_MOVES = 100;

/** A tactic counts as confirmed when the engine's reply costs the owner this much material within the line. */
export const TACTIC_CONFIRM_PLIES = 4;
export const TACTIC_CONFIRM_MATERIAL = 2;
export const TACTIC_MIN_OCCURRENCES = 5;
export const TACTIC_MIN_GAMES = 3;
export const TACTIC_EMERGING_OCCURRENCES = 3;

/** A rare tactic can only be called recovered if the recent window should have shown at least this many at the old rate. */
export const TACTIC_MIN_EXPECTED_EVENTS = 3;

/** Missed tactics: a weakness needs enough chances and a clear miss rate. */
export const MISSED_MIN_OPPORTUNITIES = 20;
export const MISSED_MIN_MISSED = 5;
export const MISSED_MIN_GAMES = 3;
export const MISSED_TRIGGER_RATE = 0.15;
export const MISSED_RELEASE_RATE = 0.07;
export const MISSED_EMERGING_MISSED = 3;
export const RECENT_MIN_OPPORTUNITIES = 10;
export const MISSED_MATE_MIN = 3;
export const MISSED_MATE_MIN_GAMES = 2;

/** Error rate per piece type: the weakest piece must be this many times worse than the other pieces pooled. */
export const PIECE_WEAKNESS_RATIO = 1.25;
export const PIECE_MIN_MOVES = 40;
export const PIECE_MIN_ERRORS = 10;
export const PIECE_MIN_GAMES = 3;
export const RECENT_MIN_PIECE_MOVES = 40;
export const PIECE_EMERGING_ERRORS = 8;

/** Losses: where the game was decided (the first own move that drops from level to clearly lost). */
export const LOSS_MIN_LOSSES = 5;
export const LOSS_MIN_IN_PHASE = 3;
export const LOSS_MIN_SHARE = 0.4;
export const RECENT_MIN_LOSSES = 3;
export const DECISIVE_FROM_CP = -150;
export const DECISIVE_TO_CP = -300;

/** Rating difference (opponent minus owner) that counts as a stronger or weaker opponent. */
export const OPPONENT_STRENGTH_GAP = 100;
