import {
  OUTLIER_ANALYSIS_CLAIM_MS,
  OUTLIER_ANALYSIS_MAX_CALL_USD,
  OUTLIER_ANALYSIS_WEEKLY_CAP,
  OUTLIER_ANALYSIS_WEEKLY_COST_USD,
  OUTLIER_ANALYZER_VERSION,
  startOfReadWeek,
} from '@api/collections/outlier-library/outlier-library-weekly-read.constants';
import type {
  OutlierAnalysisClaim,
  OutlierAnalysisOutcome,
  OutlierAnalysisVideo,
} from '@api/collections/outlier-library/outlier-video-analysis.types';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { OUTLIER_VIDEO_ANALYSIS_MODEL_KEY } from '@genfeedai/contracts/constants';
import { Prisma } from '@genfeedai/prisma';
import { Traced } from '@libs/tracing/traced';
import { Injectable } from '@nestjs/common';

/** Rolls the video's row back: this week has nothing left for it. */
class WeekSpentError extends Error {
  constructor(readonly status: 'cost_stop' | 'week_full') {
    super(status);
  }
}

/** Never rounds a cost down. */
function toStoredUsd(value: number): Prisma.Decimal {
  return new Prisma.Decimal(value).toDecimalPlaces(6, Prisma.Decimal.ROUND_UP);
}

/**
 * Who may pay for which video (#12311). A claim takes one video and the most a
 * call can cost out of the week in a single conditional update, before the
 * call. Overlapping runs queue on that row, so neither limit is passed however
 * many run, and a run that dies leaves its share spent, never free.
 */
@Traced()
@Injectable()
export class OutlierAnalysisBudgetService {
  constructor(private readonly prisma: PrismaService) {}

  async claim(
    video: OutlierAnalysisVideo,
    now: Date,
  ): Promise<OutlierAnalysisClaim> {
    const weekStart = startOfReadWeek(now);
    if (await this.hasCostOverrun()) {
      return { status: 'cost_overrun' };
    }
    await this.prisma.outlierAnalysisBudget.createMany({
      data: [{ weekStart }],
      skipDuplicates: true,
    });
    try {
      return await this.prisma.$transaction(async (transaction) => {
        // The video first, the week second, as in `finish`: the same order
        // everywhere keeps overlapping runs from blocking each other for good.
        const [row] =
          await transaction.outlierVideoAnalysis.createManyAndReturn({
            data: [{ ...this.toRow(video, weekStart), status: 'claimed' }],
            select: { id: true },
            skipDuplicates: true,
          });
        if (!row) {
          return { status: 'taken' as const };
        }
        // sql-risk-audit: ignore bulk-write-tenant-review -- outlier_analysis_budgets is a platform table with no tenant column; the where names one week.
        const reserved = await transaction.outlierAnalysisBudget.updateMany({
          data: {
            claimed: { increment: 1 },
            spentUsd: { increment: OUTLIER_ANALYSIS_MAX_CALL_USD },
          },
          where: {
            claimed: { lt: OUTLIER_ANALYSIS_WEEKLY_CAP },
            spentUsd: {
              // Room for twice the call: token counts are the supplier's own
              // approximate figures, and the limit has to hold if they are off.
              lte: new Prisma.Decimal(OUTLIER_ANALYSIS_WEEKLY_COST_USD).minus(
                2 * OUTLIER_ANALYSIS_MAX_CALL_USD,
              ),
            },
            weekStart,
          },
        });
        if (reserved.count === 0) {
          const { claimed } =
            await transaction.outlierAnalysisBudget.findUniqueOrThrow({
              select: { claimed: true },
              where: { weekStart },
            });
          throw new WeekSpentError(
            claimed >= OUTLIER_ANALYSIS_WEEKLY_CAP ? 'week_full' : 'cost_stop',
          );
        }
        return { id: row.id, status: 'claimed' as const };
      });
    } catch (error: unknown) {
      if (error instanceof WeekSpentError) {
        return { status: error.status };
      }
      throw error;
    }
  }

