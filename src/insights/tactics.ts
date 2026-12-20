import { Chess } from 'chess.js';

import { TACTIC_CONFIRM_MATERIAL, TACTIC_CONFIRM_PLIES } from './thresholds';

const PIECE_VALUE: Record<string, number> = { p: 1, n: 3, b: 3, r: 5, q: 9 };

function balance(board: Chess, side: 'w' | 'b'): number {
  let total = 0;
  for (const row of board.board()) {
    for (const piece of row) {
      if (piece && piece.type !== 'k') {
        total += (piece.color === side ? 1 : -1) * PIECE_VALUE[piece.type];
      }
    }
  }
  return total;
}

/**
 * A stored tactic label is only a pattern in the position. It is confirmed when replaying the engine's reply line
 * from the position after the owner's move costs the owner material within TACTIC_CONFIRM_PLIES plies.
 */
export function isTacticConfirmed(fenAfter: string, threatLine: string[] | undefined, ownColor: 'w' | 'b'): boolean {
  if (!threatLine || threatLine.length === 0) {
    return false;
  }

  try {
    const board = new Chess(fenAfter);
    const before = balance(board, ownColor);
    for (const uci of threatLine.slice(0, TACTIC_CONFIRM_PLIES)) {
      board.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci.length > 4 ? uci[4] : undefined });
    }
    return before - balance(board, ownColor) >= TACTIC_CONFIRM_MATERIAL;
  } catch {
    return false;
  }
}
