import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

import { upgradeRecord } from '../analysis/UpgradeRecord';
import { CURRENT_ANALYSIS_VERSION, CURRENT_COACHING_VERSION } from '../analysis/dto/schema';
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
/** Backups are grouped by the version being replaced so a later migration never overwrites an earlier original. */
const backupDirFor = (record: PersistedAnalysisRecord): string =>
  path.join(dir, record.analysisVersion < 2 ? '.backup-v1' : `.backup-v${record.analysisVersion}-coaching${record.result.settings?.coachingVersion ?? 1}`);

async function main(): Promise<void> {
  const store = new LocalAnalysisResultStore(dir);
  const files = readdirSync(dir).filter((name) => name.endsWith('.json') && (!only || name.startsWith(only)));
  let migrated = 0;

  console.log(`${write ? 'WRITE' : 'DRY RUN (pass --write to apply)'} | dir=${dir} | target version ${CURRENT_ANALYSIS_VERSION}, coaching ${CURRENT_COACHING_VERSION}`);

  for (const file of files) {
    const filePath = path.join(dir, file);
    let record: PersistedAnalysisRecord;
    try {
      record = JSON.parse(readFileSync(filePath, 'utf8')) as PersistedAnalysisRecord;
    } catch (error) {
      console.log(`${file}: SKIP unreadable (${error instanceof Error ? error.message : String(error)})`);
      continue;
    }

    const upgraded = upgradeRecord(record);
    if (upgraded === record) {
      console.log(`${file}: already current (v${record.analysisVersion}, coaching v${record.result.settings?.coachingVersion ?? 1})`);
      continue;
    }

    const before = record.result.summary;
    const after = upgraded.result.summary;
    console.log(
      `${file}: v${record.analysisVersion} -> v${upgraded.analysisVersion}, coaching v${record.result.settings?.coachingVersion ?? 1} -> v${upgraded.result.settings.coachingVersion ?? 1}`
      + ` | critical ${before.criticalMoments} -> ${after.criticalMoments}`
      + ` | acc W ${before.accuracyWhite} -> ${after.accuracyWhite}, B ${before.accuracyBlack} -> ${after.accuracyBlack}`,
    );

    if (write) {
      if (backup) {
        const backupDir = backupDirFor(record);
        mkdirSync(backupDir, { recursive: true });
        const target = path.join(backupDir, file);
        if (!existsSync(target)) {
          copyFileSync(filePath, target);
        }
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
