import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import type { AnalyzedMove, GamePhase, RawAnalysisResult } from '../../src/analysis/dto/AnalysisResult';
import { breakdowns, computeInsights, gameSummaries } from '../../src/insights/computeInsights';
import { extractGameFacts } from '../../src/insights/facts';
import {
  confidenceFor,
  evaluateConversion,
  evaluateEarlyErrors,
  evaluateErrorsWhenAhead,
  evaluateLosses,
  evaluateMissedTactics,
  evaluatePhases,
  evaluatePieces,
  evaluateTactics,
  positionContext,
} from '../../src/insights/generators';
import type { PatternEval } from '../../src/insights/generators';
import { isTacticConfirmed } from '../../src/insights/tactics';
import type { PlayerGameFacts } from '../../src/insights/types';
import type { PersistedAnalysisRecord } from '../../src/storage/AnalysisResultStore';

// White queen on d1 is left en prise: the line is black taking it for free, then a quiet reply.
const CONFIRMING_LINE = { fen: '4k3/8/8/8/8/8/3q4/3QK3 b - - 0 1', line: ['d2d1'] };

interface MoveSpec { phase: GamePhase; error?: boolean; before?: number; after?: number; cpl?: number; san?: string; fen?: string; bestLine?: string[] }

function analyzedMove(ply: number, color: 'w' | 'b', spec: MoveSpec): AnalyzedMove {
  const error = spec.error ?? false;
  return {
    ply, san: spec.san ?? `m${ply}`, uciMove: 'a2a3', color, fenBefore: spec.fen ?? `fen${ply}`, fenAfter: `fen${ply + 1}`, bestMove: spec.bestLine?.[0] ?? 'e2e4', pv: [],
    evalBefore: { kind: 'cp', value: spec.before ?? 0 },
    evalAfter: { kind: 'cp', value: spec.after ?? 0 },
    evalBestAfter: { kind: 'cp', value: 0 },
    cpl: spec.cpl ?? (error ? 200 : 5),
    label: error ? 'Mistake' : 'Best',
    gamePhase: spec.phase, isCritical: false, criticalReasons: [], evalSwingCp: 0,
    coaching: spec.bestLine
      ? { type: 'bad_move', primaryReason: 'x', reasonCodes: [], scoreGapCp: 0, bestLine: spec.bestLine, playedLine: [], sequenceLength: 1 }
      : undefined,
  };
}

function record(id: string, options: { me?: 'w' | 'b'; result?: string; depth?: number; moves: MoveSpec[]; date?: string; headers?: Record<string, string> }): PersistedAnalysisRecord {
  const me = options.me ?? 'w';
  const moves: AnalyzedMove[] = [];
  options.moves.forEach((spec, index) => {
    const ply = index * 2 + (me === 'w' ? 1 : 2);
    moves.push(analyzedMove(ply, me, spec));
    moves.push(analyzedMove(ply + 1, me === 'w' ? 'b' : 'w', { phase: spec.phase }));
  });
  const depth = options.depth ?? 10;
  const result = {
    game: { white: me === 'w' ? 'Me' : 'Bot', black: me === 'w' ? 'Bot' : 'Me', result: options.result ?? '1-0', headers: { White: me === 'w' ? 'Me' : 'Bot', Black: me === 'w' ? 'Bot' : 'Me', Date: options.date ?? '2026.03.01', ...options.headers } },
    settings: { depth, deepDepth: depth + 6, deepReanalyzedPlies: 0, cache: { hits: 0, misses: 0, size: 0 } },
    moves,
    summary: { accuracyWhite: 80, accuracyBlack: 70, counts: {}, criticalMoments: 0, phases: {} },
  } as unknown as RawAnalysisResult;
  return { jobId: id, createdAt: 'c', completedAt: '2026-03-01T00:00:00.000Z', analysisVersion: 2, result };
}

/** `perPhase` own moves in each phase, the first `errors[phase]` of them errors. */
function phasedMoves(errors: Record<GamePhase, number>, perPhase = 10): MoveSpec[] {
  return (['opening', 'middlegame', 'endgame'] as GamePhase[]).flatMap((phase) =>
    Array.from({ length: perPhase }, (_, i) => ({ phase, error: i < errors[phase] })));
}

