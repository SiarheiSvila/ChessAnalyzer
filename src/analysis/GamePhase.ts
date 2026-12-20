import type { AnalyzedMove, GamePhase } from './dto/AnalysisResult';
import { cplToAccuracy } from './Scoring';

export function summarizePhaseAccuracy(moves: Array<Pick<AnalyzedMove, 'color' | 'gamePhase' | 'cpl'>>): {
  white: { opening: number; middlegame: number; endgame: number };
  black: { opening: number; middlegame: number; endgame: number };
} {
  const acc = (color: 'w' | 'b', phase: GamePhase): number => {
    const subset = moves.filter((m) => m.color === color && m.gamePhase === phase);
    if (subset.length === 0) return 0;
    const sum = subset.reduce((s, m) => s + cplToAccuracy(m.cpl), 0);
    return Math.round((sum / subset.length) * 10) / 10;
  };

  return {
    white: {
      opening: acc('w', 'opening'),
      middlegame: acc('w', 'middlegame'),
      endgame: acc('w', 'endgame'),
    },
    black: {
      opening: acc('b', 'opening'),
      middlegame: acc('b', 'middlegame'),
      endgame: acc('b', 'endgame'),
    },
  };
}

export function detectGamePhase(fenBefore: string, ply: number): GamePhase {
  // Opening: first 20 half-moves (10 full moves per side)
  if (ply <= 20) {
    return 'opening';
  }

  // Q=9, R=5, B=3, N=3 over both sides; endgame when total non-pawn material is <= 14 points
  const boardSection = fenBefore.split(' ')[0];
  let material = 0;
  for (const ch of boardSection) {
    switch (ch) {
      case 'Q': case 'q': material += 9; break;
      case 'R': case 'r': material += 5; break;
      case 'B': case 'b': material += 3; break;
      case 'N': case 'n': material += 3; break;
    }
  }

  return material <= 14 ? 'endgame' : 'middlegame';
}
