import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

import type { RawAnalysisResult } from '../analysis/dto/AnalysisResult';
import { rescoreMoves } from '../analysis/Rescore';

const dir = process.argv[2] ?? path.join('storage', 'local', 'analyses');
const pct = (count: number, total: number): string => `${Math.round((100 * count) / Math.max(1, total))}%`;

console.log('game      plies | critical before -> after | cpl>1000 b->a | blunders b->a | acc W b->a | acc B b->a');
for (const file of readdirSync(dir).filter((name) => name.endsWith('.json'))) {
  const record = JSON.parse(readFileSync(path.join(dir, file), 'utf8')) as { analysisVersion: number; result: RawAnalysisResult };
  const { moves, summary: before } = record.result;
  const after = rescoreMoves(moves, record.analysisVersion);
  const big = (list: Array<{ cpl: number }>): number => list.filter((move) => move.cpl > 1000).length;
  const blunders = (list: Array<{ label: string }>): number => list.filter((move) => move.label === 'Blunder').length;

  console.log([
    file.slice(0, 8).padEnd(9),
    String(moves.length).padStart(5),
    '|',
    `${before.criticalMoments} (${pct(before.criticalMoments, moves.length)}) -> ${after.summary.criticalMoments} (${pct(after.summary.criticalMoments, moves.length)})`.padEnd(24),
    '|',
    `${big(moves)} -> ${big(after.moves)}`.padEnd(13),
    '|',
    `${blunders(moves)} -> ${blunders(after.moves)}`.padEnd(13),
    '|',
    `${before.accuracyWhite} -> ${after.summary.accuracyWhite}`.padEnd(10),
    '|',
    `${before.accuracyBlack} -> ${after.summary.accuracyBlack}`,
  ].join(' '));
}
