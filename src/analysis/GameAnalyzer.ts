import { Chess } from 'chess.js';

import { PgnParser } from '../chess/PgnParser';
import { ReplayService } from '../chess/ReplayService';
import { CoachingClassifier } from './CoachingClassifier';
import { detectCriticalMoment } from './CriticalMoments';
import { detectGamePhase, summarizePhaseAccuracy } from './GamePhase';
import { PositionEvaluator } from './PositionEvaluator';
import {
  calculateCpl,
  classifyMove,
  negateScore,
  scoreToBoundedCp,
  summarizeBySide,
} from './Scoring';
import { CURRENT_COACHING_VERSION, currentScoringSettings } from './dto/schema';
import type { AnalyzedMove, GamePhase, RawAnalysisResult } from './dto/AnalysisResult';
import type { UciScore } from '../engine/uci/UciTypes';

export interface AnalyzeGameOptions {
  depth?: number;
  deepDepth?: number;
  enableDeepPass?: boolean;
  criticalCplThreshold?: number;
  /** Upper bound on deep-pass plies; defaults to 25% of the game (at least 5). Most severe plies win. */
  maxDeepPlies?: number;
  enableCoaching?: boolean;
  coachingMultiPv?: number;
  onProgress?: (progress: { currentPly: number; totalPlies: number; percent: number }) => void;
}

export class GameAnalyzer {
  private static readonly COACHING_PLAYED_LINE_MAX_MOVES = 16;

  private readonly pgnParser: PgnParser;
  private readonly replayService: ReplayService;
  private readonly coachingClassifier: CoachingClassifier;

  public constructor(private readonly positionEvaluator: PositionEvaluator) {
    this.pgnParser = new PgnParser();
    this.replayService = new ReplayService();
    this.coachingClassifier = new CoachingClassifier();
  }

  public async analyzePgn(pgn: string, options: AnalyzeGameOptions = {}): Promise<RawAnalysisResult> {
    this.positionEvaluator.clearCache();

    const depth = options.depth ?? 10;
    const deepDepth = options.deepDepth ?? Math.min(depth + 6, 22);
    const enableDeepPass = options.enableDeepPass !== false;
    const criticalCplThreshold = options.criticalCplThreshold ?? 120;
    const enableCoaching = options.enableCoaching ?? false;
    const coachingMultiPv = options.coachingMultiPv ?? 3;
    const parsed = this.pgnParser.parse(pgn);
    const plies = this.replayService.buildPlies(parsed.pgn);

    const moves: AnalyzedMove[] = new Array(plies.length);

    for (let index = 0; index < plies.length; index += 1) {
      const ply = plies[index];
      moves[index] = await this.analyzePly(ply, depth, { enableCoaching, coachingMultiPv, plies });

      options.onProgress?.({
        currentPly: index + 1,
        totalPlies: plies.length,
        percent: Math.round(((index + 1) / plies.length) * 80),
      });
    }

    const maxDeepPlies = options.maxDeepPlies ?? Math.max(5, Math.ceil(plies.length * 0.25));
    const deepReanalyzeIndexes = enableDeepPass
      ? moves
          .map((move, index) => ({ move, index }))
          .filter(({ move }) => move.isCritical || move.cpl >= criticalCplThreshold)
          .sort((a, b) => Math.max(b.move.cpl, b.move.evalSwingCp) - Math.max(a.move.cpl, a.move.evalSwingCp))
          .slice(0, maxDeepPlies)
          .map(({ index }) => index)
          .sort((a, b) => a - b)
      : [];

    for (let index = 0; index < deepReanalyzeIndexes.length; index += 1) {
      const moveIndex = deepReanalyzeIndexes[index];
      moves[moveIndex] = await this.analyzePly(plies[moveIndex], deepDepth, { enableCoaching, coachingMultiPv, plies });

      options.onProgress?.({
        currentPly: index + 1,
        totalPlies: deepReanalyzeIndexes.length,
        percent: 80 + Math.round(((index + 1) / Math.max(1, deepReanalyzeIndexes.length)) * 20),
      });
    }

    const summaryBySide = summarizeBySide(moves);
    const criticalMoments = moves.filter((move) => move.isCritical).length;
    const cache = this.positionEvaluator.getCacheStats();
    const phases = summarizePhaseAccuracy(moves);

    return {
      game: {
        event: parsed.headers.Event,
        white: parsed.headers.White,
        black: parsed.headers.Black,
        result: parsed.headers.Result,
        headers: parsed.headers,
      },
      settings: {
        depth,
        deepDepth,
        deepReanalyzedPlies: deepReanalyzeIndexes.length,
        scoring: currentScoringSettings(),
        coachingVersion: enableCoaching ? CURRENT_COACHING_VERSION : undefined,
        cache,
      },
      moves,
      summary: {
        accuracyWhite: summaryBySide.white.accuracy,
        accuracyBlack: summaryBySide.black.accuracy,
        counts: {
          white: summaryBySide.white.counts,
          black: summaryBySide.black.counts,
        },
        criticalMoments,
        phases,
      },
    };
  }

