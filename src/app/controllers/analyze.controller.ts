import type { Request, Response } from 'express';

import type { RawAnalysisResult } from '../../analysis/dto/AnalysisResult';
import { configuredPlayerNames, gameNames, inferMostFrequentPlayer, resolvePlayerSide } from '../../analysis/PlayerIdentity';
import type { AnalysisJobManager } from '../../jobs/AnalysisJobManager';
import { AppError } from '../../shared/errors/AppError';
import type { AnalysisResultStore } from '../../storage/AnalysisResultStore';

interface AnalyzeRequestBody {
  pgn?: unknown;
  settings?: {
    depth?: unknown;
    enableCoaching?: unknown;
    coachingMultiPv?: unknown;
    coaching?: {
      enabled?: unknown;
      multiPv?: unknown;
    };
  };
  synchronous?: unknown;
}

// Exponential fit anchored at 77% = 1250, 83% = 1400
const ELO_A = 291.93;
const ELO_B = 0.018888;

function accuracyToEstimatedElo(accuracy: number): number {
  return Math.max(100, Math.round(ELO_A * Math.exp(ELO_B * accuracy)));
}

interface AdminGameListItem {
  jobId: string;
  myName: string;
  myColor: 'white' | 'black';
  myElo: string;
  opponentName: string;
  opponentColor: 'white' | 'black';
  opponentElo: string;
  outcome: 'Win' | 'Loss' | 'Draw' | 'Unknown';
  moves: number;
  date: string;
  sortDate: string;
  /** False when no configured player name matched exactly one side; the list then shows the White side as "me". */
  identified: boolean;
  myAccuracy: number | null;
  opponentAccuracy: number | null;
  myEstimatedElo: number | null;
  opponentEstimatedElo: number | null;
}

interface AnalysisViewerPreference {
  playerName: string;
  playerColor: 'white' | 'black';
  boardFlipped: boolean;
}

function asValidDepth(input: unknown): number | undefined {
  if (input === undefined) {
    return undefined;
  }

  if (typeof input !== 'number' || Number.isNaN(input) || input < 1 || input > 40) {
    return undefined;
  }

  return Math.floor(input);
}

function asValidBoolean(input: unknown): boolean | undefined {
  if (input === undefined) {
    return undefined;
  }

  if (typeof input !== 'boolean') {
    return undefined;
  }

  return input;
}

function asValidMultiPv(input: unknown): number | undefined {
  if (input === undefined) {
    return undefined;
  }

  if (typeof input !== 'number' || Number.isNaN(input) || input < 1 || input > 8) {
    return undefined;
  }

  return Math.floor(input);
}

function normalizeName(name: string | undefined): string {
  return typeof name === 'string' && name.trim().length > 0 ? name.trim() : 'Unknown';
}

function normalizeElo(elo: string | undefined): string {
  return typeof elo === 'string' && elo.trim().length > 0 ? elo.trim() : '-';
}

function parseDateToIso(dateHeader: string | undefined, fallbackIso: string): string {
  if (typeof dateHeader !== 'string' || dateHeader.trim().length === 0) {
    return fallbackIso;
  }

  const normalized = dateHeader.trim();
  const match = normalized.match(/^(\d{4})[.\/-](\d{2})[.\/-](\d{2})$/);
  if (!match) {
    return fallbackIso;
  }

  const year = Number.parseInt(match[1], 10);
  const month = Number.parseInt(match[2], 10);
  const day = Number.parseInt(match[3], 10);
  const parsed = new Date(Date.UTC(year, month - 1, day));

  if (Number.isNaN(parsed.getTime())) {
    return fallbackIso;
  }

  return parsed.toISOString();
}

