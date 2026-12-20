import { configuredPlayerNames, inferMostFrequentPlayer } from '../analysis/PlayerIdentity';
import type { PersistedAnalysisRecord } from '../storage/AnalysisResultStore';
import { extractGameFacts } from './facts';
import { evaluateAll } from './generators';
import type { PatternEval } from './generators';
import {
  DEFAULT_RECENT_GAMES,
  MAX_RECENT_GAMES,
  MIN_BASELINE_GAMES,
  MIN_GAMES_FOR_INSIGHTS,
  MIN_RECENT_GAMES,
  OPPONENT_STRENGTH_GAP,
  PROGRESS_RELATIVE_CHANGE,
  TACTIC_MIN_EXPECTED_EVENTS,
} from './thresholds';
import type {
  BreakdownRow,
  GameSummary,
  Insight,
  InsightsReport,
  PerformanceSummary,
  PlayerGameFacts,
  Progress,
  SkipReason,
  TimelinePoint,
  WindowValue,
} from './types';

const round1 = (value: number): number => Math.round(value * 10) / 10;

const factsCache = new Map<string, PlayerGameFacts | SkipReason>();
const FACTS_CACHE_LIMIT = 2000;

/**
 * Per-game facts only change when a game is re-analysed, migrated or the player names change, so they are cached by a key
 * that covers all of those. Tactic detection replays every move, which is the expensive part of a request.
 */
function cachedFacts(record: PersistedAnalysisRecord, aliases: string[]): PlayerGameFacts | SkipReason {
  const moves = record.result.moves;
  const headers = record.result.game.headers ?? {};
  const fingerprint = `${moves.length}:${moves.reduce((sum, move) => sum + move.cpl, 0)}:${record.result.settings.depth}:${headers.Date ?? ''}:${headers.EndDate ?? ''}:${record.result.game.result ?? headers.Result ?? ''}`;
  const key = [record.jobId, record.completedAt, record.analysisVersion, record.reanalyzedAt ?? '', fingerprint, aliases.join(',')].join('|');
  const hit = factsCache.get(key);
  if (hit !== undefined) {
    return hit;
  }

  const facts = extractGameFacts(record, aliases);
  if (factsCache.size >= FACTS_CACHE_LIMIT) {
    factsCache.clear();
  }
  factsCache.set(key, facts);
  return facts;
}

export function summarize(games: PlayerGameFacts[]): PerformanceSummary {
  const moves = games.flatMap((game) => game.moves);
  const errors = moves.filter((move) => move.isError).length;
  const blunders = moves.filter((move) => move.label === 'Blunder').length;
  const per100 = (count: number): number => (moves.length === 0 ? 0 : round1((100 * count) / moves.length));

  return {
    games: games.length,
    wins: games.filter((game) => game.outcome === 'win').length,
    losses: games.filter((game) => game.outcome === 'loss').length,
    draws: games.filter((game) => game.outcome === 'draw').length,
    meanAccuracy: games.length === 0 ? 0 : round1(games.reduce((sum, game) => sum + game.accuracy, 0) / games.length),
    ownMoves: moves.length,
    errorsPer100Moves: per100(errors),
    blundersPer100Moves: per100(blunders),
  };
}

/** Oldest first: played date, then upload time for games on the same day (most stored games have no clock time). */
export function sortChronologically(games: PlayerGameFacts[]): PlayerGameFacts[] {
  return [...games].sort((a, b) => a.date.localeCompare(b.date) || a.createdAt.localeCompare(b.createdAt));
}

function windowValue(evaluation: PatternEval | undefined, games: number): WindowValue {
  return { value: evaluation?.metric ?? null, games, evidence: evaluation?.evidence ?? 0 };
}

