import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

const helpers = require('../../public/ui-helpers.js');

describe('UI helpers', () => {
  it('buildMoveRows includes evaluation text for every move', () => {
    const moves = [
      { ply: 1, san: 'e4', color: 'w', label: 'Best', cpl: 0, evalAfter: { kind: 'cp', value: 34 } },
      { ply: 2, san: 'c5', color: 'b', label: 'Good', cpl: 42, evalAfter: { kind: 'cp', value: -28 } },
      { ply: 3, san: 'Nf3', color: 'w', label: 'Excellent', cpl: 12, evalAfter: { kind: 'mate', value: 3 } },
    ];

    const rows = helpers.buildMoveRows(moves);
    assert.equal(rows.length, Math.ceil(moves.length / 2));

    rows.forEach((row) => {
      const candidates = [row.white, row.black].filter(Boolean);
      candidates.forEach((moveRow) => {
        assert.ok(typeof moveRow.evalText === 'string' && moveRow.evalText.length > 0);
        assert.ok(moveRow.rowText.includes(moveRow.evalText));
      });
    });
  });

  it('stepView exposes eval display for each selected step', () => {
    const moves = [
      {
        san: 'e4',
        color: 'w',
        label: 'Best',
        cpl: 0,
        bestMove: 'e2e4',
        evalBefore: { kind: 'cp', value: 20 },
        evalAfter: { kind: 'cp', value: 34 },
      },
      {
        san: 'e5',
        color: 'b',
        label: 'Good',
        cpl: 55,
        bestMove: 'e7e5',
        evalBefore: { kind: 'cp', value: -10 },
        evalAfter: { kind: 'cp', value: -32 },
      },
    ];

    const first = helpers.stepView(moves[0], 0, moves.length);
    const second = helpers.stepView(moves[1], 1, moves.length);

    assert.equal(first.evalDisplay, 'Eval: +0.34');
    assert.equal(second.evalDisplay, 'Eval: -0.32');
    assert.equal(first.stepText, 'Step: 1/2');
    assert.equal(second.stepText, 'Step: 2/2');
  });

  it('normalizes eval values to selected player perspective', () => {
    const moves = [
      {
        ply: 1,
        san: 'e4',
        color: 'w',
        label: 'Best',
        cpl: 0,
        bestMove: 'e2e4',
        evalBefore: { kind: 'cp', value: 20 },
        evalAfter: { kind: 'cp', value: 35 },
      },
      {
        ply: 2,
        san: 'c5',
        color: 'b',
        label: 'Good',
        cpl: 25,
        bestMove: 'c7c5',
        evalBefore: { kind: 'cp', value: -35 },
        evalAfter: { kind: 'cp', value: -10 },
      },
    ];

    const whiteRows = helpers.buildMoveRows(moves, 'w');
    const blackRows = helpers.buildMoveRows(moves, 'b');
    assert.equal(whiteRows[0].white.evalText, '+0.35');
    assert.equal(whiteRows[0].black.evalText, '+0.10');
    assert.equal(blackRows[0].white.evalText, '-0.35');
    assert.equal(blackRows[0].black.evalText, '-0.10');

    const whiteStep = helpers.stepView(moves[0], 0, 2, 'w');
    const blackStep = helpers.stepView(moves[0], 0, 2, 'b');
    assert.equal(whiteStep.evalDisplay, 'Eval: +0.35');
    assert.equal(blackStep.evalDisplay, 'Eval: -0.35');
  });

  it('computes white share percent for evaluation bar from white perspective', () => {
    const equalShare = helpers.whiteSharePercent({ kind: 'cp', value: 0 }, 'w');
    const whiteWinningAfterWhiteMove = helpers.whiteSharePercent({ kind: 'cp', value: 200 }, 'w');
    const whiteWinningAfterBlackMove = helpers.whiteSharePercent({ kind: 'cp', value: -200 }, 'b');
    const blackWinningAfterWhiteMove = helpers.whiteSharePercent({ kind: 'cp', value: -200 }, 'w');

    assert.equal(equalShare, 50);
    assert.equal(whiteWinningAfterWhiteMove, 60);
    assert.equal(whiteWinningAfterBlackMove, 60);
    assert.equal(blackWinningAfterWhiteMove, 40);
  });
});
describe('UI helpers: missed tactics', () => {
  it('describes what was missed and the best move', () => {
    assert.equal(helpers.describeMissedTactic({ kind: 'mate', mateIn: 2, gain: 0, bestSan: 'Qd1+' }), 'Missed: mate in 2. Best was Qd1+.');
    assert.equal(helpers.describeMissedTactic({ kind: 'free_piece', target: 'r', gain: 5 }), 'Missed: a free rook.');
    assert.equal(helpers.describeMissedTactic({ kind: 'fork', target: 'k', gain: 5, bestSan: 'Nc7+' }), 'Missed: a fork with check, winning 5 pawns of material. Best was Nc7+.');
    assert.equal(helpers.describeMissedTactic({ kind: 'material', gain: 3 }), 'Missed: a forced win of 3 pawns of material.');
  });

  it('returns nothing when there is no missed tactic', () => {
    assert.equal(helpers.describeMissedTactic(undefined), '');
    assert.equal(helpers.describeMissedTactic({ kind: 'unknown' }), '');
  });
});

describe('UI helpers: checkmate on the board', () => {
  const mated = { kind: 'mate', value: 0 }; // stored on the move that delivered mate, from the mover's point of view

  it('puts the eval bar fully on the side that delivered checkmate, for either colour', () => {
    assert.equal(helpers.whiteSharePercent(mated, 'w'), 100);
    assert.equal(helpers.whiteSharePercent(mated, 'b'), 0);
  });

  it('keeps the sign when a delivered mate is viewed from the other side', () => {
    assert.equal(helpers.evalToNumberForPerspective(mated, 'w', 'b'), -10000);
    assert.equal(helpers.evalToNumberForPerspective(mated, 'b', 'w'), -10000);
    assert.equal(helpers.evalToNumberForPerspective(mated, 'w', 'w'), 10000);
    assert.equal(helpers.formatEval(helpers.normalizeScoreForPerspective(mated, 'w', 'b')), 'M-0');
    assert.equal(helpers.formatEval(mated), 'M0');
  });

  it('still handles ordinary mate scores', () => {
    assert.equal(helpers.whiteSharePercent({ kind: 'mate', value: 3 }, 'w'), 100);
    assert.equal(helpers.whiteSharePercent({ kind: 'mate', value: 3 }, 'b'), 0);
    assert.equal(helpers.whiteSharePercent({ kind: 'mate', value: -3 }, 'w'), 0);
    assert.equal(helpers.whiteSharePercent({ kind: 'mate', value: -3 }, 'b'), 100);
    assert.equal(helpers.formatEval({ kind: 'mate', value: -2 }), 'M-2');
  });
});