  private async analyzePly(
    ply: {
      ply: number;
      san: string;
      uciMove: string;
      color: 'w' | 'b';
      fenBefore: string;
      fenAfter: string;
    },
    depth: number,
    coachingOptions?: {
      enableCoaching: boolean;
      coachingMultiPv: number;
      plies: Array<{ ply: number; san: string; uciMove: string; color: 'w' | 'b'; fenBefore: string; fenAfter: string }>;
    },
  ): Promise<AnalyzedMove> {
    const multiPv = coachingOptions?.enableCoaching ? coachingOptions.coachingMultiPv : undefined;
    const evalBefore = await this.positionEvaluator.evaluateFen(ply.fenBefore, { depth, multiPv });
    const evalAfter = await this.positionEvaluator.evaluateFen(ply.fenAfter, { depth, multiPv });
    const bestAfterFen = this.applyUciMove(ply.fenBefore, evalBefore.bestMove);
    const evalBestAfter = await this.positionEvaluator.evaluateFen(bestAfterFen, { depth });

    // UCI scores are relative to the side to move: fenBefore has the mover to move, fenAfter the opponent.
    const evalBeforeForMover: UciScore = evalBefore.info.score ?? { kind: 'cp', value: 0 };
    const evalAfterForMover: UciScore = negateScore(evalAfter.info.score ?? { kind: 'cp', value: 0 });
    const evalBestAfterForMover: UciScore = negateScore(evalBestAfter.info.score ?? { kind: 'cp', value: 0 });

    const cpl = calculateCpl(scoreToBoundedCp(evalBestAfterForMover), scoreToBoundedCp(evalAfterForMover));
    const label = classifyMove(cpl);
    const critical = detectCriticalMoment({
      evalBeforeForMover,
      evalAfterForMover,
      cpl,
    });

    const analyzedMove: AnalyzedMove = {
      ply: ply.ply,
      san: ply.san,
      uciMove: ply.uciMove,
      color: ply.color,
      fenBefore: ply.fenBefore,
      fenAfter: ply.fenAfter,
      bestMove: evalBefore.bestMove,
      evalBefore: evalBeforeForMover,
      evalAfter: evalAfterForMover,
      evalBestAfter: evalBestAfterForMover,
      cpl,
      label,
      gamePhase: detectGamePhase(ply.fenBefore, ply.ply),
      isCritical: critical.isCritical,
      criticalReasons: critical.reasons,
      evalSwingCp: critical.evalSwingCp,
      pv: evalBefore.info.pv ?? [],
    };

    // Add coaching explanation if enabled
    if (coachingOptions?.enableCoaching) {
      const bestLine = evalBefore.info.pv ?? [];
      const playedLine = this.buildPlayedLineFromIndex(coachingOptions.plies, ply.ply);
      // Threat line: engine's best continuation from fenAfter (how the opponent punishes the mistake).
      // Mirrors how bestLine comes from evalBefore — both now evaluated at the same depth and multiPv.
      const threatLine = (evalAfter.info.pv ?? []).slice(0, GameAnalyzer.COACHING_PLAYED_LINE_MAX_MOVES);
      const previousMoveUci = coachingOptions.plies.find((candidate) => candidate.ply === ply.ply - 1)?.uciMove;
      const coaching = this.coachingClassifier.classifyMove(analyzedMove, bestLine, playedLine, previousMoveUci);
      if (coaching) {
        analyzedMove.coaching = {
          ...coaching,
          threatLine,
          sequenceLength: Math.max(coaching.sequenceLength, threatLine.length),
        };
      }
    }

    return analyzedMove;
  }

  /**
   * Build played continuation from the game after the given ply.
   */
  private buildPlayedLineFromIndex(plies: Array<{ ply: number; uciMove: string }>, startPly: number): string[] {
    const result: string[] = [];
    const startIndex = plies.findIndex((p) => p.ply === startPly);
    if (startIndex === -1) {
      return result;
    }

    // Extract up to 16 continuation moves after the selected move.
    for (
      let i = startIndex + 1;
      i < Math.min(startIndex + 1 + GameAnalyzer.COACHING_PLAYED_LINE_MAX_MOVES, plies.length);
      i++
    ) {
      result.push(plies[i].uciMove);
    }
    return result;
  }

  private applyUciMove(fen: string, uciMove: string): string {
    const board = new Chess(fen);
    const from = uciMove.slice(0, 2);
    const to = uciMove.slice(2, 4);
    const promotion = uciMove.length > 4 ? (uciMove[4] as 'q' | 'r' | 'b' | 'n') : undefined;
    const result = board.move({ from, to, promotion });

    if (!result) {
      return fen;
    }

    return board.fen();
  }
}