export function progressFor(
  insight: Insight,
  all: PatternEval | undefined,
  recent: PatternEval | undefined,
  baseline: PatternEval | undefined,
  windowGames: { all: number; recent: number; baseline: number },
): Progress {
  const direction = recent?.direction ?? baseline?.direction ?? 'lower_is_better';
  const base = {
    direction,
    overall: windowValue(all, windowGames.all),
    recent: windowValue(recent, windowGames.recent),
    baseline: windowValue(baseline, windowGames.baseline),
  };
  const name = `${insight.metric.name[0].toUpperCase()}${insight.metric.name.slice(1)}`;
  const suffix = insight.metric.unit === 'percent' ? '%' : '';
  const show = (value: number | null): string => (value === null ? 'n/a' : `${value}${suffix}`);
  const describe = (): string =>
    `${name}: ${show(base.recent.value)} in your last ${windowGames.recent} games vs ${show(base.baseline.value)} before.`;

  if (!recent || recent.evidence < recent.minEvidence) {
    return { ...base, status: 'not_enough_data', note: `Your last ${windowGames.recent} games have too little data on this to say. ${describe()}` };
  }

  if (recent.released && (insight.kind === 'tactic_vulnerability' || insight.id === 'missed:mate')) {
    const oldRate = base.baseline.value ?? insight.metric.value;
    const expected = (oldRate / 100) * recent.evidence;
    if (expected < TACTIC_MIN_EXPECTED_EVENTS) {
      return { ...base, status: 'not_enough_data', note: `Not seen in your last ${windowGames.recent} games, but at your usual rate that window would only show about ${round1(expected)} of these, so it is too early to call it fixed. ${describe()}` };
    }
  }

  if (recent.released) {
    return { ...base, status: 'recovered', note: `Not showing in your last ${windowGames.recent} games. ${describe()}` };
  }

  const recentValue = recent.metric;
  const baselineValue = baseline?.metric ?? null;
  if (!recent.triggered) {
    // Under the trigger line but not clearly gone: keep it visible rather than declaring recovery on a small sample.
    const lower = direction === 'lower_is_better';
    const betterThanBefore = recentValue !== null && baselineValue !== null && (lower ? recentValue < baselineValue : recentValue > baselineValue);
    return { ...base, status: betterThanBefore ? 'improving' : 'persistent', note: `Below the warning level but not clearly gone. ${describe()}` };
  }

  if (recentValue === null || baselineValue === null) {
    return { ...base, status: 'persistent', note: `Still showing in your last ${windowGames.recent} games. ${describe()}` };
  }

  const change = baselineValue === 0 ? (recentValue > 0 ? 1 : 0) : (recentValue - baselineValue) / baselineValue;
  const better = direction === 'lower_is_better' ? -change : change;
  if (better >= PROGRESS_RELATIVE_CHANGE) {
    return { ...base, status: 'improving', note: `Getting better but still showing. ${describe()}` };
  }

  if (better <= -PROGRESS_RELATIVE_CHANGE) {
    return { ...base, status: 'worsening', note: `Getting worse. ${describe()}` };
  }

  return { ...base, status: 'persistent', note: `Still showing at about the same level. ${describe()}` };
}

function timeline(games: PlayerGameFacts[], recentIds: Set<string>): TimelinePoint[] {
  return games.map((game) => {
    const errors = game.moves.filter((move) => move.isError).length;
    const blunders = game.moves.filter((move) => move.label === 'Blunder').length;
    const per100 = (count: number): number => round1((100 * count) / game.moves.length);
    return {
      jobId: game.jobId,
      date: game.date,
      outcome: game.outcome,
      accuracy: game.accuracy,
      errorsPer100Moves: per100(errors),
      blundersPer100Moves: per100(blunders),
      recent: recentIds.has(game.jobId),
    };
  });
}

function breakdownRow(label: string, games: PlayerGameFacts[]): BreakdownRow {
  const summary = summarize(games);
  return {
    label,
    games: games.length,
    wins: summary.wins,
    losses: summary.losses,
    draws: summary.draws,
    winRate: games.length === 0 ? 0 : Math.round((100 * summary.wins) / games.length),
    accuracy: summary.meanAccuracy,
    errorsPer100Moves: summary.errorsPer100Moves,
  };
}

