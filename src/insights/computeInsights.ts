import { configuredPlayerNames, inferMostFrequentPlayer } from '../analysis/PlayerIdentity';
import type { PersistedAnalysisRecord } from '../storage/AnalysisResultStore';
import { extractGameFacts } from './facts';
import { advantageConversion, earlyErrors, errorsFromGoodPositions, phaseWeakness } from './generators';
import { MIN_GAMES_FOR_INSIGHTS } from './thresholds';
import type { InsightsReport, PerformanceSummary, PlayerGameFacts, SkipReason } from './types';

const round1 = (value: number): number => Math.round(value * 10) / 10;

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

/**
 * Builds the insights report from stored analyses. `playerOverride` (the `?player=` query) wins over the
 * environment; with neither, the most frequent name is used and the report says it was inferred.
 */
export function computeInsights(
  records: PersistedAnalysisRecord[],
  options: { playerOverride?: string; env?: NodeJS.ProcessEnv; now?: () => string } = {},
): InsightsReport {
  const override = options.playerOverride?.trim();
  const configured = configuredPlayerNames(override, options.env);
  const aliases = configured.length > 0 ? configured : inferMostFrequentPlayer(records.map((record) => record.result.game));
  const source = override ? 'query' : configured.length > 0 ? 'configured' : 'inferred';

  const games: PlayerGameFacts[] = [];
  const skipped: Array<{ jobId: string; reason: SkipReason }> = [];
  for (const record of records) {
    const facts = extractGameFacts(record, aliases);
    if (typeof facts === 'string') {
      skipped.push({ jobId: record.jobId, reason: facts });
    } else {
      games.push(facts);
    }
  }

  const report: InsightsReport = {
    player: { names: aliases, source },
    generatedAt: (options.now ?? (() => new Date().toISOString()))(),
    gamesConsidered: games.length,
    gamesSkipped: skipped,
    summary: summarize(games),
    insights: [],
  };

  if (games.length < MIN_GAMES_FOR_INSIGHTS) {
    report.needMoreGames = { have: games.length, need: MIN_GAMES_FOR_INSIGHTS };
    return report;
  }

  report.insights = [
    ...phaseWeakness(games),
    ...earlyErrors(games),
    ...advantageConversion(games),
    ...errorsFromGoodPositions(games),
  ].sort((a, b) => b.score - a.score);

  return report;
}
