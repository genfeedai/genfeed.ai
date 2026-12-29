import {
  assertPlatformAvailable,
  hiddenYoutubeSql,
  hiddenYoutubeWhere,
  isYoutubeHiddenFrom,
} from '@api/action-origin/youtube-app-only.policy';
import type {
  AnalyticsAggregateResult,
  AnalyticsDateRow,
  AnalyticsPlatformDateRow,
  DistinctPostCountRow,
  EngagementBreakdown,
  GrowthTrends,
  OverviewMetrics,
  PlatformComparisonRow,
  TimeSeriesDataPoint,
  TimeSeriesDataPointWithPlatforms,
  TopContent,
  TopContentAnalyticsRow,
  TopContentPostRow,
  ViewsByDateRow,
} from '@api/collections/posts/services/analytics-aggregation.types';
import { PostAnalyticsProjection } from '@api/collections/posts/services/post-analytics.projection';
import { PostsService } from '@api/collections/posts/services/posts.service';
import { analyticsPeriodTotalsSql } from '@api/endpoints/analytics/analytics-period-sql';
import { assertAnalyticsBrandInScope } from '@api/endpoints/analytics/analytics-tenant-scope';
import { DateRangeUtil } from '@api/helpers/utils/date-range/date-range.util';
import { scopedWhere } from '@api/index';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import {
  AnalyticsMetric,
  fromPrismaCredentialPlatform,
  toPrismaCredentialPlatform,
} from '@genfeedai/contracts';
import type { IPlatformComparison } from '@genfeedai/contracts/interfaces';
import {
  Prisma,
  CredentialPlatform as PrismaCredentialPlatform,
} from '@genfeedai/prisma';
import { runHandledRawSql } from '@libs/prisma/brand-limit.context';
import { brandLimitSql } from '@libs/prisma/brand-limit.sql';
import { Traced } from '@libs/tracing/traced';
import { BadRequestException, Injectable } from '@nestjs/common';

export type {
  EngagementBreakdown,
  GrowthTrends,
  OverviewMetrics,
  TimeSeriesDataPoint,
  TimeSeriesDataPointWithPlatforms,
  TopContent,
};

const postAnalyticsProjection = new PostAnalyticsProjection();