  /**
   * Stores the outcome and swaps the reserved cost for the real one. Without a
   * cost from the supplier the reservation stays spent. A creator removed
   * while the video was being watched leaves no row behind.
   */
  async finish(
    id: string,
    outcome: OutlierAnalysisOutcome,
    costUsd: number | null,
    now: Date,
  ): Promise<void> {
    const cost = toStoredUsd(costUsd ?? OUTLIER_ANALYSIS_MAX_CALL_USD);
    await this.prisma.$transaction(async (transaction) => {
      const row = await transaction.outlierVideoAnalysis.findUnique({
        select: { creatorId: true, weekStart: true },
        where: { id },
      });
      if (!row) {
        return;
      }
      // sql-risk-audit: ignore bulk-write-tenant-review -- outlier_video_analyses is a platform table with no tenant column; the where names one row by id.
      const settled = await transaction.outlierVideoAnalysis.updateMany({
        data: {
          analysedAt: now,
          costUsd: cost,
          ...(outcome.status === 'analysed'
            ? {
                guess: outcome.guess,
                seen: outcome.seen,
                videoFormat: outcome.format,
              }
            : { failureReason: outcome.reason }),
          status: outcome.status,
        },
        where: { id, status: 'claimed' },
      });
      if (settled.count === 0) {
        return;
      }
      // sql-risk-audit: ignore bulk-write-tenant-review -- outlier_analysis_budgets is a platform table with no tenant column; the where names one week.
      await transaction.outlierAnalysisBudget.updateMany({
        data: {
          spentUsd: { increment: cost.minus(OUTLIER_ANALYSIS_MAX_CALL_USD) },
          ...(cost.greaterThan(OUTLIER_ANALYSIS_MAX_CALL_USD)
            ? { overrunVersion: OUTLIER_ANALYZER_VERSION }
            : {}),
        },
        where: { weekStart: row.weekStart },
      });
      const creator = await transaction.outlierCreator.findFirst({
        select: { id: true },
        where: { id: row.creatorId, status: { not: 'removed' } },
      });
      if (!creator) {
        // sql-risk-audit: ignore bulk-write-tenant-review -- outlier_video_analyses is a platform table with no tenant column; the where names one row by id.
        await transaction.outlierVideoAnalysis.deleteMany({ where: { id } });
      }
    });
  }

  /** A video no call was paid for, kept so it is not tried again. */
  async recordUnread(
    video: OutlierAnalysisVideo,
    reason: string,
    now: Date,
  ): Promise<void> {
    await this.prisma.outlierVideoAnalysis.createMany({
      data: [
        {
          ...this.toRow(video, startOfReadWeek(now)),
          analysedAt: now,
          costUsd: 0,
          failureReason: reason,
          status: 'not_analysed',
        },
      ],
      skipDuplicates: true,
    });
  }

  /** Ends claims of runs that died. Their reserved cost stays spent. */
  async endInterrupted(now: Date): Promise<number> {
    // sql-risk-audit: ignore bulk-write-tenant-review -- outlier_video_analyses is a platform table with no tenant column; every stale claim is ended.
    const ended = await this.prisma.outlierVideoAnalysis.updateMany({
      data: {
        analysedAt: now,
        costUsd: OUTLIER_ANALYSIS_MAX_CALL_USD,
        failureReason: 'interrupted',
        status: 'not_analysed',
      },
      where: {
        createdAt: { lt: new Date(now.getTime() - OUTLIER_ANALYSIS_CLAIM_MS) },
        status: 'claimed',
      },
    });
    return ended.count;
  }

  /** True once a call cost more than the most it was planned to. */
  private async hasCostOverrun(): Promise<boolean> {
    const overrun = await this.prisma.outlierAnalysisBudget.findFirst({
      select: { id: true },
      where: { overrunVersion: OUTLIER_ANALYZER_VERSION },
    });
    return overrun !== null;
  }

  private toRow(video: OutlierAnalysisVideo, weekStart: Date) {
    return {
      analyzerVersion: OUTLIER_ANALYZER_VERSION,
      creatorId: video.creatorId,
      externalId: video.externalId,
      model: OUTLIER_VIDEO_ANALYSIS_MODEL_KEY,
      platform: video.platform,
      weekStart,
    };
  }
}
