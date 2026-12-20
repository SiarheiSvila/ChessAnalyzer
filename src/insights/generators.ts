import type { GamePhase } from '../analysis/dto/AnalysisResult';
import {
  BETTER_CP,
  CONFIDENCE_WEIGHT,
  CONTEXT_MIN_ERRORS,
  CONTEXT_MIN_SHARE,
  CONVERSION_MIN_GAMES,
  DECIDED_CP,
  EARLY_ERROR_MIN_GAMES,
  EARLY_ERROR_MIN_SHARE,
  EARLY_ERROR_PLY,
  MAX_EXAMPLES,
  MIN_PHASE_GAMES,
  MIN_PHASE_MOVES,
  PHASE_WEAKNESS_RATIO,
  RECENT_MIN_AHEAD_GAMES,
  RECENT_MIN_ERRORS,
  RECENT_MIN_OWN_MOVES,
  RECENT_MIN_PHASE_MOVES,
  RECENT_MIN_TIMING_GAMES,
  TACTIC_EMERGING_OCCURRENCES,
  TACTIC_MIN_GAMES,
  TACTIC_MIN_OCCURRENCES,
  WINNING_EVAL_CP,
} from './thresholds';
import type { Confidence, Insight, InsightExample, OwnMove, PlayerGameFacts, PositionContext } from './types';

/** `strict` applies the full sample-size rules (all games); `recent` only requires enough evidence to compare. */
export type EvalMode = 'strict' | 'recent';

export interface PatternEval {
  id: string;
  direction: 'lower_is_better' | 'higher_is_better';
  metric: number | null;
  evidence: number;
  minEvidence: number;
  triggered: boolean;
  /** Clearly gone, not merely under the trigger line; only then may a weakness be called recovered. */
  released: boolean;
  /** Worth surfacing as a new weakness when it is only present in the recent games. */
  emerging: boolean;
  insight?: Insight;
}

const PHASES: GamePhase[] = ['opening', 'middlegame', 'endgame'];
const TACTICS = ['fork', 'pin', 'skewer', 'discovery'] as const;
const round1 = (value: number): number => Math.round(value * 10) / 10;
const per100 = (count: number, moves: number): number => (moves === 0 ? 0 : round1((100 * count) / moves));

interface Located { game: PlayerGameFacts; move: OwnMove }

function example(item: Located): InsightExample {
  return {
    jobId: item.game.jobId,
    ply: item.move.ply,
    san: item.move.san,
    bestMove: item.move.bestMove,
    label: item.move.label,
    cpl: item.move.cpl,
    fenBefore: item.move.fenBefore,
    opponent: item.game.opponent,
    date: item.game.date,
  };
}

/** Worst CPL first, then most recent. */
function topExamples(items: Located[]): InsightExample[] {
  return [...items]
    .sort((a, b) => b.move.cpl - a.move.cpl || b.game.date.localeCompare(a.game.date))
    .slice(0, MAX_EXAMPLES)
    .map(example);
}

export function confidenceFor(occurrences: number, games: number): Confidence {
  if (occurrences >= 15 && games >= 5) {
    return 'high';
  }

  return occurrences >= 8 && games >= 3 ? 'medium' : 'low';
}

function allErrors(games: PlayerGameFacts[]): Located[] {
  return games.flatMap((game) => game.moves.filter((move) => move.isError).map((move) => ({ game, move })));
}

function ownMoveCount(games: PlayerGameFacts[]): number {
  return games.reduce((sum, game) => sum + game.moves.length, 0);
}

function score(involvedCpl: number, games: PlayerGameFacts[], confidence: Confidence): number {
  const total = allErrors(games).reduce((sum, item) => sum + item.move.cpl, 0);
  return total === 0 ? 0 : Math.round((involvedCpl / total) * CONFIDENCE_WEIGHT[confidence] * 1000) / 1000;
}

const sumCpl = (items: Located[]): number => items.reduce((sum, item) => sum + item.move.cpl, 0);

export function positionContext(evalBeforeCp: number): PositionContext {
  if (evalBeforeCp >= DECIDED_CP) return 'decided_winning';
  if (evalBeforeCp >= BETTER_CP) return 'better';
  if (evalBeforeCp <= -DECIDED_CP) return 'decided_losing';
  if (evalBeforeCp <= -BETTER_CP) return 'worse';
  return 'equal';
}