function groupRows(games: PlayerGameFacts[], groups: Array<[string, (game: PlayerGameFacts) => boolean]>): BreakdownRow[] {
  return groups
    .map(([label, belongs]) => breakdownRow(label, games.filter(belongs)))
    .filter((row) => row.games > 0);
}

export function breakdowns(games: PlayerGameFacts[]): InsightsReport['breakdowns'] {
  const gap = (game: PlayerGameFacts): number | undefined =>
    game.myElo !== undefined && game.opponentElo !== undefined ? game.opponentElo - game.myElo : undefined;

  return {
    opponentStrength: groupRows(games, [
      [`Stronger (${OPPONENT_STRENGTH_GAP}+ above you)`, (game) => (gap(game) ?? 0) > OPPONENT_STRENGTH_GAP],
      [`Similar (within ${OPPONENT_STRENGTH_GAP})`, (game) => gap(game) !== undefined && Math.abs(gap(game) as number) <= OPPONENT_STRENGTH_GAP],
      [`Weaker (${OPPONENT_STRENGTH_GAP}+ below you)`, (game) => (gap(game) ?? 0) < -OPPONENT_STRENGTH_GAP],
      ['Rating unknown', (game) => gap(game) === undefined],
    ]),
    opponentType: groupRows(games, [
      ['Bots', (game) => game.opponentType === 'bot'],
      ['People', (game) => game.opponentType === 'human'],
      ['Unknown', (game) => game.opponentType === 'unknown'],
    ]),
    color: groupRows(games, [
      ['As White', (game) => game.myColor === 'white'],
      ['As Black', (game) => game.myColor === 'black'],
    ]),
  };
}

export function gameSummaries(games: PlayerGameFacts[], recentIds: Set<string>): GameSummary[] {
  return games.map((game) => {
    const errors = game.moves.filter((move) => move.isError);
    const worst = [...errors].sort((a, b) => b.cpl - a.cpl || (b.evalBeforeCp - b.evalAfterCp) - (a.evalBeforeCp - a.evalAfterCp))[0];
    const outcomes = game.moves.flatMap((move) => (move.opportunity ? [move.opportunity.outcome] : []));
    const per100 = (count: number): number => round1((100 * count) / game.moves.length);

    return {
      jobId: game.jobId,
      date: game.date,
      opponent: game.opponent,
      opponentElo: game.opponentElo,
      opponentType: game.opponentType,
      color: game.myColor,
      outcome: game.outcome,
      accuracy: game.accuracy,
      errorsPer100Moves: per100(errors.length),
      blundersPer100Moves: per100(game.moves.filter((move) => move.label === 'Blunder').length),
      eco: game.eco,
      worst: worst ? { ply: worst.ply, san: worst.san, bestSan: worst.bestSan, cpl: worst.cpl } : undefined,
      decisive: game.decisive ? { ply: game.decisive.ply, san: game.decisive.san, phase: game.decisive.phase } : undefined,
      tacticsMissed: outcomes.filter((outcome) => outcome === 'missed').length,
      tacticsFound: outcomes.filter((outcome) => outcome === 'found').length,
      recent: recentIds.has(game.jobId),
    };
  });
}

function clampRecent(value: number | undefined): number {
  if (value === undefined || !Number.isFinite(value)) {
    return DEFAULT_RECENT_GAMES;
  }

  return Math.min(MAX_RECENT_GAMES, Math.max(MIN_RECENT_GAMES, Math.floor(value)));
}

/**
 * Builds the insights report from stored analyses. Everything is recomputed from the games on every call, so a weakness
 * appears when the data shows it and moves to `recovered` once the most recent games no longer show it.
 * `playerOverride` (the `?player=` query) wins over the environment; with neither, the most frequent name is used.
 */
