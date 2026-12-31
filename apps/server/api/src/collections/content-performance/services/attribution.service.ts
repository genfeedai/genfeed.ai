import { hiddenYoutubePerformanceWhere } from '@api/action-origin/youtube-app-only.policy';
import { derivedPerformanceWhere } from '@api/analytics/derived-metrics.policy';
import type { ContentPerformanceDocument } from '@api/collections/content-performance/schemas/content-performance.schema';
import { scopedWhere } from '@api/index';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { areDerivedMetricsPermitted } from '@genfeedai/contracts/analytics';
import { LoggerService } from '@libs/logger/logger.service';
import { Traced } from '@libs/tracing/traced';
import { Injectable } from '@nestjs/common';

export interface AttributionResult {
  avgEngagementRate: number;
  avgPerformanceScore: number;
  generationId: string;
  hookUsed?: string;
  promptUsed?: string;
  totalEngagements: number;
  totalRecords: number;
  totalViews: number;
  workflowExecutionId?: string;
}

type AttributionAccumulator = {
  generationId: string;
  hookUsed?: string;
  promptUsed?: string;
  totalEngagementRate: number;
  totalEngagements: number;
  totalPerformanceScore: number;
  /** Records whose platform allows a rate or score; the averages divide by it. */
  totalRatedRecords: number;
  totalRecords: number;
  totalViews: number;
  workflowExecutionId?: string;
};

@Traced()
@Injectable()
export class AttributionService {
  constructor(
    private readonly prisma: PrismaService,
    readonly _logger: LoggerService,
  ) {}

  /**
   * Get attribution data for a specific generationId — links performance
   * back to the workflow/prompt that created the content.
   */
  async getAttributionByGenerationId(
    organizationId: string,
    generationId: string,
  ): Promise<AttributionResult | null> {
    const rows = (await this.prisma.contentPerformance.findMany({
      where: scopedWhere(organizationId, {
        generationId,
        ...hiddenYoutubePerformanceWhere(),
      }),
    })) as ContentPerformanceDocument[];

    if (!rows.length) {
      return null;
    }

    return this.toAttributionResult(
      this.aggregateRows(rows).find(
        (row) => row.generationId === generationId,
      ) ?? null,
      generationId,
    );
  }

  /**
   * Rank generation strategies by average performance score
   */
  async rankGenerationStrategies(
    organizationId: string,
    brandId?: string,
    limit = 20,
  ): Promise<AttributionResult[]> {
    // One row per measurement of every generation the organization has ever
    // published, so this read grows for as long as the account is used. Sum in
    // SQL and rank the per-strategy groups, which are far fewer than the rows.
    const groups = await this.prisma.contentPerformance.groupBy({
      _count: { _all: true },
      _sum: {
        comments: true,
        engagementRate: true,
        likes: true,
        performanceScore: true,
        saves: true,
        shares: true,
        views: true,
      },
      by: ['generationId', 'workflowExecutionId'],
      where: scopedWhere(organizationId, {
        generationId: { not: null },
        ...(brandId ? { brandId } : {}),
        ...derivedPerformanceWhere(),
      }),
    });

    return groups
      .flatMap((group) => {
        if (!group.generationId) {
          return [];
        }

        const sum = group._sum;
        return [
          {
            generationId: group.generationId,
            totalEngagementRate: sum.engagementRate ?? 0,
            totalEngagements:
              (sum.likes ?? 0) +
              (sum.comments ?? 0) +
              (sum.shares ?? 0) +
              (sum.saves ?? 0),
            totalPerformanceScore: sum.performanceScore ?? 0,
            totalRatedRecords: group._count._all,
            totalRecords: group._count._all,
            totalViews: sum.views ?? 0,
            workflowExecutionId: group.workflowExecutionId ?? undefined,
          } satisfies AttributionAccumulator,
        ];
      })
      .sort((a, b) => {
        const avgPerformanceA =
          a.totalRecords > 0 ? a.totalPerformanceScore / a.totalRecords : 0;
        const avgPerformanceB =
          b.totalRecords > 0 ? b.totalPerformanceScore / b.totalRecords : 0;
        return avgPerformanceB - avgPerformanceA;
      })
      .slice(0, limit)
      .map((row) => this.toAttributionResult(row))
      .filter((row): row is AttributionResult => row !== null);
  }

  private aggregateRows(
    rows: ContentPerformanceDocument[],
  ): AttributionAccumulator[] {
    const grouped = new Map<string, AttributionAccumulator>();

    for (const row of rows) {
      const generationId = row.generationId ?? '';
      if (!generationId) {
        continue;
      }

      const key = [
        generationId,
        row.promptUsed ?? '',
        row.hookUsed ?? '',
        row.workflowExecutionId ?? '',
      ].join('::');

      const current = grouped.get(key) ?? {
        generationId,
        hookUsed: row.hookUsed ?? undefined,
        promptUsed: row.promptUsed ?? undefined,
        totalEngagementRate: 0,
        totalEngagements: 0,
        totalPerformanceScore: 0,
        totalRatedRecords: 0,
        totalRecords: 0,
        totalViews: 0,
        workflowExecutionId: row.workflowExecutionId ?? undefined,
      };

      if (areDerivedMetricsPermitted(row.platform)) {
        current.totalEngagementRate += row.engagementRate ?? 0;
        current.totalPerformanceScore += row.performanceScore ?? 0;
        current.totalRatedRecords += 1;
      }
      current.totalEngagements +=
        (row.likes ?? 0) +
        (row.comments ?? 0) +
        (row.shares ?? 0) +
        (row.saves ?? 0);
      current.totalRecords += 1;
      current.totalViews += row.views ?? 0;

      grouped.set(key, current);
    }

    return [...grouped.values()];
  }

  private toAttributionResult(
    row: AttributionAccumulator | null,
    fallbackGenerationId?: string,
  ): AttributionResult | null {
    if (!row) {
      return null;
    }

    return {
      avgEngagementRate:
        row.totalRatedRecords > 0
          ? row.totalEngagementRate / row.totalRatedRecords
          : 0,
      avgPerformanceScore:
        row.totalRatedRecords > 0
          ? row.totalPerformanceScore / row.totalRatedRecords
          : 0,
      generationId: row.generationId || fallbackGenerationId || '',
      hookUsed: row.hookUsed ?? undefined,
      promptUsed: row.promptUsed ?? undefined,
      totalEngagements: row.totalEngagements,
      totalRecords: row.totalRecords,
      totalViews: row.totalViews,
      workflowExecutionId: row.workflowExecutionId ?? undefined,
    };
  }
}
