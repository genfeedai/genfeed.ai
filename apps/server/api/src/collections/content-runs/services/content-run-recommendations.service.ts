import { assertPlatformAvailable } from '@api/action-origin/youtube-app-only.policy';
import {
  computeVariantPerformanceScore,
  rankByScoreDesc,
} from '@api/collections/content-performance/utils/variant-performance-scoring.util';
import {
  assertNotJournaledRun,
  hydrateContentRun,
  isContentRunRecord,
  toContentRunJsonValue,
} from '@api/collections/content-runs/utils/content-run-data.util';
import { NotFoundException } from '@api/exceptions/not-found.exception';
import { scopedWhere } from '@api/index';
import {
  ContentOptimizationService,
  type WinnerContentSignal,
} from '@api/services/content-optimization/content-optimization.service';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { areDerivedMetricsPermitted } from '@genfeedai/contracts/analytics';
import type {
  ContentRunAnalyticsSummary,
  ContentRunRecommendation,
  ContentRunVariant,
} from '@genfeedai/contracts/interfaces';
import { LoggerService } from '@libs/logger/logger.service';
import { Traced } from '@libs/tracing/traced';
import { Injectable } from '@nestjs/common';

type ContentRunRow = {
  brandId?: string | null;
  config: unknown;
  contract?: string | null;
  id: string;
  status: string;
};

type PerformanceRow = {
  clicks?: number | null;
  comments?: number | null;
  contentRunId?: string | null;
  engagementRate?: number | null;
  likes?: number | null;
  performanceScore?: number | null;
  platform?: string | null;
  saves?: number | null;
  shares?: number | null;
  variantId?: string | null;
  views?: number | null;
};

export interface RunVariantScore {
  avgEngagementRate: number;
  avgPerformanceScore: number;
  contentType?: string;
  format?: string;
  platform?: string;
  rank: number;
  score: number;
  totalEngagements: number;
  totalRecords: number;
  totalViews: number;
  variantId: string;
}

export interface RunRecommendationResult {
  analyticsSummary: ContentRunAnalyticsSummary;
  recommendations: ContentRunRecommendation[];
  scores: RunVariantScore[];
  updatedRun: Record<string, unknown>;
}

type VariantAccumulator = {
  contentType?: string;
  format?: string;
  platform?: string;
  totalEngagementRate: number;
  totalEngagements: number;
  totalPerformanceScore: number;
  totalRecords: number;
  totalViews: number;
  variantId: string;
};

