import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { detectOpportunity, tacticOutcome } from '../../src/analysis/MissedTactics';

describe('detectOpportunity', () => {
  it('finds a mate in one', () => {
    const found = detectOpportunity('6k1/5ppp/8/8/8/8/8/R3K3 w - - 0 1', ['a1a8']);
    assert.deepEqual(found, { kind: 'mate', mateIn: 1, gain: 0 });
  });

  it('ignores mates that are too long to be a tactic', () => {
    // Same back-rank idea but the line only reaches mate on move 4.
    const long = ['a1a2', 'g8h8', 'a2a3', 'h8g8', 'a3a4', 'g8h8', 'a4a8'];
    assert.equal(detectOpportunity('6k1/5ppp/8/8/8/8/8/R3K3 w - - 0 1', long), undefined);
  });

  it('finds a free piece, but not a defended one', () => {
    assert.deepEqual(detectOpportunity('4k3/8/8/3r4/8/8/8/3QK3 w - - 0 1', ['d1d5']), { kind: 'free_piece', target: 'r', gain: 5 });
    assert.equal(detectOpportunity('4k3/8/4p3/3r4/8/8/8/3QK3 w - - 0 1', ['d1d5', 'e6d5']), undefined);
  });

  it('finds a knight fork of king and rook that wins material', () => {
    const found = detectOpportunity('r3k3/8/8/3N4/8/8/8/4K3 w - - 0 1', ['d5c7', 'e8d7', 'c7a8']);
    assert.equal(found?.kind, 'fork');
    assert.equal(found?.target, 'k');
    assert.equal(found?.gain, 5);
  });

  it('ignores quiet opening moves and simple recaptures', () => {
    assert.equal(detectOpportunity('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1', ['e2e4', 'e7e5']), undefined);
    // Black just took a knight on d5; taking back is a recapture, not a tactic.
    assert.equal(detectOpportunity('4k3/8/8/3r4/8/8/8/3QK3 w - - 0 1', ['d1d5'], 'd6d5'), undefined);
  });

  it('calls a capture that promotes a material win, not a fork', () => {
    // g7xf8=Q+ takes the rook with check; the king recaptures but White comes out ahead in the line.
    const found = detectOpportunity('5r1k/6P1/8/8/8/8/8/4K3 w - - 0 1', ['g7f8q', 'h8g8']);
    assert.notEqual(found?.kind, 'fork');
  });

  it('is safe with empty or broken input', () => {
    assert.equal(detectOpportunity('4k3/8/8/8/8/8/8/4K3 w - - 0 1', []), undefined);
    assert.equal(detectOpportunity('not a fen', ['e2e4']), undefined);
    assert.equal(detectOpportunity('4k3/8/8/8/8/8/8/4K3 w - - 0 1', ['zzzz']), undefined);
  });
});

describe('tacticOutcome', () => {
  it('splits found, partial and missed by centipawn loss', () => {
    assert.equal(tacticOutcome(0), 'found');
    assert.equal(tacticOutcome(30), 'found');
    assert.equal(tacticOutcome(60), 'partial');
    assert.equal(tacticOutcome(100), 'partial');
    assert.equal(tacticOutcome(101), 'missed');
  });
});
