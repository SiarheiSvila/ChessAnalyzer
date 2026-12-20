import 'dotenv/config';

import { copyFileSync, mkdirSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

import { GameAnalyzer } from '../analysis/GameAnalyzer';
import { MIN_RELIABLE_DEPTH } from '../analysis/AnalysisQuality';
import { PositionEvaluator } from '../analysis/PositionEvaluator';
import { CURRENT_ANALYSIS_VERSION } from '../analysis/dto/schema';
import { StockfishService } from '../engine/StockfishService';
import type { PersistedAnalysisRecord } from '../storage/AnalysisResultStore';
import { LocalAnalysisResultStore } from '../storage/LocalAnalysisResultStore';

const args = process.argv.slice(2);
const option = (name: string): string | undefined => {
  const index = args.indexOf(name);
  return index >= 0 ? args[index + 1] : undefined;
};

const dir = option('--dir') ?? path.join('storage', 'local', 'analyses');
const belowDepth = Number(option('--below-depth') ?? MIN_RELIABLE_DEPTH);
const targetDepth = Number(option('--depth') ?? MIN_RELIABLE_DEPTH);
const only = option('--only');
const write = args.includes('--write');
const backupDir = path.join(dir, '.backup-lowdepth');

async function main(): Promise<void> {
  const candidates = readdirSync(dir)
    .filter((name) => name.endsWith('.json') && (!only || name.startsWith(only)))
    .map((name) => ({ name, record: JSON.parse(readFileSync(path.join(dir, name), 'utf8')) as PersistedAnalysisRecord }))
    .filter(({ record }) => record.result?.settings?.depth < belowDepth && typeof record.result.pgn === 'string');

  console.log(`${write ? 'WRITE' : 'DRY RUN (pass --write to apply)'} | ${candidates.length} game(s) below depth ${belowDepth}, re-running at depth ${targetDepth}`);
  for (const { name, record } of candidates) {
    console.log(`${name}: depth ${record.result.settings.depth}/${record.result.settings.deepDepth}, ${record.result.moves.length} plies`);
  }
  if (!write || candidates.length === 0) {
    return;
  }

  const enginePath = process.env.STOCKFISH_PATH;
  if (!enginePath) {
    throw new Error('Missing required env variable STOCKFISH_PATH');
  }

  const service = new StockfishService({ enginePath, startupTimeoutMs: 10_000, commandTimeoutMs: 20_000, threads: 1, hashMb: 128 });
  const store = new LocalAnalysisResultStore(dir);
  const analyzer = new GameAnalyzer(new PositionEvaluator(service));

  try {
    await service.initialize();
    mkdirSync(backupDir, { recursive: true });

    for (const { name, record } of candidates) {
      const startedAt = Date.now();
      const result = await analyzer.analyzePgn(record.result.pgn as string, { depth: targetDepth, enableCoaching: true, coachingMultiPv: 3 });
      copyFileSync(path.join(dir, name), path.join(backupDir, name));
      await store.save({
        jobId: record.jobId,
        createdAt: record.createdAt,
        completedAt: record.completedAt,
        analysisVersion: CURRENT_ANALYSIS_VERSION,
        reanalyzedAt: new Date().toISOString(),
        result: { ...result, pgn: record.result.pgn },
      });
      console.log(`${name}: done in ${Math.round((Date.now() - startedAt) / 1000)}s | depth ${result.settings.depth}/${result.settings.deepDepth} | critical ${result.summary.criticalMoments}`);
    }
  } finally {
    await service.shutdown();
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