@Traced()
@Injectable()
export class AnalyticsAggregationService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly postsService: PostsService,
  ) {}

  public async assertBrandInScope(
    brandId: string | undefined,
    organizationId: string | undefined,
  ): Promise<void> {
    await assertAnalyticsBrandInScope(
      async (where) => {
        // tenant-scope-ignore: assertAnalyticsBrandInScope always sets id and isDeleted; organizationId is omitted only for superadmin
        return this.prisma.brand.findFirst({ select: { id: true }, where });
      },
      brandId,
      organizationId,
    );
  }

  private buildBrandSqlPredicate(brandId?: string): Prisma.Sql {
    const named = brandId
      ? Prisma.sql`AND "brandId" = ${brandId}`
      : Prisma.empty;
    return Prisma.sql`${named} ${brandLimitSql('"brandId"')}`;
  }

  private buildPostAnalyticsWhere(options: {
    brandId?: string;
    endDate: Date;
    organizationId: string;
    platform?: PrismaCredentialPlatform;
    startDate: Date;
  }): Prisma.PostAnalyticsWhereInput {
    return {
      ...(options.brandId ? { brandId: options.brandId } : {}),
      date: { gte: options.startDate, lte: options.endDate },
      organizationId: options.organizationId,
      ...(options.platform
        ? { platform: options.platform }
        : hiddenYoutubeWhere(PrismaCredentialPlatform.YOUTUBE)),
    };
  }

  private parseAnalyticsPlatform(platform: string): PrismaCredentialPlatform {
    const prismaPlatform = toPrismaCredentialPlatform(platform);

    if (!prismaPlatform) {
      throw new BadRequestException(
        `Unsupported analytics platform: ${platform}`,
      );
    }

    // Prisma client enum values match the shared SCREAMING inventory 1:1.
    return prismaPlatform as PrismaCredentialPlatform;
  }

  /**
   * Get overview metrics aggregated across all posts
   */
  async getOverviewMetrics(
    organizationId: string,
    brandId?: string,
    startDate?: Date | string,
    endDate?: Date | string,
  ): Promise<OverviewMetrics> {
    const {
      startDate: parsedStartDate,
      endDate: parsedEndDate,
      previousStartDate,
      previousEndDate,
    } = DateRangeUtil.parseDateRange(startDate, endDate);

    const brandFilter = this.buildBrandSqlPredicate(brandId);
    const orgFilter = Prisma.sql`AND "organizationId" = ${organizationId}`;

    const [currentRow, previousRow, platformRows, postCount, totalBrands] =
      await Promise.all([
        runHandledRawSql('brand-filtered', () =>
          this.prisma.$queryRaw<
            Array<{
              rate_exposures: number;
              total_comments: number;
              total_likes: number;
              total_posts: number;
              total_saves: number;
              total_shares: number;
              total_views: number;
            }>
          >(
            analyticsPeriodTotalsSql({
              brandFilter,
              endDate: parsedEndDate,
              orgFilter,
              startDate: parsedStartDate,
            }),
          ),
        ),
        runHandledRawSql('brand-filtered', () =>
          this.prisma.$queryRaw<
            Array<{
              total_comments: number;
              total_likes: number;
              total_saves: number;
              total_shares: number;
              total_views: number;
            }>
          >(
            analyticsPeriodTotalsSql({
              brandFilter,
              endDate: previousEndDate,
              orgFilter,
              startDate: previousStartDate,
            }),
          ),
        ),
        this.prisma.postAnalytics.groupBy({
          _sum: { totalViews: true },
          by: ['platform'],
          orderBy: { _sum: { totalViews: 'desc' } },
          take: 20,
          where: scopedWhere(
            organizationId,
            this.buildPostAnalyticsWhere({
              brandId,
              endDate: parsedEndDate,
              organizationId,
              startDate: parsedStartDate,
            }),
          ),
        }),
        this.postsService.count(organizationId, {
          ...(brandId ? { brandId } : {}),
          // A post with no platform yet is not YouTube, so it stays counted.
          ...(isYoutubeHiddenFrom()
            ? { OR: [{ platform: null }, hiddenYoutubeWhere('youtube')] }
            : {}),
        }),
        // Authoritative brand count for the organization — org-scoped and
        // soft-delete-aware so the "Total Brands" metric matches the brand switcher.
        this.prisma.brand.count({
          where: scopedWhere(organizationId, {}),
        }),
      ]);

    const current = currentRow[0];
    const previous = previousRow[0];
    const currentViews = Number(current?.total_views ?? 0);
    const currentRateExposures = Number(current?.rate_exposures ?? 0);
    const currentEngagement =
      Number(current?.total_likes ?? 0) +
      Number(current?.total_comments ?? 0) +
      Number(current?.total_shares ?? 0) +
      Number(current?.total_saves ?? 0);
    const currentAggregate = {
      _avg: {
        engagementRate:
          currentRateExposures > 0
            ? (currentEngagement / currentRateExposures) * 100
            : 0,
      },
      _count: { _all: Number(current?.total_posts ?? 0) },
      _sum: {
        totalComments: Number(current?.total_comments ?? 0),
        totalLikes: Number(current?.total_likes ?? 0),
        totalSaves: Number(current?.total_saves ?? 0),
        totalShares: Number(current?.total_shares ?? 0),
        totalViews: currentViews,
      },
    };
    const previousAggregate = {
      _sum: {
        totalComments: Number(previous?.total_comments ?? 0),
        totalLikes: Number(previous?.total_likes ?? 0),
        totalSaves: Number(previous?.total_saves ?? 0),
        totalShares: Number(previous?.total_shares ?? 0),
        totalViews: Number(previous?.total_views ?? 0),
      },
    };

    // Prisma label (`INSTAGRAM`) in, domain id (`instagram`) out
    // (genfeedai/genfeed.ai#5424).
    const activePlatforms = (platformRows as Array<{ platform: string }>).map(
      (row) => fromPrismaCredentialPlatform(row.platform) ?? row.platform,
    );

    return postAnalyticsProjection.buildOverview({
      activePlatforms,
      currentAggregate: currentAggregate as AnalyticsAggregateResult,
      previousAggregate: previousAggregate as AnalyticsAggregateResult,
      totalBrands,
      totalPosts: postCount,
    });
  }

  /**
   * Get time series data for charts
   */
  async getTimeSeriesData(
    organizationId: string,
    brandId: string | undefined,
    startDate: Date,
    endDate: Date,
    groupBy: 'day' | 'week' = 'day',
  ): Promise<TimeSeriesDataPoint[]> {
    const where = this.buildPostAnalyticsWhere({
      brandId,
      endDate,
      organizationId,
      startDate,
    });

    const rows = await this.prisma.postAnalytics.groupBy({
      _avg: { engagementRate: true },
      _sum: {
        totalComments: true,
        totalLikes: true,
        totalSaves: true,
        totalShares: true,
        totalViews: true,
      },
      by: ['date'],
      orderBy: { date: 'asc' },
      where: scopedWhere(organizationId, where),
    });

    return postAnalyticsProjection.buildTimeSeries(
      rows as AnalyticsDateRow[],
      groupBy,
    );
  }

  /**
   * Get time series data with platform breakdown
   */
  async getTimeSeriesDataWithPlatforms(
    organizationId: string,
    brandId: string | undefined,
    startDateInput?: Date | string,
    endDateInput?: Date | string,
    groupBy: 'day' | 'week' = 'day',
  ): Promise<TimeSeriesDataPointWithPlatforms[]> {
    const { startDate, endDate } = DateRangeUtil.parseDateRange(
      startDateInput,
      endDateInput,
    );

    const where = this.buildPostAnalyticsWhere({
      brandId,
      endDate,
      organizationId,
      startDate,
    });

    const rows = await this.prisma.postAnalytics.groupBy({
      _avg: { engagementRate: true },
      _sum: {
        totalComments: true,
        totalLikes: true,
        totalSaves: true,
        totalShares: true,
        totalViews: true,
      },
      by: ['date', 'platform'],
      where: scopedWhere(organizationId, where),
    });

    return postAnalyticsProjection.buildTimeSeriesWithPlatforms(
      rows as AnalyticsPlatformDateRow[],
      startDate,
      endDate,
      groupBy,
    );
  }

  /**
   * Get platform comparison metrics
   */
  async getPlatformComparison(
    organizationId: string,
    brandId: string | undefined,
    startDateInput?: Date | string,
    endDateInput?: Date | string,
  ): Promise<IPlatformComparison[]> {
    const { startDate, endDate } = DateRangeUtil.parseDateRange(
      startDateInput,
      endDateInput,
    );

    const rows = await runHandledRawSql('brand-filtered', () =>
      this.prisma.$queryRaw<PlatformComparisonRow[]>(
        Prisma.sql`
        SELECT
          "platform"::text AS platform,
          SUM("totalViews") AS views,
          SUM("totalLikes") AS likes,
          SUM("totalComments") AS comments,
          SUM("totalShares") AS shares,
          SUM("totalSaves") AS saves,
          AVG("engagementRate") AS engagement_rate,
          COUNT(DISTINCT "postId") AS post_count
        FROM "post_analytics"
        WHERE "isDeleted" = false AND "organizationId" = ${organizationId}
          AND "date" >= ${startDate}
          AND "date" <= ${endDate}
          ${this.buildBrandSqlPredicate(brandId)}
          ${hiddenYoutubeSql('"platform"')}
        GROUP BY "platform"
        ORDER BY views DESC
        LIMIT 20
      `,
      ),
    );

    return postAnalyticsProjection.buildPlatformComparison(rows);
  }

  /**
   * Get top performing content
   */
  async getTopPerformingContent(
    organizationId: string,
    brandId: string | undefined,
    limit: number = 10,
    metric:
      | AnalyticsMetric.VIEWS
      | AnalyticsMetric.ENGAGEMENT = AnalyticsMetric.VIEWS,
    startDateInput?: Date | string,
    endDateInput?: Date | string,
  ): Promise<TopContent[]> {
    const { startDate, endDate } = DateRangeUtil.parseDateRange(
      startDateInput,
      endDateInput,
    );

    const safeLimit = Math.min(Math.max(1, limit), 100);
    // Engagement is ranked in SQL so a save-heavy post is not dropped by a
    // likes-only candidate cut before it is scored (genfeedai/genfeed.ai#5449).
    const orderBy =
      metric === AnalyticsMetric.ENGAGEMENT
        ? Prisma.sql`(MAX("totalLikes") + MAX("totalComments") + MAX("totalShares") + MAX("totalSaves")) DESC, "postId" ASC`
        : Prisma.sql`MAX("totalViews") DESC, "postId" ASC`;
    const rows = await runHandledRawSql('brand-filtered', () =>
      this.prisma.$queryRaw<TopContentAnalyticsRow[]>(
        Prisma.sql`
        SELECT
          "postId" AS post_id,
          "platform"::text AS platform,
          AVG("engagementRate") AS avg_engagement_rate,
          MAX("totalComments") AS max_comments,
          MAX("totalLikes") AS max_likes,
          MAX("totalSaves") AS max_saves,
          MAX("totalShares") AS max_shares,
          MAX("totalViews") AS max_views
        FROM "post_analytics"
        WHERE "isDeleted" = false AND "organizationId" = ${organizationId}
          AND "date" >= ${startDate}
          AND "date" <= ${endDate}
          ${this.buildBrandSqlPredicate(brandId)}
          ${hiddenYoutubeSql('"platform"')}
        GROUP BY "postId", "platform"
        ORDER BY ${orderBy}
        LIMIT ${safeLimit}
      `,
      ),
    );

    const topScored = postAnalyticsProjection.scoreTopContent(
      rows,
      metric,
      safeLimit,
    );

    // Fetch post details
    const postIds = topScored.map((s) => s.postId);
    const posts = await this.prisma.post.findMany({
      select: {
        description: true,
        id: true,
        label: true,
        publicationDate: true,
        url: true,
      },
      take: postIds.length,
      where: scopedWhere(organizationId, { id: { in: postIds } }),
    });

    return postAnalyticsProjection.buildTopContent(
      topScored,
      posts as unknown as TopContentPostRow[],
    );
  }

  /**
   * Get growth trends
   */
  async getGrowthTrends(
    organizationId: string,
    brandId: string | undefined,
    startDateInput?: Date | string,
    endDateInput?: Date | string,
  ): Promise<GrowthTrends> {
    const { startDate, endDate, previousStartDate, previousEndDate } =
      DateRangeUtil.parseDateRange(startDateInput, endDateInput);

    const where = this.buildPostAnalyticsWhere({
      brandId,
      endDate,
      organizationId,
      startDate,
    });

    const prevWhere = this.buildPostAnalyticsWhere({
      brandId,
      endDate: previousEndDate,
      organizationId,
      startDate: previousStartDate,
    });

    const [currentAggregate, previousAggregate, viewsByDateRows] =
      await Promise.all([
        this.prisma.postAnalytics.aggregate({
          _sum: {
            totalComments: true,
            totalLikes: true,
            totalSaves: true,
            totalShares: true,
            totalViews: true,
          },
          where: scopedWhere(organizationId, where),
        }),
        this.prisma.postAnalytics.aggregate({
          _sum: {
            totalComments: true,
            totalLikes: true,
            totalSaves: true,
            totalShares: true,
            totalViews: true,
          },
          where: scopedWhere(organizationId, prevWhere),
        }),
        this.prisma.postAnalytics.groupBy({
          _sum: { totalViews: true },
          by: ['date'],
          orderBy: { _sum: { totalViews: 'desc' } },
          take: 1,
          where: scopedWhere(organizationId, where),
        }),
      ]);

    return postAnalyticsProjection.buildGrowthTrends(
      currentAggregate as AnalyticsAggregateResult,
      previousAggregate as AnalyticsAggregateResult,
      viewsByDateRows as ViewsByDateRow[],
    );
  }

  /**
   * Get engagement breakdown
   */
  async getEngagementBreakdown(
    organizationId: string,
    brandId: string | undefined,
    startDateInput?: Date | string,
    endDateInput?: Date | string,
  ): Promise<EngagementBreakdown> {
    const { startDate, endDate } = DateRangeUtil.parseDateRange(
      startDateInput,
      endDateInput,
    );

    const where = this.buildPostAnalyticsWhere({
      brandId,
      endDate,
      organizationId,
      startDate,
    });

    const aggregate = await this.prisma.postAnalytics.aggregate({
      _sum: {
        totalComments: true,
        totalLikes: true,
        totalSaves: true,
        totalShares: true,
      },
      where: scopedWhere(organizationId, where),
    });

    return postAnalyticsProjection.buildEngagementBreakdown(
      aggregate as AnalyticsAggregateResult,
    );
  }

  /**
   * Get platform-level analytics (all posts for a specific platform)
   */
  async getPlatformAnalytics(
    organizationId: string,
    platform: string,
    brandId?: string,
    startDate?: Date | string,
    endDate?: Date | string,
  ): Promise<OverviewMetrics> {
    const {
      startDate: parsedStartDate,
      endDate: parsedEndDate,
      previousStartDate,
      previousEndDate,
    } = DateRangeUtil.parseDateRange(startDate, endDate);

    const normalizedPlatform = this.parseAnalyticsPlatform(platform);
    assertPlatformAvailable(normalizedPlatform);

    const where = this.buildPostAnalyticsWhere({
      brandId,
      endDate: parsedEndDate,
      organizationId,
      platform: normalizedPlatform,
      startDate: parsedStartDate,
    });

    const prevWhere = this.buildPostAnalyticsWhere({
      brandId,
      endDate: previousEndDate,
      organizationId,
      platform: normalizedPlatform,
      startDate: previousStartDate,
    });

    const [currentAggregate, previousAggregate, postCountRows] =
      await Promise.all([
        this.prisma.postAnalytics.aggregate({
          _avg: { engagementRate: true },
          _sum: {
            totalComments: true,
            totalLikes: true,
            totalSaves: true,
            totalShares: true,
            totalViews: true,
          },
          where: scopedWhere(organizationId, where),
        }),
        this.prisma.postAnalytics.aggregate({
          _sum: {
            totalComments: true,
            totalLikes: true,
            totalSaves: true,
            totalShares: true,
            totalViews: true,
          },
          where: scopedWhere(organizationId, prevWhere),
        }),
        runHandledRawSql('brand-filtered', () =>
          this.prisma.$queryRaw<DistinctPostCountRow[]>(
            Prisma.sql`
          SELECT COUNT(DISTINCT "postId") AS post_count
          FROM "post_analytics"
          WHERE "isDeleted" = false AND "organizationId" = ${organizationId}
            AND "platform" = ${normalizedPlatform}
            AND "date" >= ${parsedStartDate}
            AND "date" <= ${parsedEndDate}
            ${this.buildBrandSqlPredicate(brandId)}
        `,
          ),
        ),
      ]);

    // Authoritative brand count for the organization — org-scoped and
    // soft-delete-aware so the "Total Brands" metric matches the brand switcher.
    const totalBrands = await this.prisma.brand.count({
      where: scopedWhere(organizationId, {}),
    });

    return postAnalyticsProjection.buildPlatformOverview({
      currentAggregate: currentAggregate as AnalyticsAggregateResult,
      platform,
      previousAggregate: previousAggregate as AnalyticsAggregateResult,
      totalBrands,
      totalPosts: Number(postCountRows[0]?.post_count ?? 0),
    });
  }
}