export function evaluatePhases(games: PlayerGameFacts[], mode: EvalMode): PatternEval[] {
  const stats = PHASES.map((phase) => {
    const items: Located[] = [];
    let moves = 0;
    let gamesWithEnough = 0;
    for (const game of games) {
      const inPhase = game.moves.filter((move) => move.phase === phase);
      if (inPhase.length >= MIN_PHASE_MOVES) gamesWithEnough += 1;
      moves += inPhase.length;
      for (const move of inPhase) {
        if (move.isError) items.push({ game, move });
      }
    }
    return { phase, items, moves, gamesWithEnough, rate: per100(items.length, moves) };
  });

  const enough = mode === 'strict'
    ? stats.every((stat) => stat.gamesWithEnough >= MIN_PHASE_GAMES)
    : stats.every((stat) => stat.moves >= RECENT_MIN_PHASE_MOVES);
  const weakestPhase = [...stats].sort((a, b) => b.rate - a.rate)[0].phase;

  return stats.map((stat) => {
    const others = stats.filter((other) => other !== stat);
    const otherRate = per100(others.reduce((sum, o) => sum + o.items.length, 0), others.reduce((sum, o) => sum + o.moves, 0));
    const triggered = enough && otherRate > 0 && stat.rate >= otherRate * PHASE_WEAKNESS_RATIO;
    const evaluation: PatternEval = {
      id: `phase:${stat.phase}`,
      direction: 'lower_is_better',
      metric: stat.moves > 0 ? stat.rate : null,
      evidence: stat.moves,
      minEvidence: RECENT_MIN_PHASE_MOVES,
      triggered,
      released: enough && stat.rate < otherRate,
      emerging: triggered,
    };

    if (triggered) {
      const confidence = confidenceFor(stat.items.length, stat.gamesWithEnough);
      const breakdown = stats.map((s) => `${s.phase} ${s.rate}`).join(', ');
      const label = `${stat.phase[0].toUpperCase()}${stat.phase.slice(1)}`;
      evaluation.insight = {
        id: evaluation.id,
        kind: 'phase_weakness',
        title: stat.phase === weakestPhase ? `${label} is your weakest phase` : `${label} is a weak phase`,
        summary: `You make ${stat.rate} errors per 100 moves in the ${stat.phase}, against ${otherRate} in the other phases (errors per 100 moves: ${breakdown}).`,
        metric: { name: 'errors per 100 moves', value: stat.rate, unit: 'per100', baseline: otherRate },
        sample: { games: stat.gamesWithEnough, moves: stat.moves, occurrences: stat.items.length },
        confidence,
        score: score(sumCpl(stat.items), games, confidence),
        examples: topExamples(stat.items),
        advice: 'Slow down and run a blunder check (checks, captures, threats) before every move in this phase.',
      };
    }

    return evaluation;
  });
}

export function evaluateEarlyErrors(games: PlayerGameFacts[], mode: EvalMode): PatternEval {
  const firsts: Located[] = [];
  for (const game of games) {
    const first = game.moves.find((move) => move.isError);
    if (first) firsts.push({ game, move: first });
  }

  const early = firsts.filter((item) => item.move.ply <= EARLY_ERROR_PLY);
  const share = games.length === 0 ? 0 : early.length / games.length;
  const enough = mode === 'strict' ? firsts.length >= EARLY_ERROR_MIN_GAMES : games.length >= RECENT_MIN_TIMING_GAMES;
  const triggered = enough && share >= EARLY_ERROR_MIN_SHARE;
  const evaluation: PatternEval = {
    id: 'timing:first_error',
    direction: 'lower_is_better',
    metric: games.length > 0 ? Math.round(share * 100) : null,
    evidence: games.length,
    minEvidence: RECENT_MIN_TIMING_GAMES,
    triggered,
    released: enough && share <= EARLY_ERROR_MIN_SHARE / 2,
    emerging: triggered,
  };

  if (triggered) {
    const plies = firsts.map((item) => item.move.ply).sort((a, b) => a - b);
    const confidence = confidenceFor(early.length, early.length);
    evaluation.insight = {
      id: evaluation.id,
      kind: 'early_error',
      title: 'Your first inaccuracy comes early',
      summary: `In ${Math.round(share * 100)}% of your games (${early.length} of ${games.length}) your first inaccuracy or worse comes by move ${EARLY_ERROR_PLY / 2}; the median first error is at ply ${plies[Math.floor(plies.length / 2)]}.`,
      metric: { name: 'games with a first error by move 6', value: Math.round(share * 100), unit: 'percent' },
      sample: { games: games.length, moves: ownMoveCount(games), occurrences: early.length },
      confidence,
      score: score(sumCpl(early), games, confidence),
      examples: topExamples(early),
      advice: 'Pick one simple opening setup, develop pieces, castle early, and check every opponent move for a threat before continuing.',
    };
  }

  return evaluation;
}

