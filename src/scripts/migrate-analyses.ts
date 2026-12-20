import { copyFileSync, mkdirSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

import { upgradeRecord } from '../analysis/UpgradeRecord';
import { CURRENT_ANALYSIS_VERSION } from '../analysis/dto/schema';
import type { PersistedAnalysisRecord } from '../storage/AnalysisResultStore';
import { LocalAnalysisResultStore } from '../storage/LocalAnalysisResultStore';

const args = process.argv.slice(2);
const flag = (name: string): boolean => args.includes(name);
const option = (name: string): string | undefined => {
  const index = args.indexOf(name);
  return index >= 0 ? args[index + 1] : undefined;
};

const dir = option('--dir') ?? path.join('storage', 'local', 'analyses');
const only = option('--only');
const write = flag('--write');
const backup = !flag('--no-backup');
const backupDir = path.join(dir, `.backup-v1`);

async function main(): Promise<void> {
  const store = new LocalAnalysisResultStore(dir);
  const files = readdirSync(dir).filter((name) => name.endsWith('.json') && (!only || name.startsWith(only)));
  let migrated = 0;

  console.log(`${write ? 'WRITE' : 'DRY RUN (pass --write to apply)'} | dir=${dir} | target version ${CURRENT_ANALYSIS_VERSION}`);

  for (const file of files) {
    const filePath = path.join(dir, file);
    let record: PersistedAnalysisRecord;
    try {
      record = JSON.parse(readFileSync(filePath, 'utf8')) as PersistedAnalysisRecord;
    } catch (error) {
      console.log(`${file}: SKIP unreadable (${error instanceof Error ? error.message : String(error)})`);
      continue;
    }

    if (record.analysisVersion >= CURRENT_ANALYSIS_VERSION) {
      console.log(`${file}: already v${record.analysisVersion}`);
      continue;
    }

    const upgraded = upgradeRecord(record);
    if (upgraded === record) {
      console.log(`${file}: SKIP unusable shape, left untouched`);
      continue;
    }

    const before = record.result.summary;
    const after = upgraded.result.summary;
    console.log(
      `${file}: v${record.analysisVersion} -> v${upgraded.analysisVersion} | critical ${before.criticalMoments} -> ${after.criticalMoments}`
      + ` | acc W ${before.accuracyWhite} -> ${after.accuracyWhite}, B ${before.accuracyBlack} -> ${after.accuracyBlack}`,
    );

    if (write) {
      if (backup) {
        mkdirSync(backupDir, { recursive: true });
        copyFileSync(filePath, path.join(backupDir, file));
      }
      await store.save(upgraded);
    }
    migrated += 1;
  }

  console.log(`${write ? 'Migrated' : 'Would migrate'} ${migrated} file(s).`);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
