import { Chess } from 'chess.js';
import type { Move, Square } from 'chess.js';

export type TacticKind = 'mate' | 'free_piece' | 'fork' | 'material';

export interface TacticOpportunity {
  kind: TacticKind;
  /** Moves to mate, for kind 'mate'. */
  mateIn?: number;
  /** The piece taken or forked most valuably. */
  target?: string;
  /** Pawns of material won within the checked line. */
  gain: number;
}

export type TacticOutcome = 'found' | 'missed' | 'partial';

const VALUE: Record<string, number> = { p: 1, n: 3, b: 3, r: 5, q: 9 };
const KING_WORTH = 100;
const MAX_MATE_IN = 3;
const LINE_PLIES = 4;
const MIN_FORK_GAIN = 2;
const MIN_MATERIAL_GAIN = 3;
const MIN_FREE_PIECE_VALUE = 3;

/** A move at least this good (centipawn loss) counts as having found the tactic. */
export const FOUND_CPL = 30;
/** A move this much worse than the best one counts as having missed it (the "Mistake" threshold). */
export const MISSED_CPL = 100;

function play(board: Chess, uci: string): Move | undefined {
  try {
    return board.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci.length > 4 ? uci[4] : undefined });
  } catch {
    return undefined;
  }
}

function material(board: Chess, side: 'w' | 'b'): number {
  let total = 0;
  for (const row of board.board()) {
    for (const piece of row) {
      if (piece && piece.type !== 'k') {
        total += (piece.color === side ? 1 : -1) * VALUE[piece.type];
      }
    }
  }
  return total;
}

function mateIn(fenBefore: string, line: string[], mover: 'w' | 'b'): number | undefined {
  const probe = new Chess(fenBefore);
  for (let index = 0; index < Math.min(line.length, MAX_MATE_IN * 2 - 1); index += 1) {
    if (!play(probe, line[index])) {
      return undefined;
    }

    if (probe.isCheckmate() && probe.turn() !== mover) {
      return Math.floor(index / 2) + 1;
    }
  }

  return undefined;
}

function forkTargets(after: Chess, move: Move, mover: 'w' | 'b'): string[] {
  const opponent = mover === 'w' ? 'b' : 'w';
  const attackerValue = VALUE[move.piece] ?? KING_WORTH;
  const targets: string[] = [];

  for (const row of after.board()) {
    for (const piece of row) {
      if (!piece || piece.color !== opponent || piece.type === 'p') {
        continue;
      }

      if (!after.attackers(piece.square as Square, mover).includes(move.to)) {
        continue;
      }

      const worth = piece.type === 'k' ? KING_WORTH : VALUE[piece.type];
      const undefended = after.attackers(piece.square as Square, opponent).length === 0;
      if (piece.type === 'k' || worth > attackerValue || (undefended && worth >= MIN_FREE_PIECE_VALUE)) {
        targets.push(piece.type);
      }
    }
  }

  return targets;
}

/**
 * Looks at the engine's best line from a position and says whether it starts a tactic a ~700 player could find:
 * a mate within three moves, a capture of a piece that cannot be recaptured, a fork that wins material, or a
 * short forced win of material. Simple recaptures are ignored. Needs no engine: it only replays stored lines.
 */
export function detectOpportunity(fenBefore: string, line: string[], previousMoveUci?: string): TacticOpportunity | undefined {
  if (line.length === 0) {
    return undefined;
  }

  try {
    const start = new Chess(fenBefore);
    const mover = start.turn();

    const mate = mateIn(fenBefore, line, mover);
    if (mate !== undefined) {
      return { kind: 'mate', mateIn: mate, gain: 0 };
    }

    const after = new Chess(fenBefore);
    const first = play(after, line[0]);
    if (!first) {
      return undefined;
    }

    if (first.captured && previousMoveUci && previousMoveUci.slice(2, 4) === first.to) {
      return undefined;
    }

    if (first.captured && (VALUE[first.captured] ?? 0) >= MIN_FREE_PIECE_VALUE) {
      const canRecapture = after.moves({ verbose: true }).some((reply) => reply.to === first.to && reply.captured);
      if (!canRecapture) {
        return { kind: 'free_piece', target: first.captured, gain: VALUE[first.captured] };
      }
    }

    const replay = new Chess(fenBefore);
    for (const uci of line.slice(0, LINE_PLIES)) {
      if (!play(replay, uci)) break;
    }
    const gain = material(replay, mover) - material(start, mover);

    // A capture that also promotes wins material, but calling it a fork would mislead.
    const forked = first.promotion ? [] : forkTargets(after, first, mover);
    if (forked.length >= 2 && gain >= MIN_FORK_GAIN) {
      const best = forked.includes('k') ? 'k' : forked.sort((a, b) => (VALUE[b] ?? 0) - (VALUE[a] ?? 0))[0];
      return { kind: 'fork', target: best, gain };
    }

    if (gain >= MIN_MATERIAL_GAIN) {
      return { kind: 'material', gain };
    }
  } catch {
    return undefined;
  }

  return undefined;
}

export function tacticOutcome(cpl: number): TacticOutcome {
  if (cpl <= FOUND_CPL) return 'found';
  return cpl > MISSED_CPL ? 'missed' : 'partial';
}