function facts(records: PersistedAnalysisRecord[]): PlayerGameFacts[] {
  return records.map((r) => extractGameFacts(r, ['me'])).filter((f): f is PlayerGameFacts => typeof f !== 'string');
}

describe('extractGameFacts', () => {
  it('keeps only own moves, maps outcome and accuracy for Black', () => {
    const result = extractGameFacts(record('g1', { me: 'b', result: '0-1', moves: phasedMoves({ opening: 0, middlegame: 0, endgame: 0 }, 2) }), ['me']);
    assert.ok(typeof result !== 'string');
    assert.equal(result.myColor, 'black');
    assert.equal(result.outcome, 'win');
    assert.equal(result.accuracy, 70);
    assert.equal(result.opponent, 'Bot');
    assert.equal(result.moves.length, 6);
    assert.ok(result.moves.every((move) => move.ply % 2 === 0));
  });

  it('skips unknown players and low-depth games', () => {
    assert.equal(extractGameFacts(record('g1', { moves: phasedMoves({ opening: 0, middlegame: 0, endgame: 0 }, 1) }), ['someone-else']), 'player_not_found');
    assert.equal(extractGameFacts(record('g2', { depth: 6, moves: phasedMoves({ opening: 0, middlegame: 0, endgame: 0 }, 1) }), ['me']), 'low_depth');
  });
});

