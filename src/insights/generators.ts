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
  WINNING_EVAL_CP,
} from './thresholds';
import type { Confidence, Insight, InsightExample, OwnMove, PlayerGameFacts, PositionContext } from './types';

const PHASES: GamePhase[] = ['opening', 'middlegame', 'endgame'];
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

function totalCpl(games: PlayerGameFacts[]): number {
  return games.reduce((sum, game) => sum + game.moves.reduce((inner, move) => inner + (move.isError ? move.cpl : 0), 0), 0);
}

function score(involvedCpl: number, allCpl: number, confidence: Confidence): number {
  return allCpl === 0 ? 0 : Math.round((involvedCpl / allCpl) * CONFIDENCE_WEIGHT[confidence] * 1000) / 1000;
}

export function positionContext(evalBeforeCp: number): PositionContext {
  if (evalBeforeCp >= DECIDED_CP) return 'decided_winning';
  if (evalBeforeCp >= BETTER_CP) return 'better';
  if (evalBeforeCp <= -DECIDED_CP) return 'decided_losing';
  if (evalBeforeCp <= -BETTER_CP) return 'worse';
  return 'equal';
}

export function phaseWeakness(games: PlayerGameFacts[]): Insight[] {
  const stats = PHASES.map((phase) => {
    const items: Located[] = [];
    let moves = 0;
    const gameIds = new Set<string>();
    for (const game of games) {
      const inPhase = game.moves.filter((move) => move.phase === phase);
      if (inPhase.length >= MIN_PHASE_MOVES) {
        gameIds.add(game.jobId);
      }
      moves += inPhase.length;
      for (const move of inPhase) {
        if (move.isError) items.push({ game, move });
      }
    }
    return { phase, items, moves, games: gameIds.size, rate: per100(items.length, moves) };
  });

  if (stats.some((stat) => stat.games < MIN_PHASE_GAMES)) {
    return [];
  }

  const weakest = [...stats].sort((a, b) => b.rate - a.rate)[0];
  const others = stats.filter((stat) => stat !== weakest);
  const otherMoves = others.reduce((sum, stat) => sum + stat.moves, 0);
  const otherErrors = others.reduce((sum, stat) => sum + stat.items.length, 0);
  const otherRate = per100(otherErrors, otherMoves);
  if (otherRate === 0 || weakest.rate < otherRate * PHASE_WEAKNESS_RATIO) {
    return [];
  }

  const confidence = confidenceFor(weakest.items.length, weakest.games);
  const breakdown = stats.map((stat) => `${stat.phase} ${stat.rate}`).join(', ');
  return [{
    id: `phase:${weakest.phase}`,
    kind: 'phase_weakness',
    title: `${weakest.phase[0].toUpperCase()}${weakest.phase.slice(1)} is your weakest phase`,
    summary: `You make ${weakest.rate} errors per 100 moves in the ${weakest.phase}, against ${otherRate} in the other phases (errors per 100 moves: ${breakdown}).`,
    metric: { name: 'errors per 100 moves', value: weakest.rate, unit: 'per100', baseline: otherRate },
    sample: { games: weakest.games, moves: weakest.moves, occurrences: weakest.items.length },
    confidence,
    score: score(weakest.items.reduce((sum, item) => sum + item.move.cpl, 0), totalCpl(games), confidence),
    examples: topExamples(weakest.items),
    advice: 'Slow down and run a blunder check (checks, captures, threats) before every move in this phase.',
  }];
}

export function earlyErrors(games: PlayerGameFacts[]): Insight[] {
  const firsts: Located[] = [];
  for (const game of games) {
    const first = game.moves.find((move) => move.isError);
    if (first) firsts.push({ game, move: first });
  }

  if (firsts.length < EARLY_ERROR_MIN_GAMES) {
    return [];
  }

  const early = firsts.filter((item) => item.move.ply <= EARLY_ERROR_PLY);
  const share = early.length / games.length;
  if (share < EARLY_ERROR_MIN_SHARE) {
    return [];
  }

  const plies = firsts.map((item) => item.move.ply).sort((a, b) => a - b);
  const median = plies[Math.floor(plies.length / 2)];
  const confidence = confidenceFor(early.length, early.length);
  return [{
    id: 'timing:first_error',
    kind: 'early_error',
    title: 'Your first inaccuracy comes early',
    summary: `In ${Math.round(share * 100)}% of your games (${early.length} of ${games.length}) your first inaccuracy or worse comes by move ${EARLY_ERROR_PLY / 2}; the median first error is at ply ${median}.`,
    metric: { name: 'games with a first error by move 6', value: Math.round(share * 100), unit: 'percent' },
    sample: { games: games.length, moves: games.reduce((sum, game) => sum + game.moves.length, 0), occurrences: early.length },
    confidence,
    score: score(early.reduce((sum, item) => sum + item.move.cpl, 0), totalCpl(games), confidence),
    examples: topExamples(early),
    advice: 'Pick one simple opening setup, develop pieces, castle early, and check every opponent move for a threat before continuing.',
  }];
}

