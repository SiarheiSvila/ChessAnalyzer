import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import type { AnalyzedMove } from '../../src/analysis/dto/AnalysisResult';
import { decodeLegacyBestAfter, rescoreMove, rescoreMoves } from '../../src/analysis/Rescore';

function move(overrides: Partial<AnalyzedMove>): AnalyzedMove {
  return {
    ply: 1,
    san: 'e4',
    uciMove: 'e2e4',
    color: 'w',
    fenBefore: '',
    fenAfter: '',
    bestMove: 'e2e4',
    evalBefore: { kind: 'cp', value: 20 },
    evalAfter: { kind: 'cp', value: 20 },
    evalBestAfter: { kind: 'cp', value: 20 },
    pv: [],
    cpl: 0,
    label: 'Best',
    gamePhase: 'opening',
    isCritical: false,
    criticalReasons: [],
    evalSwingCp: 0,
    ...overrides,
  };
}

describe('Rescore', () => {
  it('decodes legacy mate-encoded evalBestAfter and leaves real cp alone', () => {
    assert.deepEqual(decodeLegacyBestAfter({ kind: 'cp', value: 96_000 }), { kind: 'mate', value: 4 });
    assert.deepEqual(decodeLegacyBestAfter({ kind: 'cp', value: -88_000 }), { kind: 'mate', value: -12 });
    assert.deepEqual(decodeLegacyBestAfter({ kind: 'cp', value: 7_215 }), { kind: 'cp', value: 7_215 });
    assert.deepEqual(decodeLegacyBestAfter({ kind: 'cp', value: 340 }), { kind: 'cp', value: 340 });
    assert.deepEqual(decodeLegacyBestAfter({ kind: 'mate', value: 3 }), { kind: 'mate', value: 3 });
  });

  it('flips only Black evalBefore when rescoring v1 data', () => {
    const black = rescoreMove(move({ color: 'b', evalBefore: { kind: 'cp', value: 300 } }), 1);
    const white = rescoreMove(move({ color: 'w', evalBefore: { kind: 'cp', value: 300 } }), 1);
    assert.deepEqual(black.evalBefore, { kind: 'cp', value: -300 });
    assert.deepEqual(white.evalBefore, { kind: 'cp', value: 300 });
  });

  it('does not touch evalBefore or evalBestAfter for v2 data', () => {
    const rescored = rescoreMove(move({ color: 'b', evalBefore: { kind: 'cp', value: 300 }, evalBestAfter: { kind: 'cp', value: 96_000 } }), 2);
    assert.deepEqual(rescored.evalBefore, { kind: 'cp', value: 300 });
    assert.deepEqual(rescored.evalBestAfter, { kind: 'cp', value: 96_000 });
  });

  it('stops calling a slower mate for the mover a blunder', () => {
    const rescored = rescoreMove(
      move({
        color: 'w',
        evalBefore: { kind: 'mate', value: 10 },
        evalAfter: { kind: 'mate', value: 18 },
        evalBestAfter: { kind: 'cp', value: 90_000 },
        cpl: 72_000,
        label: 'Blunder',
      }),
      1,
    );
    assert.equal(rescored.cpl, 8);
    assert.equal(rescored.label, 'Best');
  });

  it('keeps a real blunder into mate against the mover at the cpl ceiling', () => {
    const rescored = rescoreMove(
      move({ evalBefore: { kind: 'cp', value: 150 }, evalAfter: { kind: 'mate', value: -4 }, evalBestAfter: { kind: 'cp', value: 150 } }),
      2,
    );
    assert.equal(rescored.cpl, 1000);
    assert.equal(rescored.label, 'Blunder');
    assert.ok(rescored.isCritical);
  });

  it('rebuilds the summary from rescored moves', () => {
    const { summary } = rescoreMoves(
      [
        move({ color: 'w' }),
        move({ ply: 2, color: 'b', evalAfter: { kind: 'cp', value: -400 }, evalBestAfter: { kind: 'cp', value: 20 } }),
      ],
      2,
    );
    assert.equal(summary.counts.white.best, 1);
    assert.equal(summary.counts.black.blunder, 1);
    assert.equal(summary.criticalMoments, 1);
  });
});