function toOutcome(result: string | undefined, myColor: 'white' | 'black'): 'Win' | 'Loss' | 'Draw' | 'Unknown' {
  const normalized = typeof result === 'string' ? result.trim() : '';

  if (normalized === '1-0') {
    return myColor === 'white' ? 'Win' : 'Loss';
  }

  if (normalized === '0-1') {
    return myColor === 'black' ? 'Win' : 'Loss';
  }

  if (normalized === '1/2-1/2') {
    return 'Draw';
  }

  return 'Unknown';
}

function resolveViewerPreference(result: RawAnalysisResult, playerNames: string[]): AnalysisViewerPreference | undefined {
  const resolution = resolvePlayerSide(result.game, playerNames);
  if (resolution.side === 'unknown') {
    return undefined;
  }

  const names = gameNames(result.game);
  return resolution.side === 'black'
    ? { playerName: normalizeName(names.black), playerColor: 'black', boardFlipped: true }
    : { playerName: normalizeName(names.white), playerColor: 'white', boardFlipped: false };
}

export class AnalyzeController {
  public constructor(
    private readonly jobManager: AnalysisJobManager,
    private readonly analysisResultStore?: AnalysisResultStore,
  ) {}

  public createAnalysis = async (request: Request, response: Response): Promise<void> => {
    const body = request.body as AnalyzeRequestBody;
    const pgn = typeof body.pgn === 'string' ? body.pgn.trim() : '';
    const depth = asValidDepth(body.settings?.depth);
    const coachingEnabledInput = body.settings?.coaching?.enabled ?? body.settings?.enableCoaching;
    const coachingMultiPvInput = body.settings?.coaching?.multiPv ?? body.settings?.coachingMultiPv;
    const enableCoaching = asValidBoolean(coachingEnabledInput);
    const coachingMultiPv = asValidMultiPv(coachingMultiPvInput);
    const synchronous = body.synchronous === true;

    console.info('[AnalyzeController] Create analysis request', {
      synchronous,
      depth,
      enableCoaching,
      coachingMultiPv,
      pgnLength: pgn.length,
    });

    if (!pgn) {
      console.warn('[AnalyzeController] Validation failed: empty PGN');
      response.status(400).json({
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Field `pgn` must be a non-empty string.',
        },
      });
      return;
    }

