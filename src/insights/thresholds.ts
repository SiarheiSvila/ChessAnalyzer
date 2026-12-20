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