export function evaluateConversion(games: PlayerGameFacts[], mode: EvalMode): PatternEval {
  const ahead = games.filter((game) => game.moves.some((move) => move.evalBeforeCp >= WINNING_EVAL_CP));
  const won = ahead.filter((game) => game.outcome === 'win').length;
  const thrown = ahead.filter((game) => game.outcome !== 'win');
  const enough = ahead.length >= (mode === 'strict' ? CONVERSION_MIN_GAMES : RECENT_MIN_AHEAD_GAMES);
  const triggered = enough && thrown.length > 0;
  const rate = ahead.length > 0 ? Math.round((100 * won) / ahead.length) : null;
  const evaluation: PatternEval = {
    id: 'conversion:advantage',
    direction: 'higher_is_better',
    metric: rate,
    evidence: ahead.length,
    minEvidence: RECENT_MIN_AHEAD_GAMES,
    triggered,
    released: enough && thrown.length === 0,
    emerging: triggered,
  };

  if (triggered && rate !== null) {
    const turning: Located[] = [];
    for (const game of thrown) {
      const worst = game.moves
        .filter((move) => move.evalBeforeCp >= WINNING_EVAL_CP)
        .sort((a, b) => (b.evalBeforeCp - b.evalAfterCp) - (a.evalBeforeCp - a.evalAfterCp))[0];
      if (worst) turning.push({ game, move: worst });
    }

    const confidence = confidenceFor(ahead.length, ahead.length);
    evaluation.insight = {
      id: evaluation.id,
      kind: 'conversion',
      title: `You did not win ${thrown.length} game${thrown.length === 1 ? '' : 's'} you were clearly ahead in`,
      summary: `You reached +3 or better in ${ahead.length} games and won ${won} (${rate}%). In the other ${thrown.length}, the turning point is shown below.`,
      metric: { name: 'conversion rate', value: rate, unit: 'percent' },
      sample: { games: ahead.length, moves: ownMoveCount(ahead), occurrences: thrown.length },
      confidence,
      score: score(sumCpl(turning), games, confidence),
      examples: [...turning]
        .sort((a, b) => (b.move.evalBeforeCp - b.move.evalAfterCp) - (a.move.evalBeforeCp - a.move.evalAfterCp))
        .slice(0, MAX_EXAMPLES)
        .map(example),
      advice: "When ahead, trade pieces, avoid new risks, and check the opponent's best reply before every move.",
    };
  }

  return evaluation;
}

export function evaluateErrorsWhenAhead(games: PlayerGameFacts[], mode: EvalMode): PatternEval {
  const errors = allErrors(games);
  const good = errors.filter((item) => ['better', 'decided_winning'].includes(positionContext(item.move.evalBeforeCp)));
  const share = errors.length === 0 ? 0 : good.length / errors.length;
  const enough = errors.length >= (mode === 'strict' ? CONTEXT_MIN_ERRORS : RECENT_MIN_ERRORS);
  const triggered = enough && share >= CONTEXT_MIN_SHARE;
  const evaluation: PatternEval = {
    id: 'context:errors_when_ahead',
    direction: 'lower_is_better',
    metric: errors.length > 0 ? Math.round(share * 100) : null,
    evidence: errors.length,
    minEvidence: RECENT_MIN_ERRORS,
    triggered,
    released: enough && share <= CONTEXT_MIN_SHARE - 0.1,
    emerging: triggered,
  };

  if (triggered) {
    const gameCount = new Set(good.map((item) => item.game.jobId)).size;
    const confidence = confidenceFor(good.length, gameCount);
    const moderate = good.filter((item) => positionContext(item.move.evalBeforeCp) === 'better');
    evaluation.insight = {
      id: evaluation.id,
      kind: 'context',
      title: 'Most of your mistakes come when you are already better',
      summary: `${Math.round(share * 100)}% of your errors (${good.length} of ${errors.length}) were made in positions where you were already better (${moderate.length} moderately ahead, ${good.length - moderate.length} clearly winning).`,
      metric: { name: 'errors made when ahead', value: Math.round(share * 100), unit: 'percent' },
      sample: { games: gameCount, moves: ownMoveCount(games), occurrences: good.length },
      confidence,
      score: score(sumCpl(good), games, confidence),
      examples: topExamples(moderate.length > 0 ? moderate : good),
      advice: "Do not relax once you are better: keep your pieces protected and look for the opponent's counter-chances.",
    };
  }

  return evaluation;
}

