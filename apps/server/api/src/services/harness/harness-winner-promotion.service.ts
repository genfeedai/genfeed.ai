import {
  type PerformanceContentItem,
  PerformanceSummaryService,
} from '@api/collections/content-performance/services/performance-summary.service';
import type { ContextEmbeddingAdmissionPrincipal } from '@api/collections/contexts/interfaces/context-embedding-write.interface';
import { ContextEmbeddingWriteService } from '@api/collections/contexts/services/context-embedding-write.service';
import { ContextsService } from '@api/collections/contexts/services/contexts.service';
import { resolveOptionalProvider } from '@api/helpers/utils/module-ref/resolve-optional-provider.util';
import { scopedWhere } from '@api/index';
import {
  PERFORMANCE_WINNER_KIND,
  PERFORMANCE_WINNER_SOURCE,
} from '@api/services/harness/harness-context-sources.util';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { areDerivedMetricsPermitted } from '@genfeedai/contracts/analytics';
import { isXPlatform, scoreXPublicMetricsPer1k } from '@genfeedai/harness';
import type { Prisma } from '@genfeedai/prisma';
import { Traced } from '@libs/tracing/traced';
import { Injectable, Optional, type Type } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';

/**
 * How far back promotion looks for measured posts. The weekly summary's own
 * default is seven days, which left a brand whose last measured post was older
 * than a week with nothing to promote.
 */
const WINNER_PROMOTION_WINDOW_DAYS = 30;

/** Why a brand's promotion run had no candidate to promote. */
type WinnerPromotionEmptyReason =
  | 'no_measured_posts_in_window'
  | 'no_usable_content';

export type PromoteWinnersParams = {
  brandId: string;
  organizationId: string;
  /** Max winners to promote this run. */
  limit?: number;
  platform?: string;
};

export type WinnerPromotionCandidate = {
  content: string;
  item: PerformanceContentItem;
};

export type ListPromotedWinnersParams = {
  organizationId: string;
  brandId: string;
  from: Date;
  to: Date;
  limit?: number;
};

export type PromotedWinner = {
  content: string;
  platform?: string;
  engagementRate?: number;
  postId?: string;
  promotedAt: string;
};

/**
 * Promotes high-engagement posts into the brand performance-winners context
 * base. Entries are embedded on write (Postgres pgvector) so generation can
 * retrieve them by topic for brand-native content context.
 */
