import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { detectCriticalMoment } from '../../src/analysis/CriticalMoments';

describe('CriticalMoments', () => {
  it('flags large evaluation swings', () => {
    const result = detectCriticalMoment({
      evalBeforeForMover: { kind: 'cp', value: 20 },
      evalAfterForMover: { kind: 'cp', value: -180 },
      cpl: 80,
    });

    assert.equal(result.isCritical, true);
    assert.ok(result.reasons.includes('large_eval_swing'));
  });

  it('flags very high centipawn loss even without huge swing', () => {
    const result = detectCriticalMoment({
      evalBeforeForMover: { kind: 'cp', value: 5 },
      evalAfterForMover: { kind: 'cp', value: -20 },
      cpl: 240,
    });

    assert.equal(result.isCritical, true);
    assert.ok(result.reasons.includes('high_centipawn_loss'));
  });

  it('flags mate-score transitions', () => {
    const result = detectCriticalMoment({
      evalBeforeForMover: { kind: 'mate', value: 2 },
      evalAfterForMover: { kind: 'cp', value: 30 },
      cpl: 40,
    });

    assert.equal(result.isCritical, true);
    assert.ok(result.reasons.includes('mate_score_transition'));
  });

  it('keeps quiet moves non-critical', () => {
    const result = detectCriticalMoment({
      evalBeforeForMover: { kind: 'cp', value: 15 },
      evalAfterForMover: { kind: 'cp', value: -40 },
      cpl: 25,
    });

    assert.equal(result.isCritical, false);
    assert.equal(result.reasons.length, 0);
  });
});
describe('CriticalMoments v2 rules', () => {
  it('does not flag an improving move as a swing', () => {
    const result = detectCriticalMoment({
      evalBeforeForMover: { kind: 'cp', value: -200 },
      evalAfterForMover: { kind: 'cp', value: 100 },
      cpl: 5,
    });
    assert.equal(result.isCritical, false);
  });

  it('does not flag a won position staying won', () => {
    const result = detectCriticalMoment({
      evalBeforeForMover: { kind: 'cp', value: 1500 },
      evalAfterForMover: { kind: 'cp', value: 700 },
      cpl: 100,
    });
    assert.equal(result.isCritical, false);
  });

  it('does not flag mate staying on the same side, even when the distance changes', () => {
    assert.equal(detectCriticalMoment({ evalBeforeForMover: { kind: 'mate', value: 5 }, evalAfterForMover: { kind: 'mate', value: 7 }, cpl: 3 }).isCritical, false);
    assert.equal(detectCriticalMoment({ evalBeforeForMover: { kind: 'mate', value: -3 }, evalAfterForMover: { kind: 'mate', value: -2 }, cpl: 0 }).isCritical, false);
  });

  it('does not flag the mover finding a mate', () => {
    const result = detectCriticalMoment({ evalBeforeForMover: { kind: 'cp', value: 400 }, evalAfterForMover: { kind: 'mate', value: 4 }, cpl: 0 });
    assert.equal(result.isCritical, false);
  });

  it('flags walking into mate and losing a mate', () => {
    const into = detectCriticalMoment({ evalBeforeForMover: { kind: 'cp', value: 100 }, evalAfterForMover: { kind: 'mate', value: -3 }, cpl: 600 });
    assert.ok(into.reasons.includes('mate_score_transition'));
    const lost = detectCriticalMoment({ evalBeforeForMover: { kind: 'mate', value: 3 }, evalAfterForMover: { kind: 'cp', value: 200 }, cpl: 400 });
    assert.ok(lost.reasons.includes('mate_score_transition'));
  });
});