export function advantageConversion(games: PlayerGameFacts[]): Insight[] {
  const ahead = games.filter((game) => game.moves.some((move) => move.evalBeforeCp >= WINNING_EVAL_CP));
  if (ahead.length < CONVERSION_MIN_GAMES) {
    return [];
  }

  const won = ahead.filter((game) => game.outcome === 'win').length;
  const thrown = ahead.filter((game) => game.outcome !== 'win');
  const turning: Located[] = [];
  for (const game of thrown) {
    const candidates = game.moves.filter((move) => move.evalBeforeCp >= WINNING_EVAL_CP);
    const worst = candidates.sort((a, b) => (b.evalBeforeCp - b.evalAfterCp) - (a.evalBeforeCp - a.evalAfterCp))[0];
    if (worst) turning.push({ game, move: worst });
  }

  if (turning.length === 0) {
    return [];
  }

  const rate = Math.round((100 * won) / ahead.length);
  const confidence = confidenceFor(ahead.length, ahead.length);
  return [{
    id: 'conversion:advantage',
    kind: 'conversion',
    title: `You did not win ${thrown.length} game${thrown.length === 1 ? '' : 's'} you were clearly ahead in`,
    summary: `You reached +3 or better in ${ahead.length} games and won ${won} (${rate}%). In the other ${thrown.length}, the turning point is shown below.`,
    metric: { name: 'conversion rate', value: rate, unit: 'percent' },
    sample: { games: ahead.length, moves: ahead.reduce((sum, game) => sum + game.moves.length, 0), occurrences: thrown.length },
    confidence,
    score: score(turning.reduce((sum, item) => sum + item.move.cpl, 0), totalCpl(games), confidence),
    examples: [...turning]
      .sort((a, b) => (b.move.evalBeforeCp - b.move.evalAfterCp) - (a.move.evalBeforeCp - a.move.evalAfterCp))
      .slice(0, MAX_EXAMPLES)
      .map(example),
    advice: 'When ahead, trade pieces, avoid new risks, and check the opponent\'s best reply before every move.',
  }];
}

export function errorsFromGoodPositions(games: PlayerGameFacts[]): Insight[] {
  const errors: Located[] = [];
  for (const game of games) {
    for (const move of game.moves) {
      if (move.isError) errors.push({ game, move });
    }
  }

  if (errors.length < CONTEXT_MIN_ERRORS) {
    return [];
  }

  const good = errors.filter((item) => ['better', 'decided_winning'].includes(positionContext(item.move.evalBeforeCp)));
  const share = good.length / errors.length;
  if (share < CONTEXT_MIN_SHARE) {
    return [];
  }

  const gameCount = new Set(good.map((item) => item.game.jobId)).size;
  const confidence = confidenceFor(good.length, gameCount);
  const counts = {
    better: errors.filter((item) => positionContext(item.move.evalBeforeCp) === 'better').length,
    decided: errors.filter((item) => positionContext(item.move.evalBeforeCp) === 'decided_winning').length,
  };
  return [{
    id: 'context:errors_when_ahead',
    kind: 'context',
    title: 'Most of your mistakes come when you are already better',
    summary: `${Math.round(share * 100)}% of your errors (${good.length} of ${errors.length}) were made in positions where you were already better (${counts.better} moderately ahead, ${counts.decided} clearly winning).`,
    metric: { name: 'errors made when ahead', value: Math.round(share * 100), unit: 'percent' },
    sample: { games: gameCount, moves: games.reduce((sum, game) => sum + game.moves.length, 0), occurrences: good.length },
    confidence,
    score: score(good.reduce((sum, item) => sum + item.move.cpl, 0), totalCpl(games), confidence),
    examples: topExamples(good.filter((item) => positionContext(item.move.evalBeforeCp) === 'better')),
    advice: 'Do not relax once you are better: keep your pieces protected and look for the opponent\'s counter-chances.',
  }];
}