@Traced()
@Injectable()
export class HarnessWinnerPromotionService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly embeddingWriter: ContextEmbeddingWriteService,
    @Optional()
    private readonly performanceSummaryService?: PerformanceSummaryService,
    @Optional()
    private readonly contextsService?: ContextsService,
    @Optional()
    private readonly moduleRef?: ModuleRef,
  ) {}

  async discoverTopPerformers(params: PromoteWinnersParams): Promise<{
    contextBaseId: string;
    items: WinnerPromotionCandidate[];
    reason?: WinnerPromotionEmptyReason;
    skipped: number;
  }> {
    const limit = params.limit ?? 5;
    const performanceSummaryService = this.resolveProvider(
      this.performanceSummaryService,
      PerformanceSummaryService,
    );
    if (!performanceSummaryService) {
      throw new Error('Performance summary service is unavailable');
    }
    const summary = await performanceSummaryService.getWeeklySummary(
      params.organizationId,
      params.brandId,
      {
        startDate: new Date(
          Date.now() - WINNER_PROMOTION_WINDOW_DAYS * 24 * 60 * 60 * 1000,
        ),
        topN: limit,
        worstN: 0,
      },
    );

    let performers = summary.topPerformers ?? [];
    if (params.platform) {
      const platform = params.platform.toLowerCase();
      performers = performers.filter((item) =>
        String(item.platform ?? '')
          .toLowerCase()
          .includes(platform),
      );
    }

    // When ranking X posts, prefer algo-inspired public-metric weights
    // (conversation/saves > likes) over flat engagement rate order.
    performers = this.rankPerformersForPromotion(performers);

    const contextBase = await this.ensureWinnersContextBase(
      params.organizationId,
      params.brandId,
    );

    const seenContent = new Set<string>();
    const seenPostIds = new Set<string>();
    const boundedPerformers = performers.slice(0, limit);
    const items = boundedPerformers.flatMap((item) => {
      const content = this.describePerformer(item);
      if (!content) return [];
      const postId = item.postId;
      if (
        seenContent.has(content) ||
        (postId !== undefined && seenPostIds.has(postId))
      ) {
        return [];
      }
      seenContent.add(content);
      if (postId !== undefined) seenPostIds.add(postId);
      return [{ content, item }];
    });
    const reason: WinnerPromotionEmptyReason | undefined =
      items.length > 0
        ? undefined
        : performers.length === 0
          ? 'no_measured_posts_in_window'
          : 'no_usable_content';
    return {
      contextBaseId: contextBase.id,
      items,
      ...(reason ? { reason } : {}),
      skipped: boundedPerformers.length - items.length,
    };
  }

  async promoteTopPerformer(
    organizationId: string,
    contextBaseId: string,
    candidate: WinnerPromotionCandidate,
    principal: ContextEmbeddingAdmissionPrincipal,
  ): Promise<{ promoted: number; skipped: number }> {
    const postId = candidate.item.postId;
    const already = await this.findExistingWinnerEntry(
      contextBaseId,
      organizationId,
      postId,
      candidate.content,
    );
    if (already) return { promoted: 0, skipped: 1 };
    const contextsService = this.resolveProvider(
      this.contextsService,
      ContextsService,
    );
    if (contextsService) {
      await contextsService.addEntry(
        contextBaseId,
        {
          content: candidate.content,
          metadata: {
            engagementRate: candidate.item.engagementRate,
            kind: PERFORMANCE_WINNER_KIND,
            origin: candidate.item.origin,
            platform: candidate.item.platform,
            postId,
            promotedAt: new Date().toISOString(),
            source: PERFORMANCE_WINNER_SOURCE,
          },
          relevanceWeight: 1,
        },
        organizationId,
        undefined,
        principal,
      );
    } else {
      await this.embeddingWriter.write({
        contextBaseId,
        organizationId,
        principal,
        dto: {
          content: candidate.content,
          metadata: {
            engagementRate: candidate.item.engagementRate,
            kind: PERFORMANCE_WINNER_KIND,
            origin: candidate.item.origin,
            platform: candidate.item.platform,
            postId,
            promotedAt: new Date().toISOString(),
            source: PERFORMANCE_WINNER_SOURCE,
          },
          relevanceWeight: 1,
        },
      });
    }
    return { promoted: 1, skipped: 0 };
  }

  /**
   * Read-only lookup of winners already promoted into the brand's winners
   * context base, bounded to a window (e.g. the weekly digest period).
   * Never creates the context base — a brand with no promotion history yet
   * simply has no entries to read.
   */
  async listPromotedWinners(
    params: ListPromotedWinnersParams,
  ): Promise<PromotedWinner[]> {
    const limit = params.limit ?? 20;
    const contextBase = await this.prisma.contextBase.findFirst({
      select: { id: true },
      where: scopedWhere(params.organizationId, {
        AND: [
          { data: { equals: params.brandId, path: ['brandId'] } },
          {
            data: {
              equals: 'harness-performance-winners',
              path: ['purpose'],
            },
          },
        ],
      }),
    });
    if (!contextBase) return [];

    const entries = await this.prisma.contextEntry.findMany({
      orderBy: { createdAt: 'desc' },
      select: { data: true },
      take: Math.max(limit * 4, 50),
      where: scopedWhere(params.organizationId, {
        contextBaseId: contextBase.id,
        isDeleted: false,
      }),
    });

    const winners = entries
      .map((entry) => this.readPromotedWinner(entry.data))
      .filter((winner): winner is PromotedWinner => {
        if (!winner) return false;
        const promotedAt = new Date(winner.promotedAt);
        return (
          !Number.isNaN(promotedAt.getTime()) &&
          promotedAt >= params.from &&
          promotedAt <= params.to
        );
      });
    return winners
      .filter((winner) => areDerivedMetricsPermitted(winner.platform))
      .sort((a, b) => (b.engagementRate ?? 0) - (a.engagementRate ?? 0))
      .slice(0, limit);
  }

  private readPromotedWinner(value: unknown): PromotedWinner | null {
    const data =
      value && typeof value === 'object' && !Array.isArray(value)
        ? (value as Record<string, unknown>)
        : null;
    if (!data) return null;
    const metadata =
      data.metadata &&
      typeof data.metadata === 'object' &&
      !Array.isArray(data.metadata)
        ? (data.metadata as Record<string, unknown>)
        : {};
    const content = typeof data.content === 'string' ? data.content : '';
    const promotedAt =
      typeof metadata.promotedAt === 'string' ? metadata.promotedAt : '';
    if (!content || !promotedAt) return null;
    return {
      content,
      engagementRate:
        typeof metadata.engagementRate === 'number'
          ? metadata.engagementRate
          : undefined,
      platform:
        typeof metadata.platform === 'string' ? metadata.platform : undefined,
      postId: typeof metadata.postId === 'string' ? metadata.postId : undefined,
      promotedAt,
    };
  }

  private async ensureWinnersContextBase(
    organizationId: string,
    brandId: string,
  ): Promise<{ id: string }> {
    const existing = await this.prisma.contextBase.findFirst({
      select: { id: true },
      where: scopedWhere(organizationId, {
        AND: [
          { data: { equals: brandId, path: ['brandId'] } },
          {
            data: {
              equals: 'harness-performance-winners',
              path: ['purpose'],
            },
          },
        ],
      }),
    });
    if (existing) {
      return existing;
    }

    return this.prisma.contextBase.create({
      data: {
        data: {
          brandId,
          isActive: true,
          label: 'Harness performance winners',
          purpose: 'harness-performance-winners',
          // Enables enhancePrompt / content-library style filters.
          type: 'content_library',
        } as Prisma.InputJsonValue,
        isDeleted: false,
        organizationId,
        sourceBrandId: brandId,
      },
      select: { id: true },
    });
  }

  private async findExistingWinnerEntry(
    contextBaseId: string,
    organizationId: string,
    postId: string | undefined,
    content: string,
  ): Promise<boolean> {
    const entries = await this.prisma.contextEntry.findMany({
      select: { data: true },
      take: 100,
      where: scopedWhere(organizationId, {
        contextBaseId,
        isDeleted: false,
      }),
    });

    return entries.some((entry) => {
      const data =
        entry.data &&
        typeof entry.data === 'object' &&
        !Array.isArray(entry.data)
          ? (entry.data as Record<string, unknown>)
          : {};
      const metadata =
        data.metadata &&
        typeof data.metadata === 'object' &&
        !Array.isArray(data.metadata)
          ? (data.metadata as Record<string, unknown>)
          : {};
      if (postId && metadata.postId === postId) {
        return true;
      }
      return data.content === content;
    });
  }

  private describePerformer(item: PerformanceContentItem): string {
    const text = (item.title || item.description || '').trim();
    if (!text) {
      return '';
    }
    const rate =
      typeof item.engagementRate === 'number'
        ? ` (${item.engagementRate.toFixed(2)}% engagement)`
        : '';
    const platform = item.platform ? ` on ${item.platform}` : '';
    const xScore = isXPlatform(item.platform)
      ? ` [x-score ${scoreXPublicMetricsPer1k({
          ...item,
          authorClosedLoops: readAuthorClosedLoops(item),
        }).toFixed(1)}/1k]`
      : '';
    const provenance =
      item.origin === 'imported' ? ' (imported from your account)' : '';
    return `Winning post${platform}${provenance}${rate}${xScore}: ${text.slice(0, 400)}`;
  }

  private resolveProvider<T>(
    direct: T | undefined,
    token: Type<T>,
  ): T | undefined {
    if (direct) {
      return direct;
    }
    return resolveOptionalProvider(this.moduleRef, token);
  }

  /**
   * Re-order top performers so X posts use Heavy-Ranker-inspired public metrics
   * (comments/saves weighted higher than likes). Non-X order is unchanged.
   */
  private rankPerformersForPromotion(
    performers: PerformanceContentItem[],
  ): PerformanceContentItem[] {
    const hasX = performers.some((item) => isXPlatform(item.platform));
    if (!hasX) {
      return performers;
    }

    return [...performers].sort((left, right) => {
      const leftIsX = isXPlatform(left.platform);
      const rightIsX = isXPlatform(right.platform);
      if (leftIsX && rightIsX) {
        const leftScore = scoreXPublicMetricsPer1k({
          ...left,
          authorClosedLoops: readAuthorClosedLoops(left),
        });
        const rightScore = scoreXPublicMetricsPer1k({
          ...right,
          authorClosedLoops: readAuthorClosedLoops(right),
        });
        return rightScore - leftScore;
      }
      if (leftIsX !== rightIsX) {
        return leftIsX ? -1 : 1;
      }
      return (right.engagementRate ?? 0) - (left.engagementRate ?? 0);
    });
  }
}

function readAuthorClosedLoops(item: PerformanceContentItem): number {
  const record = item as PerformanceContentItem & {
    authorClosedLoops?: number;
    data?: { authorClosedLoops?: number };
  };
  if (typeof record.authorClosedLoops === 'number') {
    return record.authorClosedLoops;
  }
  if (typeof record.data?.authorClosedLoops === 'number') {
    return record.data.authorClosedLoops;
  }
  return 0;
}