const TACTIC_TEXT: Record<(typeof TACTICS)[number], { title: string; noun: string; advice: string }> = {
  fork: { title: 'You allow forks', noun: 'fork', advice: 'Before each move, check which of your pieces a knight, pawn or queen could attack at once, and keep loose pieces protected.' },
  pin: { title: 'You allow pins', noun: 'pin', advice: 'Keep your king and queen off lines where an opponent bishop or rook can pin a piece against them.' },
  skewer: { title: 'You allow skewers', noun: 'skewer', advice: 'Avoid lining up your king or queen in front of a lesser piece on an open line.' },
  discovery: { title: 'You allow discovered attacks', noun: 'discovered attack', advice: 'Watch for opponent pieces that unmask a bishop, rook or queen when they move.' },
};

export function evaluateTactics(games: PlayerGameFacts[], mode: EvalMode): PatternEval[] {
  const moves = ownMoveCount(games);

  return TACTICS.map((theme) => {
    const items = allErrors(games).filter((item) => item.move.tactic?.theme === theme && item.move.tactic.confirmed);
    const gameCount = new Set(items.map((item) => item.game.jobId)).size;
    const rate = per100(items.length, moves);
    const triggered = mode === 'strict'
      ? items.length >= TACTIC_MIN_OCCURRENCES && gameCount >= TACTIC_MIN_GAMES
      : items.length >= 1;
    const emerging = mode === 'recent' && items.length >= TACTIC_EMERGING_OCCURRENCES && gameCount >= 2;
    const evaluation: PatternEval = {
      id: `tactic:${theme}`,
      direction: 'lower_is_better',
      metric: moves > 0 ? rate : null,
      evidence: moves,
      minEvidence: RECENT_MIN_OWN_MOVES,
      triggered,
      released: !triggered,
      emerging: mode === 'strict' ? triggered : emerging,
    };

    if (triggered && (mode === 'strict' || emerging)) {
      const text = TACTIC_TEXT[theme];
      const confidence = confidenceFor(items.length, gameCount);
      const everyN = rate > 0 ? Math.round(100 / rate) : 0;
      const pieces = new Map<string, number>();
      for (const item of items) {
        const piece = item.move.tactic?.attackedPiece;
        if (piece) pieces.set(piece, (pieces.get(piece) ?? 0) + 1);
      }
      const topPiece = [...pieces.entries()].sort((a, b) => b[1] - a[1])[0];
      evaluation.insight = {
        id: evaluation.id,
        kind: 'tactic_vulnerability',
        title: text.title,
        summary: `${items.length} ${text.noun}${items.length === 1 ? '' : 's'} that cost you material, in ${gameCount} games${everyN >= 3 ? ` (about once every ${everyN} moves)` : ''}${topPiece ? `; your ${topPiece[0]} was the target most often` : ''}. Only counted when the engine's reply wins material within ${4} plies.`,
        metric: { name: `confirmed ${text.noun}s per 100 moves`, value: rate, unit: 'per100' },
        sample: { games: gameCount, moves, occurrences: items.length },
        confidence,
        score: score(sumCpl(items), games, confidence),
        examples: topExamples(items),
        advice: text.advice,
      };
    }

    return evaluation;
  });
}

export function evaluateAll(games: PlayerGameFacts[], mode: EvalMode): PatternEval[] {
  return [
    ...evaluatePhases(games, mode),
    evaluateEarlyErrors(games, mode),
    evaluateConversion(games, mode),
    evaluateErrorsWhenAhead(games, mode),
    ...evaluateTactics(games, mode),
  ];
}