describe('pattern evaluators', () => {
  const games = (n: number, errors: Record<GamePhase, number>) => facts(Array.from({ length: n }, (_, i) => record(`g${i}`, { moves: phasedMoves(errors) })));
  const find = (evals: PatternEval[], id: string): PatternEval => evals.find((e) => e.id === id) as PatternEval;

  it('triggers the phase weakness only when it stands out and the sample is large enough', () => {
    const evals = evaluatePhases(games(6, { opening: 1, middlegame: 5, endgame: 1 }), 'strict');
    const middlegame = find(evals, 'phase:middlegame');
    assert.equal(middlegame.triggered, true);
    assert.equal(middlegame.metric, 50);
    assert.equal(middlegame.insight?.title, 'Middlegame is your weakest phase');
    assert.equal(find(evals, 'phase:opening').triggered, false);

    assert.ok(evaluatePhases(games(6, { opening: 3, middlegame: 3, endgame: 3 }), 'strict').every((e) => !e.triggered));
    assert.ok(evaluatePhases(games(4, { opening: 1, middlegame: 5, endgame: 1 }), 'strict').every((e) => !e.triggered));
    assert.equal(find(evaluatePhases(games(3, { opening: 1, middlegame: 5, endgame: 1 }), 'recent'), 'phase:middlegame').triggered, true);
  });

  it('marks a phase as released only when it is clearly below the others', () => {
    const clearlyBetter = find(evaluatePhases(games(5, { opening: 3, middlegame: 1, endgame: 3 }), 'recent'), 'phase:middlegame');
    assert.equal(clearlyBetter.released, true);
    const borderline = find(evaluatePhases(games(5, { opening: 3, middlegame: 3, endgame: 3 }), 'recent'), 'phase:middlegame');
    assert.equal(borderline.triggered, false);
    assert.equal(borderline.released, false);
  });

  it('reports early first errors only when they are common', () => {
    const early = facts(Array.from({ length: 6 }, (_, i) => record(`e${i}`, { moves: [{ phase: 'opening', error: true }, ...phasedMoves({ opening: 0, middlegame: 0, endgame: 0 }, 3)] })));
    assert.equal(evaluateEarlyErrors(early, 'strict').triggered, true);
    const late = facts(Array.from({ length: 6 }, (_, i) => record(`l${i}`, { moves: [...Array.from({ length: 12 }, () => ({ phase: 'opening' as GamePhase })), { phase: 'middlegame', error: true }] })));
    assert.equal(evaluateEarlyErrors(late, 'strict').triggered, false);
  });

  it('counts conversion and picks the turning point of games that were not won', () => {
    const converted = Array.from({ length: 4 }, (_, i) => record(`w${i}`, { moves: [{ phase: 'middlegame', before: 400, after: 400 }] }));
    const thrown = record('lost', { result: '0-1', moves: [{ phase: 'middlegame', before: 400, after: 350 }, { phase: 'middlegame', error: true, before: 450, after: -100, cpl: 550 }, { phase: 'endgame', before: -100, after: -300 }] });
    const evaluation = evaluateConversion(facts([...converted, thrown]), 'strict');
    assert.equal(evaluation.metric, 80);
    assert.equal(evaluation.insight?.sample.occurrences, 1);
    assert.equal(evaluation.insight?.examples[0].jobId, 'lost');
    assert.equal(evaluation.insight?.examples[0].ply, 3);
    assert.equal(evaluateConversion(facts(converted.slice(0, 3)), 'strict').triggered, false);
  });

  it('flags errors made when already better, not when equal', () => {
    const ahead = facts(Array.from({ length: 5 }, (_, i) => record(`a${i}`, { moves: Array.from({ length: 3 }, () => ({ phase: 'middlegame' as GamePhase, error: true, before: 300, after: 50 })) })));
    assert.equal(evaluateErrorsWhenAhead(ahead, 'strict').metric, 100);
    const equal = facts(Array.from({ length: 5 }, (_, i) => record(`q${i}`, { moves: Array.from({ length: 3 }, () => ({ phase: 'middlegame' as GamePhase, error: true, before: 0, after: -200 })) })));
    assert.equal(evaluateErrorsWhenAhead(equal, 'strict').triggered, false);
  });

  it('counts only confirmed tactics and honours strict versus recent thresholds', () => {
    const withTactics = (confirmed: boolean) => facts(Array.from({ length: 4 }, (_, i) => {
      const r = record(`t${i}`, { moves: Array.from({ length: 10 }, (_v, j) => ({ phase: 'middlegame' as GamePhase, error: j < 2 })) });
      r.result.moves.forEach((m) => {
        if (m.label === 'Mistake') m.coaching = { type: 'bad_move', primaryReason: 'x', reasonCodes: ['allows_fork'], scoreGapCp: 200, bestLine: [], playedLine: [], sequenceLength: 1, tacticalTheme: { theme: 'fork', attackedPiece: 'rook' }, threatLine: confirmed ? CONFIRMING_LINE.line : [] };
        if (m.label === 'Mistake') { m.fenAfter = CONFIRMING_LINE.fen; }
      });
      return r;
    }));
    const confirmedGames = withTactics(true);
    const fork = evaluateTactics(confirmedGames, 'strict').find((e) => e.id === 'tactic:fork') as PatternEval;
    assert.equal(fork.triggered, true);
    assert.equal(fork.insight?.kind, 'tactic_vulnerability');
    assert.equal(fork.insight?.sample.occurrences, 8);

    const unconfirmed = evaluateTactics(withTactics(false), 'strict').find((e) => e.id === 'tactic:fork') as PatternEval;
    assert.equal(unconfirmed.triggered, false);
    assert.equal(unconfirmed.metric, 0);

    const recentOne = evaluateTactics(confirmedGames.slice(0, 1), 'recent').find((e) => e.id === 'tactic:fork') as PatternEval;
    assert.equal(recentOne.triggered, true);
    assert.equal(recentOne.released, false);
  });

  it('buckets position context and confidence', () => {
    assert.equal(positionContext(700), 'decided_winning');
    assert.equal(positionContext(200), 'better');
    assert.equal(positionContext(0), 'equal');
    assert.equal(positionContext(-200), 'worse');
    assert.equal(positionContext(-900), 'decided_losing');
    assert.equal(confidenceFor(20, 6), 'high');
    assert.equal(confidenceFor(9, 3), 'medium');
    assert.equal(confidenceFor(20, 2), 'low');
  });
});

describe('tactic confirmation', () => {
  it('confirms when the reply line costs the owner material and not otherwise', () => {
    assert.equal(isTacticConfirmed(CONFIRMING_LINE.fen, CONFIRMING_LINE.line, 'w'), true);
    assert.equal(isTacticConfirmed(CONFIRMING_LINE.fen, CONFIRMING_LINE.line, 'b'), false);
    assert.equal(isTacticConfirmed(CONFIRMING_LINE.fen, [], 'w'), false);
    assert.equal(isTacticConfirmed(CONFIRMING_LINE.fen, ['zzzz'], 'w'), false);
  });
});

