import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { Chess } from 'chess.js';

import { GameAnalyzer } from '../../src/analysis/GameAnalyzer';
import { ReplayService } from '../../src/chess/ReplayService';
import { PositionEvaluator } from '../../src/analysis/PositionEvaluator';

class MockService {
  public callsByDepth = new Map<number, number>();
  private criticalFen = '';

  public setCriticalFen(fen: string): void {
    this.criticalFen = fen;
  }

  public async evaluateFen(fen: string, options?: { depth?: number }) {
    const depth = options?.depth ?? 0;
    this.callsByDepth.set(depth, (this.callsByDepth.get(depth) ?? 0) + 1);

    const board = new Chess(fen);
    const moves = board.moves({ verbose: true });
    const bestMove = moves.length > 0 ? `${moves[0].from}${moves[0].to}${moves[0].promotion ?? ''}` : '0000';

    const scoreValue = fen === this.criticalFen && depth === 8 ? 350 : 0;

    return {
      bestMove,
      info: {
        raw: 'info',
        depth,
        score: { kind: 'cp' as const, value: scoreValue },
        pv: [bestMove],
      },
    };
  }
}

describe('GameAnalyzer deep pass', () => {
  it('re-evaluates only flagged critical plies at deep depth', async () => {
    const pgn = '1. e4 e5 2. Nf3 Nc6';
    const replay = new ReplayService();
    const plies = replay.buildPlies(pgn);

    const service = new MockService();
    service.setCriticalFen(plies[plies.length - 1].fenAfter);

    const analyzer = new GameAnalyzer(new PositionEvaluator(service));
    const result = await analyzer.analyzePgn(pgn, {
      depth: 8,
      deepDepth: 14,
      enableDeepPass: true,
      criticalCplThreshold: 120,
    });

    assert.ok(result.settings.deepReanalyzedPlies >= 1);
    assert.ok((service.callsByDepth.get(14) ?? 0) >= result.settings.deepReanalyzedPlies);
    assert.equal(result.moves.length, 4);
  });

  it('skips deep pass when disabled', async () => {
    const service = new MockService();
    const analyzer = new GameAnalyzer(new PositionEvaluator(service));
    const result = await analyzer.analyzePgn('1. e4 e5 2. Nf3 Nc6', {
      depth: 8,
      deepDepth: 14,
      enableDeepPass: false,
    });

    assert.equal(result.settings.deepReanalyzedPlies, 0);
    assert.equal(service.callsByDepth.get(14) ?? 0, 0);
  });
});
describe('GameAnalyzer deep pass bound', () => {
  it('never re-analyses more plies than maxDeepPlies', async () => {
    class AlwaysSwingService {
      public async evaluateFen(fen: string, options?: { depth?: number }) {
        const board = new Chess(fen);
        const first = board.moves({ verbose: true })[0];
        const bestMove = first ? `${first.from}${first.to}${first.promotion ?? ''}` : '0000';
        const flip = fen.split(' ')[1] === 'w' ? 1 : -1;
        return { bestMove, info: { raw: 'info', depth: options?.depth ?? 0, score: { kind: 'cp' as const, value: 400 * flip * (fen.length % 2 === 0 ? 1 : -1) }, pv: [bestMove] } };
      }
    }

    const analyzer = new GameAnalyzer(new PositionEvaluator(new AlwaysSwingService()));
    const result = await analyzer.analyzePgn('1. e4 e5 2. Nf3 Nc6 3. Bb5 a6 4. Ba4 Nf6 5. O-O Be7 6. Re1 b5', {
      depth: 8,
      deepDepth: 12,
      enableDeepPass: true,
      maxDeepPlies: 3,
    });

    assert.equal(result.settings.deepReanalyzedPlies, 3);
    assert.equal(result.moves.length, 12);
  });
});