@Traced()
@Injectable()
export class ContentRunRecommendationsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly contentOptimizationService: ContentOptimizationService,
    private readonly logger: LoggerService,
  ) {}

  private readConfig(run: ContentRunRow): Record<string, unknown> {
    return isContentRunRecord(run.config) ? run.config : {};
  }

  private readVariants(config: Record<string, unknown>): ContentRunVariant[] {
    return Array.isArray(config.variants)
      ? config.variants.filter((variant): variant is ContentRunVariant =>
          isContentRunRecord(variant),
        )
      : [];
  }

  private readString(value: unknown): string | undefined {
    return typeof value === 'string' && value.trim().length > 0
      ? value.trim()
      : undefined;
  }

  private readNumber(value: number | null | undefined): number {
    return typeof value === 'number' && Number.isFinite(value) ? value : 0;
  }

  private getVariantId(row: PerformanceRow): string {
    return (
      this.readString(row.variantId) ??
      this.readString(
        isContentRunRecord((row as Record<string, unknown>).data)
          ? ((row as Record<string, unknown>).data as Record<string, unknown>)
              .variantId
          : undefined,
      ) ??
      'run-total'
    );
  }

  private buildVariantLookup(
    variants: ContentRunVariant[],
  ): Map<string, ContentRunVariant> {
    return new Map(variants.map((variant) => [variant.id, variant]));
  }

  private aggregateRows(
    rows: PerformanceRow[],
    variants: ContentRunVariant[],
  ): RunVariantScore[] {
    const variantLookup = this.buildVariantLookup(variants);
    const groups = new Map<string, VariantAccumulator>();

    for (const row of rows) {
      // A variant is scored against the others, which needs permission.
      if (!areDerivedMetricsPermitted(row.platform)) continue;
      const variantId = this.getVariantId(row);
      const variant = variantLookup.get(variantId);
      const totalEngagements =
        this.readNumber(row.likes) +
        this.readNumber(row.comments) +
        this.readNumber(row.shares) +
        this.readNumber(row.saves) +
        this.readNumber(row.clicks);
      const current = groups.get(variantId) ?? {
        contentType: variant?.type,
        format: variant?.format,
        platform: variant?.platform ?? row.platform ?? undefined,
        totalEngagementRate: 0,
        totalEngagements: 0,
        totalPerformanceScore: 0,
        totalRecords: 0,
        totalViews: 0,
        variantId,
      };

      current.totalEngagementRate += this.readNumber(row.engagementRate);
      current.totalEngagements += totalEngagements;
      current.totalPerformanceScore += this.readNumber(row.performanceScore);
      current.totalRecords += 1;
      current.totalViews += this.readNumber(row.views);
      groups.set(variantId, current);
    }

    const scored = [...groups.values()].map((group) => {
      const avgEngagementRate =
        group.totalEngagementRate / Math.max(group.totalRecords, 1);
      const avgPerformanceScore =
        group.totalPerformanceScore / Math.max(group.totalRecords, 1);

      return {
        avgEngagementRate,
        avgPerformanceScore,
        contentType: group.contentType,
        format: group.format,
        platform: group.platform,
        score: computeVariantPerformanceScore({
          avgEngagementRate,
          avgPerformanceScore,
          totalViews: group.totalViews,
        }),
        totalEngagements: group.totalEngagements,
        totalRecords: group.totalRecords,
        totalViews: group.totalViews,
        variantId: group.variantId,
      };
    });

    return rankByScoreDesc(scored);
  }

  private buildAnalyticsSummary(
    scores: RunVariantScore[],
    rowCount: number,
  ): ContentRunAnalyticsSummary {
    const winner = scores[0];
    const totalViews = scores.reduce((sum, score) => sum + score.totalViews, 0);
    const totalEngagements = scores.reduce(
      (sum, score) => sum + score.totalEngagements,
      0,
    );
    const avgEngagementRate =
      scores.reduce((sum, score) => sum + score.avgEngagementRate, 0) /
      Math.max(scores.length, 1);

    return {
      engagementRate: avgEngagementRate,
      engagements: totalEngagements,
      impressions: totalViews,
      metadata: {
        sampleSize: rowCount,
        scoreWeights: {
          engagementRate: 0.3,
          performanceScore: 0.6,
          volume: 0.1,
        },
        variantScores: scores,
      },
      summary: winner
        ? `${winner.variantId} leads with ${winner.score.toFixed(1)} weighted score.`
        : 'No variant performance has been synced for this run.',
      topSignals: winner
        ? [
            winner.platform ? `Platform: ${winner.platform}` : undefined,
            winner.format ? `Format: ${winner.format}` : undefined,
            `Avg engagement: ${winner.avgEngagementRate.toFixed(2)}%`,
            `Performance score: ${winner.avgPerformanceScore.toFixed(1)}`,
          ].filter((signal): signal is string => Boolean(signal))
        : [],
      winningVariantId: winner?.variantId,
    };
  }

  private buildRecommendations(
    config: Record<string, unknown>,
    scores: RunVariantScore[],
  ): ContentRunRecommendation[] {
    const winner = scores[0];
    if (!winner) {
      return [
        {
          action:
            'Sync or import analytics for this run before choosing a winner.',
          confidence: 0.4,
          metadata: { reason: 'missing_performance_rows' },
          rationale:
            'Winner detection needs at least one performance record tied to this content run.',
          type: 'collect_run_analytics',
        },
      ];
    }

    const lowPerformers = scores.filter(
      (score) => score.rank > 1 && score.score < winner.score * 0.5,
    );
    const brief = isContentRunRecord(config.brief) ? config.brief : {};
    const hook =
      this.readString(brief.hypothesis) ??
      this.readString(brief.angle) ??
      winner.variantId;

    const recommendations: ContentRunRecommendation[] = [
      {
        action: `Extend ${winner.variantId} into the next highest-fit format.`,
        confidence: Math.min(winner.score / 100, 0.95),
        metadata: {
          format: winner.format,
          platform: winner.platform,
          score: winner.score,
          variantId: winner.variantId,
        },
        rationale:
          'The winning variant has the strongest blend of performance score, engagement rate, and audience volume.',
        type: 'extend_winner_format',
      },
      {
        action: 'Clone the winning hook into a fresh trend brief.',
        confidence: Math.min(winner.avgEngagementRate / 10, 0.9),
        metadata: {
          hook,
          sourceVariantId: winner.variantId,
        },
        rationale:
          'The hook is the highest-confidence reusable element from this run.',
        type: 'clone_hook_into_trend',
      },
    ];

    if (winner.totalEngagements > 0) {
      recommendations.push({
        action: 'Create a follow-up from comments and engagement signals.',
        confidence: Math.min(winner.totalEngagements / 1000, 0.85),
        metadata: {
          engagements: winner.totalEngagements,
          sourceVariantId: winner.variantId,
        },
        rationale:
          'The winning variant has enough engagement to justify a reply or follow-up angle.',
        type: 'create_follow_up_from_engagement',
      });
    }

    if (lowPerformers.length > 0) {
      recommendations.push({
        action: 'Retire or rewrite variants that materially trail the winner.',
        confidence: 0.7,
        metadata: {
          retiredVariantIds: lowPerformers.map((score) => score.variantId),
          winnerScore: winner.score,
        },
        rationale:
          'Low-scoring variants are below half of the winning weighted score.',
        type: 'retire_low_performing_variants',
      });
    }

    return recommendations;
  }

  async analyzeRun(
    organizationId: string,
    runId: string,
  ): Promise<RunRecommendationResult> {
    const run = (await this.prisma.contentRun.findFirst({
      where: scopedWhere(organizationId, { id: runId }),
    })) as unknown as ContentRunRow | null;

    if (!run) {
      throw new NotFoundException('ContentRun', runId);
    }
    assertNotJournaledRun(run);

    const config = this.readConfig(run);
    const variants = this.readVariants(config);
    const rows = (await this.prisma.contentPerformance.findMany({
      where: scopedWhere(organizationId, { contentRunId: runId }),
    })) as PerformanceRow[];
    // The result is stored on the run for everyone, so an outside caller is
    // refused rather than leaving a summary without YouTube behind.
    for (const { platform } of [...variants, ...rows]) {
      assertPlatformAvailable(platform);
    }
    const scores = this.aggregateRows(rows, variants);
    const analyticsSummary = this.buildAnalyticsSummary(scores, rows.length);
    const recommendations = this.buildRecommendations(config, scores);
    const nextConfig = {
      ...config,
      analyticsSummary,
      recommendations,
    };

    const updatedRun = (await this.prisma.contentRun.update({
      data: { config: toContentRunJsonValue(nextConfig) },
      where: scopedWhere(organizationId, { id: runId }),
    })) as unknown as Record<string, unknown>;

    const winner = scores[0];
    if (winner) {
      await this.requeueWinnerIntoTrends(organizationId, run, config, winner);
    }

    return {
      analyticsSummary,
      recommendations,
      scores,
      updatedRun: hydrateContentRun(updatedRun) ?? updatedRun,
    };
  }

  /**
   * Feed the run's winning variant back into trend ingestion (issue #166).
   * Best-effort: a trend-enrichment failure must never break run analysis, and
   * the enrichment itself is gated per-org/brand by the trend opt-in flag.
   */
  private async requeueWinnerIntoTrends(
    organizationId: string,
    run: ContentRunRow,
    config: Record<string, unknown>,
    winner: RunVariantScore,
  ): Promise<void> {
    try {
      const brief = isContentRunRecord(config.brief) ? config.brief : {};
      const hook =
        this.readString(brief.hypothesis) ??
        this.readString(brief.angle) ??
        winner.variantId;

      const signal: WinnerContentSignal = {
        avgEngagementRate: winner.avgEngagementRate,
        contentRunId: run.id,
        format: winner.format,
        hook,
        platform: winner.platform,
        variantId: winner.variantId,
      };

      await this.contentOptimizationService.requeueWinnerIntoTrends(
        organizationId,
        this.readString(run.brandId),
        signal,
      );
    } catch (error) {
      this.logger.warn(
        'Failed to requeue winner into trends; continuing run analysis',
        { error, runId: run.id },
      );
    }
  }
}