    if (body.settings?.depth !== undefined && depth === undefined) {
      console.warn('[AnalyzeController] Validation failed: invalid depth', {
        providedDepth: body.settings?.depth,
      });
      response.status(400).json({
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Field `settings.depth` must be a number between 1 and 40.',
        },
      });
      return;
    }

    if (coachingEnabledInput !== undefined && enableCoaching === undefined) {
      response.status(400).json({
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Field `settings.enableCoaching` (or `settings.coaching.enabled`) must be a boolean.',
        },
      });
      return;
    }

    if (coachingMultiPvInput !== undefined && coachingMultiPv === undefined) {
      response.status(400).json({
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Field `settings.coachingMultiPv` (or `settings.coaching.multiPv`) must be a number between 1 and 8.',
        },
      });
      return;
    }

    if (synchronous) {
      try {
        const result = await this.jobManager.runSynchronous({
          pgn,
          depth,
          enableCoaching,
          coachingMultiPv,
        });
        console.info('[AnalyzeController] Synchronous analysis completed', {
          moves: result.moves.length,
        });
        response.status(200).json({ mode: 'synchronous', result });
      } catch (error) {
        console.error('[AnalyzeController] Synchronous analysis failed', {
          message: error instanceof Error ? error.message : 'Unknown analysis error',
          error,
        });
        response.status(500).json({
          error: {
            code: 'ANALYSIS_FAILED',
            message: error instanceof Error ? error.message : 'Unknown analysis error',
          },
        });
      }

      return;
    }

    const { jobId } = this.jobManager.createJob({
      pgn,
      depth,
      enableCoaching,
      coachingMultiPv,
    });
    console.info('[AnalyzeController] Asynchronous job created', { jobId });
    response.status(202).json({ jobId });
  };

  public getStatus = (request: Request, response: Response): void => {
    const jobId = Array.isArray(request.params.jobId) ? request.params.jobId[0] : request.params.jobId;
    console.debug('[AnalyzeController] Status requested', { jobId });
    const record = this.jobManager.getStatus(jobId);
    if (!record) {
      response.status(404).json({
        error: {
          code: 'JOB_NOT_FOUND',
          message: 'Analysis job was not found.',
        },
      });
      return;
    }

    response.status(200).json({
      jobId: record.jobId,
      state: record.state,
      progress: record.progress,
      currentPly: record.currentPly,
      totalPlies: record.totalPlies,
      error: record.error,
      createdAt: record.createdAt,
      updatedAt: record.updatedAt,
    });
  };

  public getResult = async (request: Request, response: Response): Promise<void> => {
    const jobId = Array.isArray(request.params.jobId) ? request.params.jobId[0] : request.params.jobId;
    console.debug('[AnalyzeController] Result requested', { jobId });
    const record = this.jobManager.getResult(jobId);

    if (!record) {
      if (!this.analysisResultStore) {
        response.status(404).json({
          error: {
            code: 'JOB_NOT_FOUND',
            message: 'Analysis job was not found.',
          },
        });
        return;
      }

      try {
        const persisted = await this.analysisResultStore.getByJobId(jobId);
        if (!persisted) {
          response.status(404).json({
            error: {
              code: 'JOB_NOT_FOUND',
              message: 'Analysis job was not found.',
            },
          });
          return;
        }

        const viewer = resolveViewerPreference(persisted.result, configuredPlayerNames());
        response.status(200).json({
          jobId: persisted.jobId,
          state: 'completed',
          result: persisted.result,
          viewer,
        });
        return;
      } catch (error) {
        const appError = error instanceof AppError ? error : new AppError('Failed to read persisted analysis.', 'STORAGE_ERROR', error);

        response.status(500).json({
          error: {
            code: appError.code,
            message: appError.message,
          },
        });
        return;
      }
    }

    if (record.state === 'failed') {
      response.status(500).json({
        jobId: record.jobId,
        state: record.state,
        error: record.error,
      });
      return;
    }

    if (record.state !== 'completed' || !record.result) {
      response.status(202).json({
        jobId: record.jobId,
        state: record.state,
        progress: record.progress,
      });
      return;
    }

    response.status(200).json({
      jobId: record.jobId,
      state: record.state,
      result: record.result,
      viewer: resolveViewerPreference(record.result, configuredPlayerNames()),
    });
  };

  public getStoredAnalysis = async (request: Request, response: Response): Promise<void> => {
    const jobId = Array.isArray(request.params.jobId) ? request.params.jobId[0] : request.params.jobId;

    if (!this.analysisResultStore) {
      response.status(404).json({
        error: {
          code: 'JOB_NOT_FOUND',
          message: 'Analysis job was not found.',
        },
      });
      return;
    }

    try {
      const persisted = await this.analysisResultStore.getByJobId(jobId);
      if (!persisted) {
        response.status(404).json({
          error: {
            code: 'JOB_NOT_FOUND',
            message: 'Analysis job was not found.',
          },
        });
        return;
      }

      const viewer = resolveViewerPreference(persisted.result, configuredPlayerNames());
      response.status(200).json({
        jobId: persisted.jobId,
        state: 'completed',
        result: persisted.result,
        viewer,
      });
    } catch (error) {
      const appError = error instanceof AppError ? error : new AppError('Failed to read persisted analysis.', 'STORAGE_ERROR', error);
      response.status(500).json({
        error: {
          code: appError.code,
          message: appError.message,
        },
      });
    }
  };

  public getAdminGames = async (request: Request, response: Response): Promise<void> => {
    if (!this.analysisResultStore?.listAll) {
      response.status(200).json({ games: [] });
      return;
    }

    const queryPlayer = typeof request.query.player === 'string' ? request.query.player : undefined;
    const configuredNames = configuredPlayerNames(queryPlayer);

    try {
      const records = await this.analysisResultStore.listAll();
      const playerNames = configuredNames.length > 0
        ? configuredNames
        : inferMostFrequentPlayer(records.map((record) => record.result.game));

      const games: AdminGameListItem[] = records.map((record) => {
        const headers = record.result.game.headers;
        const whiteName = normalizeName(headers.White ?? record.result.game.white);
        const blackName = normalizeName(headers.Black ?? record.result.game.black);
        const whiteElo = normalizeElo(headers.WhiteElo);
        const blackElo = normalizeElo(headers.BlackElo);

        const resolution = resolvePlayerSide(record.result.game, playerNames);
        const myColor: 'white' | 'black' = resolution.side === 'black' ? 'black' : 'white';
        const playedDate = headers.EndDate ?? headers.Date;
        const sortDate = parseDateToIso(playedDate, record.completedAt);

        return {
          jobId: record.jobId,
          myName: myColor === 'white' ? whiteName : blackName,
          myColor,
          myElo: myColor === 'white' ? whiteElo : blackElo,
          opponentName: myColor === 'white' ? blackName : whiteName,
          opponentColor: myColor === 'white' ? 'black' : 'white',
          opponentElo: myColor === 'white' ? blackElo : whiteElo,
          outcome: toOutcome(record.result.game.result ?? headers.Result, myColor),
          moves: Math.ceil(record.result.moves.length / 2),
          date: playedDate ?? sortDate.slice(0, 10),
          sortDate,
          identified: resolution.side !== 'unknown',
          myAccuracy: myColor === 'white'
            ? (record.result.summary?.accuracyWhite ?? null)
            : (record.result.summary?.accuracyBlack ?? null),
          opponentAccuracy: myColor === 'white'
            ? (record.result.summary?.accuracyBlack ?? null)
            : (record.result.summary?.accuracyWhite ?? null),
          myEstimatedElo: (() => {
            const acc = myColor === 'white' ? record.result.summary?.accuracyWhite : record.result.summary?.accuracyBlack;
            return acc != null ? accuracyToEstimatedElo(acc) : null;
          })(),
          opponentEstimatedElo: (() => {
            const acc = myColor === 'white' ? record.result.summary?.accuracyBlack : record.result.summary?.accuracyWhite;
            return acc != null ? accuracyToEstimatedElo(acc) : null;
          })(),
        };
      });

      games.sort((left, right) => Date.parse(right.sortDate) - Date.parse(left.sortDate));
      response.status(200).json({ games });
    } catch (error) {
      const appError = error instanceof AppError ? error : new AppError('Failed to load stored games.', 'STORAGE_ERROR', error);
      response.status(500).json({
        error: {
          code: appError.code,
          message: appError.message,
        },
      });
    }
  };

  public deleteAdminGame = async (request: Request, response: Response): Promise<void> => {
    const jobId = Array.isArray(request.params.jobId) ? request.params.jobId[0] : request.params.jobId;

    if (!this.analysisResultStore?.deleteByJobId) {
      response.status(501).json({
        error: {
          code: 'DELETE_NOT_SUPPORTED',
          message: 'Deleting stored games is not supported by the configured storage.',
        },
      });
      return;
    }

    try {
      const deleted = await this.analysisResultStore.deleteByJobId(jobId);
      if (!deleted) {
        response.status(404).json({
          error: {
            code: 'JOB_NOT_FOUND',
            message: 'Stored game was not found.',
          },
        });
        return;
      }

      response.status(200).json({ ok: true, jobId });
    } catch (error) {
      const appError = error instanceof AppError ? error : new AppError('Failed to delete stored game.', 'STORAGE_DELETE_ERROR', error);
      response.status(500).json({
        error: {
          code: appError.code,
          message: appError.message,
        },
      });
    }
  };
}