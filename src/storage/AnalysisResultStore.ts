import type { RawAnalysisResult } from '../analysis/dto/AnalysisResult';

export interface PersistedAnalysisRecord {
  jobId: string;
  createdAt: string;
  completedAt: string;
  analysisVersion: number;
  /** Set when an older record was upgraded: the version it came from. */
  migratedFrom?: number;
  migratedAt?: string;
  /** Set when the game was re-run through the engine after its first analysis. */
  reanalyzedAt?: string;
  result: RawAnalysisResult;
}

export interface AnalysisResultStore {
  save(record: PersistedAnalysisRecord): Promise<void>;
  getByJobId(jobId: string): Promise<PersistedAnalysisRecord | undefined>;
  listAll?(): Promise<PersistedAnalysisRecord[]>;
  deleteByJobId?(jobId: string): Promise<boolean>;
}