describe('computeInsights', () => {
  const rec = (i: number, extra: Partial<Parameters<typeof record>[1]> = {}) => record(`g${i}`, { moves: phasedMoves({ opening: 1, middlegame: 5, endgame: 1 }), ...extra });

  it('asks for more games below the minimum and still returns the summary', () => {
    const report = computeInsights([rec(0), rec(1)], { env: {} as NodeJS.ProcessEnv });
    assert.deepEqual(report.needMoreGames, { have: 2, need: 3 });
    assert.equal(report.insights.length, 0);
    assert.equal(report.summary.games, 2);
  });

  it('resolves the player from config, query or inference and reports skipped games', () => {
    const records = [rec(0), rec(1), rec(2), rec(3), rec(4), rec(5), rec(6, { depth: 6 })];
    const inferred = computeInsights(records, { env: {} as NodeJS.ProcessEnv });
    assert.equal(inferred.player.source, 'inferred');
    assert.deepEqual(inferred.gamesSkipped, [{ jobId: 'g6', reason: 'low_depth' }]);
    assert.equal(computeInsights(records, { env: { PLAYER_NAMES: 'me' } as NodeJS.ProcessEnv }).player.source, 'configured');
    assert.equal(computeInsights(records, { playerOverride: 'me', env: {} as NodeJS.ProcessEnv }).player.source, 'query');
    assert.equal(computeInsights(records, { playerOverride: 'nobody', env: {} as NodeJS.ProcessEnv }).gamesConsidered, 0);
  });

  it('returns insights ranked by score', () => {
    const report = computeInsights([0, 1, 2, 3, 4, 5].map((i) => rec(i)), { playerOverride: 'me', env: {} as NodeJS.ProcessEnv });
    assert.ok(report.insights.length >= 1);
    const scores = report.insights.map((insight) => insight.score);
    assert.deepEqual(scores, [...scores].sort((a, b) => b - a));
    assert.equal(report.insights[0].id, 'phase:middlegame');
  });
});

describe('progression', () => {
  const day = (i: number): string => `2026.03.${String(i + 1).padStart(2, '0')}`;
  const series = (specs: Array<Record<GamePhase, number>>): PersistedAnalysisRecord[] =>
    specs.map((errors, i) => record(`g${i}`, { moves: phasedMoves(errors), date: day(i) }));
  const bad = { opening: 1, middlegame: 5, endgame: 1 };
  const fixed = { opening: 2, middlegame: 0, endgame: 2 };
  const env = {} as NodeJS.ProcessEnv;
  const status = (report: ReturnType<typeof computeInsights>, id: string): string | undefined =>
    [...report.insights, ...report.recovered, ...report.emerging].find((i) => i.id === id)?.progress?.status;

  it('moves a weakness to recovered when the recent games clearly no longer show it', () => {
    const records = series([...Array(8).fill(bad), ...Array(5).fill(fixed)]);
    const report = computeInsights(records, { playerOverride: 'me', recentGames: 5, env });

    assert.equal(report.window.progressAvailable, true);
    assert.equal(report.window.recentGames, 5);
    assert.equal(report.window.baselineGames, 8);
    assert.equal(report.recovered.map((i) => i.id).includes('phase:middlegame'), true);
    assert.equal(report.insights.map((i) => i.id).includes('phase:middlegame'), false);
    assert.equal(status(report, 'phase:middlegame'), 'recovered');
  });

  it('keeps a weakness active and reports it as persistent when the recent games still show it', () => {
    const report = computeInsights(series(Array(13).fill(bad)), { playerOverride: 'me', recentGames: 5, env });
    assert.equal(status(report, 'phase:middlegame'), 'persistent');
    assert.equal(report.recovered.length, 0);
  });

  it('reports a weakness that only the recent games show as emerging with low confidence', () => {
    const calm = { opening: 2, middlegame: 2, endgame: 2 };
    const report = computeInsights(series([...Array(40).fill(calm), ...Array(5).fill(bad)]), { playerOverride: 'me', recentGames: 5, env });
    const emerging = report.emerging.find((i) => i.id === 'phase:middlegame');
    assert.ok(emerging);
    assert.equal(emerging.confidence, 'low');
    assert.equal(emerging.progress?.status, 'emerging');
  });

  it('has no progression until there are enough games before the recent window, and clamps the window', () => {
    const few = computeInsights(series(Array(6).fill(bad)), { playerOverride: 'me', recentGames: 5, env });
    assert.equal(few.window.progressAvailable, false);
    assert.equal(few.recovered.length + few.emerging.length, 0);
    assert.ok(few.insights.every((i) => i.progress === undefined));

    const clamped = computeInsights(series(Array(30).fill(bad)), { playerOverride: 'me', recentGames: 1, env });
    assert.equal(clamped.window.recentGames, 3);
  });

  it('orders games by played date then upload time and flags the recent ones in the timeline', () => {
    const records = series(Array(8).fill(bad));
    records.reverse();
    const report = computeInsights(records, { playerOverride: 'me', recentGames: 3, env });
    assert.deepEqual(report.timeline.map((point) => point.jobId), ['g0', 'g1', 'g2', 'g3', 'g4', 'g5', 'g6', 'g7']);
    assert.deepEqual(report.timeline.filter((point) => point.recent).map((point) => point.jobId), ['g5', 'g6', 'g7']);
    assert.equal(report.window.recentFrom, '2026-03-06');
    assert.equal(report.recentSummary.games, 3);
    assert.equal(report.baselineSummary.games, 5);
  });
});

