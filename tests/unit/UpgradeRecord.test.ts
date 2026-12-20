import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';

import { Chess } from 'chess.js';

import type { AnalyzedMove, RawAnalysisResult } from '../../src/analysis/dto/AnalysisResult';
import { CURRENT_ANALYSIS_VERSION } from '../../src/analysis/dto/schema';
import { upgradeRecord } from '../../src/analysis/UpgradeRecord';
import { LocalAnalysisResultStore } from '../../src/storage/LocalAnalysisResultStore';
import type { PersistedAnalysisRecord } from '../../src/storage/AnalysisResultStore';

function v1Record(): PersistedAnalysisRecord {
  const board = new Chess();
  const fenBefore = board.fen();
  board.move('e4');
  const fenAfter = board.fen();

  const base = { san: 'e4', uciMove: 'e2e4', fenBefore, fenAfter, bestMove: 'e2e4', pv: [], criticalReasons: [], isCritical: false, evalSwingCp: 0, cpl: 0, label: 'Best' as const };
  // Legacy: no gamePhase; Black's evalBefore stored with the wrong sign; best-after mate encoded as cp.
  const moves = [
    { ...base, ply: 1, color: 'w', evalBefore: { kind: 'cp', value: 20 }, evalAfter: { kind: 'cp', value: 20 }, evalBestAfter: { kind: 'cp', value: 20 } },
    { ...base, ply: 2, color: 'b', evalBefore: { kind: 'cp', value: 20 }, evalAfter: { kind: 'mate', value: 3 }, evalBestAfter: { kind: 'cp', value: 97_000 } },
  ] as unknown as AnalyzedMove[];

  const result = {
    game: { headers: {} },
    settings: { depth: 10, deepDepth: 16, deepReanalyzedPlies: 0, cache: { hits: 0, misses: 0, size: 0 } },
    moves,
    summary: { accuracyWhite: 100, accuracyBlack: 100, counts: {}, criticalMoments: 0 },
  } as unknown as RawAnalysisResult;

  return { jobId: 'job-1', createdAt: 'a', completedAt: 'b', analysisVersion: 1, result };
}

describe('upgradeRecord', () => {
  it('upgrades v1 to the current version: phases, sign repair, scoring settings, summary', () => {
    const upgraded = upgradeRecord(v1Record(), () => 'now');

    assert.equal(upgraded.analysisVersion, CURRENT_ANALYSIS_VERSION);
    assert.equal(upgraded.migratedFrom, 1);
    assert.equal(upgraded.migratedAt, 'now');
    assert.equal(upgraded.result.moves[0].gamePhase, 'opening');
    assert.deepEqual(upgraded.result.moves[1].evalBefore, { kind: 'cp', value: -20 });
    assert.deepEqual(upgraded.result.moves[1].evalBestAfter, { kind: 'mate', value: 3 });
    assert.equal(upgraded.result.settings.scoring?.cplCeiling, 1000);
    assert.ok(upgraded.result.summary.phases.white.opening > 0);
    assert.equal(upgraded.result.summary.counts.white.best, 1);
  });

  it('is idempotent and does not mutate its input', () => {
    const original = v1Record();
    const snapshot = JSON.stringify(original);
    const once = upgradeRecord(original, () => 'now');
    assert.equal(JSON.stringify(original), snapshot);

    const twice = upgradeRecord(once, () => 'later');
    assert.equal(twice, once);
  });

  it('leaves unusable shapes untouched', () => {
    const broken = { ...v1Record(), result: { game: { headers: {} } } as unknown as RawAnalysisResult };
    assert.equal(upgradeRecord(broken), broken);
  });

  it('is applied when the store reads a v1 record', async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'chessnpm-upgrade-'));
    try {
      await writeFile(path.join(dir, 'job-1.json'), JSON.stringify(v1Record()), 'utf-8');
      const store = new LocalAnalysisResultStore(dir);

      const loaded = await store.getByJobId('job-1');
      assert.equal(loaded?.analysisVersion, CURRENT_ANALYSIS_VERSION);
      assert.equal(loaded?.result.moves[1].evalBefore.value, -20);

      const listed = await store.listAll();
      assert.equal(listed[0].analysisVersion, CURRENT_ANALYSIS_VERSION);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});

describe('upgradeRecord coaching stage', () => {
  const MATE_FEN = '6k1/5ppp/8/8/8/8/8/R3K3 w - - 0 1';
  const v2WithStaleCoaching = (): PersistedAnalysisRecord => {
    const record = v1Record();
    const move = {
      ...record.result.moves[0],
      fenBefore: MATE_FEN,
      uciMove: 'a1a2',
      san: 'Ra2',
      cpl: 300,
      evalBefore: { kind: 'cp' as const, value: 0 },
      evalAfter: { kind: 'cp' as const, value: -300 },
      evalBestAfter: { kind: 'mate' as const, value: 1 },
      coaching: { type: 'bad_move' as const, primaryReason: 'x', reasonCodes: [], scoreGapCp: 0, bestLine: ['a1a8'], playedLine: [], sequenceLength: 1 },
    };
    return { ...record, analysisVersion: CURRENT_ANALYSIS_VERSION, result: { ...record.result, moves: [move as AnalyzedMove] } };
  };

  it('adds missedTactic to stored coaching without changing the analysis version', () => {
    const original = v2WithStaleCoaching();
    const upgraded = upgradeRecord(original);

    assert.notEqual(upgraded, original);
    assert.equal(upgraded.analysisVersion, CURRENT_ANALYSIS_VERSION);
    assert.equal(upgraded.migratedFrom, undefined);
    assert.equal(upgraded.result.settings.coachingVersion, 2);
    assert.equal(upgraded.result.moves[0].coaching?.missedTactic?.kind, 'mate');
    assert.equal(upgraded.result.moves[0].coaching?.missedTactic?.bestSan, 'Ra8#');
    assert.equal(original.result.moves[0].coaching?.missedTactic, undefined);
    assert.equal(upgradeRecord(upgraded), upgraded);
  });

  it('leaves records without coaching untouched', () => {
    const record = v2WithStaleCoaching();
    record.result.moves = record.result.moves.map((move) => ({ ...move, coaching: undefined }));
    assert.equal(upgradeRecord(record), record);
  });
});
