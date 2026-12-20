import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import type { AnalyzedMove, GamePhase, RawAnalysisResult } from '../../src/analysis/dto/AnalysisResult';
import { computeInsights } from '../../src/insights/computeInsights';
import { extractGameFacts } from '../../src/insights/facts';
import { advantageConversion, confidenceFor, earlyErrors, errorsFromGoodPositions, phaseWeakness, positionContext } from '../../src/insights/generators';
import type { PlayerGameFacts } from '../../src/insights/types';
import type { PersistedAnalysisRecord } from '../../src/storage/AnalysisResultStore';

interface MoveSpec { phase: GamePhase; error?: boolean; before?: number; after?: number; cpl?: number }

function analyzedMove(ply: number, color: 'w' | 'b', spec: MoveSpec): AnalyzedMove {
  const error = spec.error ?? false;
  return {
    ply, san: `m${ply}`, uciMove: 'a2a3', color, fenBefore: `fen${ply}`, fenAfter: `fen${ply + 1}`, bestMove: 'e2e4', pv: [],
    evalBefore: { kind: 'cp', value: spec.before ?? 0 },
    evalAfter: { kind: 'cp', value: spec.after ?? 0 },
    evalBestAfter: { kind: 'cp', value: 0 },
    cpl: spec.cpl ?? (error ? 200 : 5),
    label: error ? 'Mistake' : 'Best',
    gamePhase: spec.phase, isCritical: false, criticalReasons: [], evalSwingCp: 0,
  };
}

function record(id: string, options: { me?: 'w' | 'b'; result?: string; depth?: number; moves: MoveSpec[]; date?: string }): PersistedAnalysisRecord {
  const me = options.me ?? 'w';
  const moves: AnalyzedMove[] = [];
  options.moves.forEach((spec, index) => {
    const ply = index * 2 + (me === 'w' ? 1 : 2);
    moves.push(analyzedMove(ply, me, spec));
    moves.push(analyzedMove(ply + 1, me === 'w' ? 'b' : 'w', { phase: spec.phase }));
  });
  const depth = options.depth ?? 10;
  const result = {
    game: { white: me === 'w' ? 'Me' : 'Bot', black: me === 'w' ? 'Bot' : 'Me', result: options.result ?? '1-0', headers: { White: me === 'w' ? 'Me' : 'Bot', Black: me === 'w' ? 'Bot' : 'Me', Date: options.date ?? '2026.03.01' } },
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

describe('insight generators', () => {
  const games = (n: number, errors: Record<GamePhase, number>) => facts(Array.from({ length: n }, (_, i) => record(`g${i}`, { moves: phasedMoves(errors) })));

  it('finds the weakest phase only when it clearly stands out and has enough games', () => {
    const [insight] = phaseWeakness(games(6, { opening: 1, middlegame: 5, endgame: 1 }));
    assert.equal(insight.id, 'phase:middlegame');
    assert.equal(insight.metric.value, 50);
    assert.equal(insight.confidence, 'high');
    assert.ok(insight.examples.length > 0 && insight.examples.length <= 5);

    assert.deepEqual(phaseWeakness(games(6, { opening: 3, middlegame: 3, endgame: 3 })), []);
    assert.deepEqual(phaseWeakness(games(4, { opening: 1, middlegame: 5, endgame: 1 })), []);
  });

  it('reports early first errors only when they are common', () => {
    const early = facts(Array.from({ length: 6 }, (_, i) => record(`e${i}`, { moves: [{ phase: 'opening', error: true }, ...phasedMoves({ opening: 0, middlegame: 0, endgame: 0 }, 3)] })));
    assert.equal(earlyErrors(early)[0].kind, 'early_error');
    const late = facts(Array.from({ length: 6 }, (_, i) => record(`l${i}`, { moves: [...Array.from({ length: 12 }, () => ({ phase: 'opening' as GamePhase })), { phase: 'middlegame', error: true }] })));
    assert.deepEqual(earlyErrors(late), []);
  });

  it('counts conversion and picks the turning point of games that were not won', () => {
    const converted = Array.from({ length: 4 }, (_, i) => record(`w${i}`, { moves: [{ phase: 'middlegame', before: 400, after: 400 }] }));
    const thrown = record('lost', { result: '0-1', moves: [{ phase: 'middlegame', before: 400, after: 350 }, { phase: 'middlegame', error: true, before: 450, after: -100, cpl: 550 }, { phase: 'endgame', before: -100, after: -300 }] });
    const [insight] = advantageConversion(facts([...converted, thrown]));
    assert.equal(insight.metric.value, 80);
    assert.equal(insight.sample.occurrences, 1);
    assert.equal(insight.examples[0].jobId, 'lost');
    assert.equal(insight.examples[0].ply, 3);
    assert.deepEqual(advantageConversion(facts(converted.slice(0, 3))), []);
  });

  it('flags errors made when already better, not when equal', () => {
    const ahead = facts(Array.from({ length: 5 }, (_, i) => record(`a${i}`, { moves: Array.from({ length: 3 }, () => ({ phase: 'middlegame' as GamePhase, error: true, before: 300, after: 50 })) })));
    assert.equal(errorsFromGoodPositions(ahead)[0].metric.value, 100);
    const equal = facts(Array.from({ length: 5 }, (_, i) => record(`q${i}`, { moves: Array.from({ length: 3 }, () => ({ phase: 'middlegame' as GamePhase, error: true, before: 0, after: -200 })) })));
    assert.deepEqual(errorsFromGoodPositions(equal), []);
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
