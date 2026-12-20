import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  calculateCpl,
  classifyMove,
  cplToAccuracy,
  negateScore,
  scoreToBoundedCp,
  scoreToCp,
  CPL_CEILING,
  summarizeBySide,
} from '../../src/analysis/Scoring';

describe('Scoring', () => {
  it('classifies threshold boundaries exactly', () => {
    assert.equal(classifyMove(10), 'Best');
    assert.equal(classifyMove(11), 'Excellent');
    assert.equal(classifyMove(30), 'Excellent');
    assert.equal(classifyMove(31), 'Good');
    assert.equal(classifyMove(60), 'Good');
    assert.equal(classifyMove(61), 'Inaccuracy');
    assert.equal(classifyMove(100), 'Inaccuracy');
    assert.equal(classifyMove(101), 'Mistake');
    assert.equal(classifyMove(250), 'Mistake');
    assert.equal(classifyMove(251), 'Blunder');
  });

  it('negates side-to-move scores into the other side perspective', () => {
    assert.deepEqual(negateScore({ kind: 'cp', value: 80 }), { kind: 'cp', value: -80 });
    assert.deepEqual(negateScore({ kind: 'mate', value: -4 }), { kind: 'mate', value: 4 });
  });

  it('bounds cp and ranks any mate above any cp, faster mates higher', () => {
    assert.equal(scoreToBoundedCp({ kind: 'cp', value: 250 }), 250);
    assert.equal(scoreToBoundedCp({ kind: 'cp', value: 7200 }), 1000);
    assert.equal(scoreToBoundedCp({ kind: 'cp', value: -7200 }), -1000);
    assert.ok(scoreToBoundedCp({ kind: 'mate', value: 23 }) >= scoreToBoundedCp({ kind: 'cp', value: 99999 }));
    assert.ok(scoreToBoundedCp({ kind: 'mate', value: 1 }) > scoreToBoundedCp({ kind: 'mate', value: 5 }));
    assert.ok(scoreToBoundedCp({ kind: 'mate', value: -1 }) < scoreToBoundedCp({ kind: 'mate', value: -5 }));
    assert.equal(scoreToBoundedCp({ kind: 'mate', value: 1 }), 1019);
    assert.equal(scoreToBoundedCp({ kind: 'mate', value: -30 }), -1000);
  });

  it('does not turn a slower mate for the mover into a blunder', () => {
    const best = scoreToBoundedCp({ kind: 'mate', value: 4 });
    const played = scoreToBoundedCp({ kind: 'mate', value: 5 });
    assert.ok(calculateCpl(best, played) <= 10);
    assert.equal(classifyMove(calculateCpl(best, played)), 'Best');
  });

  it('caps cpl for cp-to-mate-against and mate-to-mate-against swings', () => {
    assert.equal(calculateCpl(scoreToBoundedCp({ kind: 'cp', value: 1058 }), scoreToBoundedCp({ kind: 'mate', value: -12 })), CPL_CEILING);
    assert.equal(calculateCpl(scoreToBoundedCp({ kind: 'mate', value: 3 }), scoreToBoundedCp({ kind: 'mate', value: -3 })), CPL_CEILING);
  });

  it('converts mate scores with higher priority than centipawn', () => {
    const mateWin = scoreToCp({ kind: 'mate', value: 3 });
    const mateLoss = scoreToCp({ kind: 'mate', value: -2 });
    assert.ok(mateWin > 20_000);
    assert.ok(mateLoss < -20_000);
  });

  it('computes non-negative cpl and bounded accuracy', () => {
    assert.equal(calculateCpl(120, 140), 0);
    assert.equal(calculateCpl(120, -80), 200);
    assert.equal(cplToAccuracy(0), 100);
    assert.ok(cplToAccuracy(300) < 100);
    assert.ok(cplToAccuracy(300) > 0);
  });

  it('builds side summary with counts and average accuracy', () => {
    const summary = summarizeBySide([
      { color: 'w', cpl: 0, label: 'Best' },
      { color: 'w', cpl: 80, label: 'Inaccuracy' },
      { color: 'b', cpl: 20, label: 'Excellent' },
      { color: 'b', cpl: 300, label: 'Blunder' },
    ]);

    assert.equal(summary.white.counts.best, 1);
    assert.equal(summary.white.counts.inaccuracy, 1);
    assert.equal(summary.black.counts.excellent, 1);
    assert.equal(summary.black.counts.blunder, 1);
    assert.ok(summary.white.accuracy >= 0 && summary.white.accuracy <= 100);
    assert.ok(summary.black.accuracy >= 0 && summary.black.accuracy <= 100);
  });
});