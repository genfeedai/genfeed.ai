import { AnalyticsAggregationService } from '@api/collections/posts/services/analytics-aggregation.service';
import { scopedWhere } from '@api/index';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { AnalyticsMetric, IngredientCategory } from '@genfeedai/contracts';
import type { WhatWorkedFormat } from '@genfeedai/contracts/constants';
import type { AgentWhatWorkedItem } from '@genfeedai/contracts/interfaces';
import { Traced } from '@libs/tracing/traced';
import { Injectable } from '@nestjs/common';

/** Posts read before the format and platform cuts, so a cut still leaves a full list. */
const CANDIDATE_LIMIT = 40;
const TITLE_MAX_LENGTH = 90;
const DAY_MS = 24 * 60 * 60 * 1000;

const FORMAT_CATEGORY: Record<WhatWorkedFormat, IngredientCategory> = {
  image: IngredientCategory.IMAGE,
  video: IngredientCategory.VIDEO,
};

export interface OwnWhatWorkedQuery {
  brandId?: string;
  format?: WhatWorkedFormat;
  limit: number;
  organizationId: string;
  periodDays: number;
  platform?: string;
}

function excerpt(text: string): string {
  const flat = text.replace(/\s+/g, ' ').trim();
  return flat.length > TITLE_MAX_LENGTH
    ? `${flat.slice(0, TITLE_MAX_LENGTH - 1)}…`
    : flat;
}

/**
 * The brand's own best posts over a period, for one format, with the numbers a
 * person judges a reference by: views, saves and the average watch time the
 * platform reported. Ranked by views. A post with no finished image or video
 * has no format, so a format cut leaves it out.
 */
@Traced()
@Injectable()
export class WhatWorkedService {
  constructor(
    private readonly aggregation: AnalyticsAggregationService,
    private readonly prisma: PrismaService,
  ) {}

  async readOwn(query: OwnWhatWorkedQuery): Promise<AgentWhatWorkedItem[]> {
    await this.aggregation.assertBrandInScope(
      query.brandId,
      query.organizationId,
    );
    const endDate = new Date();
    const startDate = new Date(endDate.getTime() - query.periodDays * DAY_MS);
    const top = await this.aggregation.getTopPerformingContent(
      query.organizationId,
      query.brandId,
      CANDIDATE_LIMIT,
      AnalyticsMetric.VIEWS,
      startDate,
      endDate,
    );
    const wantedPlatform = query.platform?.trim().toLowerCase();
    const candidates = wantedPlatform
      ? top.filter((post) => post.platform.toLowerCase() === wantedPlatform)
      : top;
    if (candidates.length === 0) return [];

    const postIds = candidates.map((post) => post.postId);
    const [media, watch] = await Promise.all([
      this.readFirstMedia(query.organizationId, postIds),
      this.readAverageWatch(query.organizationId, postIds, startDate),
    ]);

    const items: AgentWhatWorkedItem[] = [];
    for (const post of candidates) {
      const first = media.get(post.postId);
      if (query.format && first?.category !== FORMAT_CATEGORY[query.format]) {
        continue;
      }
      const averageWatch = watch.get(post.postId);
      const title =
        post.title && post.title !== 'Untitled'
          ? excerpt(post.title)
          : excerpt(post.description) || 'Untitled';
      items.push({
        ...(averageWatch !== undefined
          ? { averageWatchSeconds: averageWatch }
          : {}),
        id: post.postId,
        ...(first
          ? {
              media: {
                ingredientId: first.ingredientId,
                kind:
                  first.category === IngredientCategory.VIDEO
                    ? ('video' as const)
                    : ('image' as const),
              },
            }
          : {}),
        platform: post.platform,
        postedAt: new Date(post.publishDate).toISOString(),
        saves: post.saves,
        source: 'own',
        title,
        ...(post.url ? { url: post.url } : {}),
        views: post.views,
      });
      if (items.length >= query.limit) break;
    }
    return items;
  }

  /** The first finished image or video of each post, in the post's own order. */
  private async readFirstMedia(
    organizationId: string,
    postIds: string[],
  ): Promise<
    Map<string, { category: IngredientCategory; ingredientId: string }>
  > {
    // sql-risk-audit: ignore unbounded-read -- Bounded by `postIds`, at most CANDIDATE_LIMIT top posts, each with a handful of media rows.
    const rows = await this.prisma.postIngredient.findMany({
      orderBy: { position: 'asc' },
      select: {
        ingredient: { select: { category: true } },
        ingredientId: true,
        postId: true,
      },
      where: {
        ingredient: {
          is: {
            category: {
              in: [IngredientCategory.IMAGE, IngredientCategory.VIDEO],
            },
            isDeleted: false,
          },
        },
        organizationId,
        postId: { in: postIds },
      },
    });
    const first = new Map<
      string,
      { category: IngredientCategory; ingredientId: string }
    >();
    for (const row of rows) {
      if (!first.has(row.postId)) {
        first.set(row.postId, {
          category: row.ingredient.category as IngredientCategory,
          ingredientId: row.ingredientId,
        });
      }
    }
    return first;
  }

  /** The longest average a platform reported for each post since `since`. */
  private async readAverageWatch(
    organizationId: string,
    postIds: string[],
    since: Date,
  ): Promise<Map<string, number>> {
    const groups = await this.prisma.postAnalytics.groupBy({
      _max: { averageWatchTimeSeconds: true },
      by: ['postId'],
      where: scopedWhere(organizationId, {
        date: { gte: since },
        postId: { in: postIds },
      }),
    });
    const average = new Map<string, number>();
    for (const group of groups) {
      const seconds = group._max.averageWatchTimeSeconds;
      if (typeof seconds === 'number' && seconds > 0) {
        average.set(group.postId, Math.round(seconds));
      }
    }
    return average;
  }
}