export function computeInsights(
  records: PersistedAnalysisRecord[],
  options: { playerOverride?: string; recentGames?: number; env?: NodeJS.ProcessEnv; now?: () => string } = {},
): InsightsReport {
  const override = options.playerOverride?.trim();
  const configured = configuredPlayerNames(override, options.env);
  const aliases = configured.length > 0 ? configured : inferMostFrequentPlayer(records.map((record) => record.result.game));
  const source = override ? 'query' : configured.length > 0 ? 'configured' : 'inferred';

  const extracted: PlayerGameFacts[] = [];
  const skipped: Array<{ jobId: string; reason: SkipReason }> = [];
  for (const record of records) {
    const facts = cachedFacts(record, aliases);
    if (typeof facts === 'string') {
      skipped.push({ jobId: record.jobId, reason: facts });
    } else {
      extracted.push(facts);
    }
  }

  const games = sortChronologically(extracted);
  const recentCount = clampRecent(options.recentGames);
  const progressAvailable = games.length >= recentCount + MIN_BASELINE_GAMES;
  const recent = progressAvailable ? games.slice(-recentCount) : [];
  const baseline = progressAvailable ? games.slice(0, -recentCount) : [];
  const recentIds = new Set(recent.map((game) => game.jobId));

  const report: InsightsReport = {
    player: { names: aliases, source },
    generatedAt: (options.now ?? (() => new Date().toISOString()))(),
    gamesConsidered: games.length,
    gamesSkipped: skipped,
    summary: summarize(games),
    recentSummary: summarize(recent),
    baselineSummary: summarize(baseline),
    window: { recentGames: recent.length, recentFrom: recent[0]?.date, baselineGames: baseline.length, progressAvailable },
    insights: [],
    recovered: [],
    emerging: [],
    timeline: timeline(games, recentIds),
    breakdowns: breakdowns(games),
    games: gameSummaries(games, recentIds).reverse(),
  };

  if (games.length < MIN_GAMES_FOR_INSIGHTS) {
    report.needMoreGames = { have: games.length, need: MIN_GAMES_FOR_INSIGHTS };
    return report;
  }

  const allEvals = evaluateAll(games, 'strict');
  const recentEvals = new Map(progressAvailable ? evaluateAll(recent, 'recent').map((e) => [e.id, e]) : []);
  const baselineEvals = new Map(progressAvailable ? evaluateAll(baseline, 'recent').map((e) => [e.id, e]) : []);
  const allById = new Map(allEvals.map((e) => [e.id, e]));
  const windowGames = { all: games.length, recent: recent.length, baseline: baseline.length };

  for (const evaluation of allEvals) {
    if (!evaluation.triggered || !evaluation.insight) {
      continue;
    }

    if (!progressAvailable) {
      report.insights.push(evaluation.insight);
      continue;
    }

    const progress = progressFor(evaluation.insight, evaluation, recentEvals.get(evaluation.id), baselineEvals.get(evaluation.id), windowGames);
    const withProgress = { ...evaluation.insight, progress };
    (progress.status === 'recovered' ? report.recovered : report.insights).push(withProgress);
  }

  if (progressAvailable) {
    const activeIds = new Set(allEvals.filter((e) => e.triggered).map((e) => e.id));
    for (const evaluation of recentEvals.values()) {
      if (evaluation.emerging && evaluation.insight && !activeIds.has(evaluation.id) && evaluation.evidence >= evaluation.minEvidence) {
        const progress: Progress = {
          direction: evaluation.direction,
          overall: windowValue(allById.get(evaluation.id), games.length),
          recent: windowValue(evaluation, recent.length),
          baseline: windowValue(baselineEvals.get(evaluation.id), baseline.length),
          status: 'emerging',
          note: `New in your last ${recent.length} games: ${evaluation.insight.metric.name} is ${evaluation.metric ?? 'n/a'}${evaluation.insight.metric.unit === 'percent' ? '%' : ''} there vs ${baselineEvals.get(evaluation.id)?.metric ?? 'n/a'}${evaluation.insight.metric.unit === 'percent' ? '%' : ''} before.`,
        };
        report.emerging.push({ ...evaluation.insight, confidence: 'low', progress });
      }
    }
  }

  const byScore = (a: Insight, b: Insight): number => b.score - a.score;
  report.insights.sort(byScore);
  report.recovered.sort(byScore);
  report.emerging.sort(byScore);
  return report;
}