describe('progression overall value', () => {
  it('gives an emerging weakness its all-games value, not the recent window value', () => {
    const calm = { opening: 2, middlegame: 2, endgame: 2 };
    const bad = { opening: 1, middlegame: 5, endgame: 1 };
    const specs = [...Array(40).fill(calm), ...Array(5).fill(bad)];
    const records = specs.map((errors, i) => record(`g${i}`, { moves: phasedMoves(errors), date: `2026.03.${String(i + 1).padStart(2, '0')}` }));
    const report = computeInsights(records, { playerOverride: 'me', recentGames: 5, env: {} as NodeJS.ProcessEnv });
    const emerging = report.emerging.find((i) => i.id === 'phase:middlegame');
    assert.ok(emerging?.progress);
    assert.equal(emerging.progress.recent.value, 50);
    assert.ok((emerging.progress.overall.value ?? 0) < 30);
    assert.equal(emerging.progress.overall.games, 45);
  });
});


const MATE_IN_ONE = '6k1/5ppp/8/8/8/8/8/R3K3 w - - 0 1';

describe('missed tactics, pieces, losses, breakdowns and summaries', () => {
  const env = {} as NodeJS.ProcessEnv;
  const mateChance = (cpl: number): MoveSpec => ({ phase: 'middlegame', fen: MATE_IN_ONE, bestLine: ['a1a8'], san: 'Ra2', error: cpl > 100, cpl });
  const quiet: MoveSpec = { phase: 'middlegame' };

  it('counts missed and found tactics, and counts a combination once', () => {
    const games = facts(Array.from({ length: 6 }, (_, i) =>
      record(`m${i}`, { moves: [mateChance(300), mateChance(300), mateChance(300), mateChance(0), quiet] })));
    const evals = evaluateMissedTactics(games, 'strict');
    const any = evals.find((e) => e.id === 'missed:tactics') as PatternEval;
    assert.equal(any.triggered, true);
    assert.equal(any.metric, 75);
    assert.equal(any.insight?.sample.occurrences, 18);
    assert.equal(any.insight?.examples[0].bestSan, 'Ra8#');
    assert.equal(any.insight?.examples[0].note, 'Missed mate in 1');
    assert.equal((evals.find((e) => e.id === 'missed:mate') as PatternEval).triggered, true);

    const chained = facts([record('c', { moves: [mateChance(0), mateChance(0), mateChance(0)] })]);
    assert.equal(chained[0].moves.filter((move) => move.opportunity).length, 1);
  });

  it('does not report missed tactics when the owner usually finds them', () => {
    const games = facts(Array.from({ length: 6 }, (_, i) =>
      record(`f${i}`, { moves: [mateChance(0), quiet, mateChance(0), quiet, mateChance(0), quiet, mateChance(0), quiet] })));
    assert.equal((evaluateMissedTactics(games, 'strict').find((e) => e.id === 'missed:tactics') as PatternEval).triggered, false);
  });

  it('finds the piece whose moves go wrong most often', () => {
    const games = facts(Array.from({ length: 5 }, (_, i) =>
      record(`p${i}`, { moves: [
        ...Array.from({ length: 12 }, () => ({ phase: 'middlegame' as GamePhase, san: 'Bd3', error: true })),
        ...Array.from({ length: 12 }, () => ({ phase: 'middlegame' as GamePhase, san: 'Nf3' })),
        ...Array.from({ length: 12 }, () => ({ phase: 'middlegame' as GamePhase, san: 'e4' })),
      ] })));
    const bishop = evaluatePieces(games, 'strict').find((e) => e.id === 'piece:B') as PatternEval;
    assert.equal(bishop.triggered, true);
    assert.equal(bishop.insight?.metric.baseline, 0);
    assert.equal(bishop.insight?.kind, 'piece_errors');
    assert.equal(evaluatePieces(games, 'strict').find((e) => e.id === 'piece:N')?.triggered, false);
  });

  it('shows where losses are decided', () => {
    const decided = (id: string, phase: GamePhase) => record(id, { result: '0-1', moves: [quiet, { phase, error: true, before: 20, after: -500, cpl: 520 }, quiet] });
    const lossGames = facts([decided('l0', 'opening'), decided('l1', 'opening'), decided('l2', 'opening'), decided('l3', 'middlegame'), decided('l4', 'endgame')]);
    assert.equal(lossGames[0].decisive?.ply, 3);
    const opening = evaluateLosses(lossGames, 'strict').find((e) => e.id === 'loss:opening') as PatternEval;
    assert.equal(opening.triggered, true);
    assert.equal(opening.metric, 60);
    assert.equal(evaluateLosses(lossGames, 'strict').find((e) => e.id === 'loss:endgame')?.triggered, false);
    assert.equal(facts([record('w', { result: '1-0', moves: [quiet, { phase: 'opening', error: true, before: 20, after: -500, cpl: 520 }] })])[0].decisive, undefined);
  });

  it('groups results by opponent strength, type and colour', () => {
    const games = facts([
      record('a', { headers: { WhiteElo: '700', BlackElo: '900', Event: 'Play vs Bot' }, moves: [quiet] }),
      record('b', { headers: { WhiteElo: '700', BlackElo: '720', Event: 'Live Chess', Black: 'Alice' }, result: '0-1', moves: [quiet] }),
      record('c', { me: 'b', headers: { WhiteElo: '500', BlackElo: '700', Event: 'Live Chess', White: 'Bob' }, result: '0-1', moves: [quiet] }),
      record('d', { headers: { Black: 'Carol' }, moves: [quiet] }),
    ]);
    const result = breakdowns(games);
    const row = (rows: ReturnType<typeof breakdowns>['opponentStrength'], prefix: string) => rows.find((r) => r.label.startsWith(prefix));
    assert.equal(row(result.opponentStrength, 'Stronger')?.games, 1);
    assert.equal(row(result.opponentStrength, 'Similar')?.losses, 1);
    assert.equal(row(result.opponentStrength, 'Weaker')?.winRate, 100);
    assert.equal(row(result.opponentStrength, 'Rating unknown')?.games, 1);
    assert.equal(result.opponentType.find((r) => r.label === 'Bots')?.games, 1);
    assert.equal(result.opponentType.find((r) => r.label === 'People')?.games, 2);
    assert.equal(result.opponentType.find((r) => r.label === 'Unknown')?.games, 1);
    assert.equal(result.color.find((r) => r.label === 'As Black')?.games, 1);
  });

  it('summarises each game with its worst move and decisive mistake', () => {
    const games = facts([record('s', { result: '0-1', moves: [quiet, { phase: 'opening', error: true, before: 0, after: -400, cpl: 400, san: 'Qh5' }, { phase: 'middlegame', error: true, cpl: 150 }] })]);
    const [summary] = gameSummaries(games, new Set(['s']));
    assert.equal(summary.worst?.san, 'Qh5');
    assert.equal(summary.worst?.cpl, 400);
    assert.equal(summary.decisive?.san, 'Qh5');
    assert.equal(summary.recent, true);
    assert.equal(summary.opponentType, 'bot');
  });

  it('serves cached facts but notices when a game changes', () => {
    const first = record('cache', { moves: [quiet, { phase: 'opening', error: true, cpl: 300 }] });
    const a = computeInsights([first], { playerOverride: 'me', env });
    const b = computeInsights([first], { playerOverride: 'me', env });
    assert.deepEqual(a.summary, b.summary);

    const changed = record('cache', { moves: [quiet, quiet] });
    const c = computeInsights([changed], { playerOverride: 'me', env });
    assert.notEqual(c.summary.errorsPer100Moves, a.summary.errorsPer100Moves);
  });
});
