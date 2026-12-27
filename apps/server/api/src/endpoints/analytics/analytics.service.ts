import {
  assertPlatformAvailable,
  hiddenYoutubePostRowSql,
  hiddenYoutubeSql,
} from '@api/action-origin/youtube-app-only.policy';
import {
  type AnalyticsPeriodSelection,
  analyticsPeriodEngagementSql,
  analyticsPeriodGrowthSeriesSql,
  analyticsPeriodPlatformComparisonSql,
  analyticsPeriodSeriesSql,
  analyticsPeriodTotalsSql,
  analyticsPostPeriodSql,
  analyticsSelectionSql,
  sameTenant,
} from '@api/endpoints/analytics/analytics-period-sql';
import {
  type AnalyticsBestPostingTime,
  AnalyticsResponseProjection,
  type RawAnalyticsRow,
} from '@api/endpoints/analytics/analytics-response.projection';
import {
  assertAnalyticsBrandInScope,
  runInAnalyticsTenantScope,
} from '@api/endpoints/analytics/analytics-tenant-scope';
import { LogMethod } from '@api/helpers/decorators/log/log-method.decorator';
import { DateRangeUtil } from '@api/helpers/utils/date-range/date-range.util';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { BaseService } from '@api/shared/services/base/base.service';
import {
  AnalyticsMetric,
  CredentialPlatform,
  TargetExecutionState,
  toPrismaCredentialPlatform,
} from '@genfeedai/contracts';
import type {
  IPlatformComparison,
  IViralHooksResult,
} from '@genfeedai/contracts/interfaces';
import { Prisma } from '@genfeedai/prisma';
import { ConfigService } from '@libs/config/config.service';
import { LoggerService } from '@libs/logger/logger.service';
import { runHandledRawSql } from '@libs/prisma/brand-limit.context';
import { brandLimitSql } from '@libs/prisma/brand-limit.sql';
import { Traced } from '@libs/tracing/traced';
import { Injectable } from '@nestjs/common';

type PrismaSql = ReturnType<typeof Prisma.sql>;
type PostAnalyticsTextColumn = 'brandId' | 'organizationId';

interface PostPeriodScope {
  brandId?: string;
  endDate: Date;
  organizationId?: string;
  platform?: string;
  startDate: Date;
}

type PostGains = {
  comments?: number;
  likes?: number;
  views?: number;
};

export type { AnalyticsBestPostingTime } from '@api/endpoints/analytics/analytics-response.projection';

const analyticsResponseProjection = new AnalyticsResponseProjection();

@Traced()
@Injectable()
export class AnalyticsService extends BaseService<Record<string, unknown>> {
  constructor(
    protected readonly prisma: PrismaService,
    configService: ConfigService,
    logger: LoggerService,
  ) {
    super(prisma, 'analytic', logger, configService);
  }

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

  private postAnalyticsTextColumn(
    column: PostAnalyticsTextColumn,
    alias?: 'pa',
  ): PrismaSql {
    const prefix = alias ? `${alias}.` : '';
    return Prisma.raw(`${prefix}"${column}"`);
  }

  private postAnalyticsOptionalTextFilter(
    column: PostAnalyticsTextColumn,
    value?: string,
    alias?: 'pa',
  ): PrismaSql {
    const named = value
      ? Prisma.sql`AND ${this.postAnalyticsTextColumn(column, alias)} = ${value}`
      : Prisma.empty;
    if (column !== 'brandId') {
      return named;
    }

    return Prisma.sql`${named} ${brandLimitSql(alias ? 'pa."brandId"' : '"brandId"')}`;
  }

  private postAnalyticsOptionalPlatformFilter(
    platform?: string,
    alias?: 'pa',
  ): PrismaSql {
    if (!platform) {
      return Prisma.empty;
    }

    assertPlatformAvailable(platform);

    // The column holds the Prisma label (`INSTAGRAM`); callers pass the domain
    // id (`instagram`). An unknown value keeps its raw text and matches nothing.
    const label = toPrismaCredentialPlatform(platform) ?? String(platform);

    return Prisma.sql`AND ${Prisma.raw(`${alias ? `${alias}.` : ''}"platform"`)}::text = ${label}`;
  }

  private selectionFilter(selection: AnalyticsPeriodSelection): PrismaSql {
    return Prisma.sql`AND EXISTS (SELECT 1 FROM posts p
      WHERE p.id = "post_analytics"."postId" AND p."organizationId" = "post_analytics"."organizationId"
        AND p."brandId" = "post_analytics"."brandId" AND p."isDeleted" = false
        ${analyticsSelectionSql(selection)})`;
  }

  private postAnalyticsTopContentSortExpression(
    metric:
      | AnalyticsMetric.VIEWS
      | AnalyticsMetric.ENGAGEMENT
      | AnalyticsMetric.LIKES,
  ): PrismaSql {
    switch (metric) {
      case AnalyticsMetric.ENGAGEMENT:
        return Prisma.raw(
          '(pa."totalLikes" + pa."totalComments" + pa."totalShares" + pa."totalSaves") DESC',
        );
      case AnalyticsMetric.LIKES:
        return Prisma.raw('pa."totalLikes" DESC');
      default:
        return Prisma.raw('pa.effective_views DESC NULLS LAST');
    }
  }

  @LogMethod({ level: 'log', logEnd: true, logError: true, logStart: true })
  public async getTimeSeriesData(
    startDate: string,
    endDate: string,
    organizationId?: string,
    brandId?: string,
    selection: AnalyticsPeriodSelection = {},
  ): Promise<unknown[]> {
    // Parse dates
    const start = new Date(startDate);
    const end = new Date(endDate);
    end.setUTCHours(23, 59, 59, 999); // Include the entire end date (UTC)

    const rawResults = await runHandledRawSql('brand-filtered', () =>
      this.prisma.$queryRaw<RawAnalyticsRow[]>(
        analyticsPeriodSeriesSql({
          brandFilter: this.postAnalyticsOptionalTextFilter('brandId', brandId),
          endDate: end,
          orgFilter: Prisma.sql`${this.postAnalyticsOptionalTextFilter('organizationId', organizationId)} ${this.selectionFilter(selection)}`,
          startDate: start,
        }),
      ),
    );

    return analyticsResponseProjection.buildTimeSeries(rawResults, start, end);
  }

  /**
   * Get high-level overview analytics
   */
  @LogMethod({ level: 'log', logEnd: true, logError: true, logStart: true })
  public async getOverview(
    startDateStr?: string,
    endDateStr?: string,
    brandId?: string,
    organizationId?: string,
    selection: AnalyticsPeriodSelection = {},
  ): Promise<unknown> {
    const { startDate, endDate, previousStartDate, previousEndDate } =
      DateRangeUtil.parseDateRange(startDateStr, endDateStr);

    // Build conditional WHERE fragments
    const brandFilter = this.postAnalyticsOptionalTextFilter(
      'brandId',
      brandId,
    );
    const orgFilter = Prisma.sql`${this.postAnalyticsOptionalTextFilter('organizationId', organizationId)} ${this.selectionFilter(selection)}`;
    const publishedFilter = Prisma.sql`${brandFilter} ${this.postAnalyticsOptionalTextFilter('organizationId', organizationId)} ${analyticsSelectionSql(selection, 'posts')}`;

    const [current, previous, { brandCount, orgCount }] = await Promise.all([
      this.fetchOverviewCurrentMetrics(
        startDate,
        endDate,
        brandFilter,
        orgFilter,
        publishedFilter,
      ),
      this.fetchOverviewPreviousMetrics(
        previousStartDate,
        previousEndDate,
        brandFilter,
        orgFilter,
        publishedFilter,
      ),
      runInAnalyticsTenantScope(organizationId, () =>
        this.countOverviewEntities(organizationId),
      ),
    ]);

    const metrics = analyticsResponseProjection.buildOverview(
      current,
      previous,
    );

    return {
      ...metrics,
      brandCount,
      organizationCount: orgCount,
    };
  }

  private async fetchOverviewCurrentMetrics(
    startDate: Date,
    endDate: Date,
    brandFilter: PrismaSql,
    orgFilter: PrismaSql,
    publishedFilter: PrismaSql,
  ): Promise<RawAnalyticsRow> {
    const currentMetrics = await runHandledRawSql('brand-filtered', () =>
      this.prisma.$queryRaw<RawAnalyticsRow[]>(
        analyticsPeriodTotalsSql({
          brandFilter,
          publishedFilter,
          endDate,
          orgFilter,
          startDate,
        }),
      ),
    );
    return this.withDerivedOverviewMetrics(currentMetrics[0]);
  }

  private async fetchOverviewPreviousMetrics(
    previousStartDate: Date,
    previousEndDate: Date,
    brandFilter: PrismaSql,
    orgFilter: PrismaSql,
    publishedFilter: PrismaSql,
  ): Promise<RawAnalyticsRow> {
    const previousMetrics = await runHandledRawSql('brand-filtered', () =>
      this.prisma.$queryRaw<RawAnalyticsRow[]>(
        analyticsPeriodTotalsSql({
          brandFilter,
          publishedFilter,
          endDate: previousEndDate,
          orgFilter,
          startDate: previousStartDate,
        }),
      ),
    );

    return this.withDerivedOverviewMetrics(previousMetrics[0]);
  }

  private withDerivedOverviewMetrics(
    row: RawAnalyticsRow | undefined,
  ): RawAnalyticsRow {
    const totalComments = Number(row?.total_comments ?? 0);
    const totalLikes = Number(row?.total_likes ?? 0);
    const totalSaves = Number(row?.total_saves ?? 0);
    const totalShares = Number(row?.total_shares ?? 0);
    const totalViews = Number(row?.total_views ?? 0);
    const rateExposures = Number(row?.rate_exposures ?? 0);
    const totalEngagement =
      totalLikes + totalComments + totalShares + totalSaves;

    return {
      avg_engagement_rate:
        rateExposures > 0 ? (totalEngagement / rateExposures) * 100 : 0,
      ...row,
      total_comments: totalComments,
      total_engagement: totalEngagement,
      total_likes: totalLikes,
      total_posts: Number(row?.total_posts ?? 0),
      total_saves: totalSaves,
      total_shares: totalShares,
      total_views: totalViews,
    };
  }

  private async countOverviewEntities(
    organizationId?: string,
  ): Promise<{ brandCount: number; orgCount: number }> {
    // Count organizations and brands via Prisma
    const orgWhere = organizationId
      ? { isDeleted: false, id: organizationId }
      : { isDeleted: false };
    const brandWhere = organizationId
      ? { isDeleted: false, organizationId }
      : { isDeleted: false };

    const [orgCount, brandCount] = await Promise.all([
      this.prisma.organization.count({ where: orgWhere }),
      this.prisma.brand.count({ where: brandWhere }),
    ]);

    return { brandCount, orgCount };
  }

  @LogMethod({ level: 'log', logEnd: true, logError: true, logStart: true })
  public async getBestPostingTimes(
    startDateStr?: string,
    endDateStr?: string,
    brandId?: string,
    organizationId?: string,
  ): Promise<AnalyticsBestPostingTime[]> {
    const { startDate, endDate } = DateRangeUtil.parseDateRange(
      startDateStr,
      endDateStr,
    );

    const brandFilter = this.postAnalyticsOptionalTextFilter(
      'brandId',
      brandId,
      'pa',
    );
    const orgFilter = this.postAnalyticsOptionalTextFilter(
      'organizationId',
      organizationId,
      'pa',
    );

    // Group by platform and publish hour (post_analytics.date is midnight UTC),
    // deduplicated to each post's latest in-window snapshot.
    const results = await runHandledRawSql(
      'brand-filtered',
      () => this.prisma.$queryRaw<RawAnalyticsRow[]>`
      WITH latest_per_post AS (
        SELECT DISTINCT ON (pa."postId", pa."platform")
          pa."postId",
          pa."platform"::text AS platform,
          pa."date",
          pa."engagementRate",
          pa."totalLikes",
          pa."totalComments",
          pa."totalShares",
          CASE WHEN pa."totalViews" > 0 THEN pa."totalViews" ELSE COALESCE(pa."impressions", 0) END AS effective_views,
          p."publishedAt"
        FROM "post_analytics" pa
        LEFT JOIN "posts" p ON p.id = pa."postId"
          AND p."organizationId" = pa."organizationId"
          AND p."isDeleted" = false
        WHERE pa."isDeleted" = false
          AND pa."date" >= ${startDate} AND pa."date" <= ${endDate}
          ${brandFilter}
          ${orgFilter}
          ${hiddenYoutubeSql('pa."platform"')}
        ORDER BY pa."postId", pa."platform", pa."date" DESC
      ),
      hour_stats AS (
        SELECT
          platform,
          EXTRACT(HOUR FROM COALESCE("publishedAt", "date")) AS hour,
          AVG(
            CASE
              WHEN "engagementRate" > 0 THEN "engagementRate"
              WHEN effective_views > 0
                THEN (("totalLikes" + "totalComments" + "totalShares")::float / effective_views) * 100
              ELSE 0
            END
          ) AS avg_engagement_rate,
          COUNT(*) AS post_count
        FROM latest_per_post
        GROUP BY platform, EXTRACT(HOUR FROM COALESCE("publishedAt", "date"))
      ),
      ranked AS (
        SELECT
          platform,
          hour,
          avg_engagement_rate,
          post_count,
          ROW_NUMBER() OVER (PARTITION BY platform ORDER BY avg_engagement_rate DESC, post_count DESC) AS rn
        FROM hour_stats
      )
      SELECT platform, hour, avg_engagement_rate, post_count
      FROM ranked
      WHERE rn = 1
      ORDER BY platform ASC
    `,
    );

    return analyticsResponseProjection.buildBestPostingTimes(results);
  }

  /**
   * Get top performing content
   */
  @LogMethod({ level: 'log', logEnd: true, logError: true, logStart: true })
  public async getTopContent(
    startDateStr?: string,
    endDateStr?: string,
    limit = 10,
    metric:
      | AnalyticsMetric.VIEWS
      | AnalyticsMetric.ENGAGEMENT
      | AnalyticsMetric.LIKES = AnalyticsMetric.VIEWS,
    brandId?: string,
    platform?: CredentialPlatform,
    organizationId?: string,
    source?: 'extension',
    selection: AnalyticsPeriodSelection & {
      page?: number;
      search?: string;
    } = {},
  ): Promise<unknown[]> {
    // Enforce maximum limit to prevent excessive data fetching
    const safeLimit = Math.min(Math.max(1, limit), 100);
    const { startDate, endDate } = DateRangeUtil.parseDateRange(
      startDateStr,
      endDateStr,
    );

    const results = await this.fetchTopContent({
      startDate,
      endDate,
      safeLimit,
      metric,
      brandId,
      platform,
      organizationId,
      source,
      selection,
    });

    return analyticsResponseProjection.buildTopContent(
      results,
      this.baseConfigService?.ingredientsEndpoint,
    );
  }

  /** Read measured gains for the destinations already selected by the export. */
  public async getPostPeriodGains(
    scope: PostPeriodScope & {
      organizationId: string;
      destinations: ReadonlyMap<string, string>;
    },
  ): Promise<Map<string, PostGains>> {
    const gains = new Map<string, PostGains>();
    if (!scope.destinations.size) return gains;

    const rows = await this.fetchTopContent({
      ...scope,
      safeLimit: scope.destinations.size,
      metric: AnalyticsMetric.VIEWS,
    });
    for (const row of rows) {
      const id = String(row.post_id);
      if (scope.destinations.get(id) !== row.platform) continue;
      gains.set(id, {
        comments:
          row.total_comments == null ? undefined : Number(row.total_comments),
        likes: row.total_likes == null ? undefined : Number(row.total_likes),
        views: row.total_views == null ? undefined : Number(row.total_views),
      });
    }
    return gains;
  }

  private async fetchTopContent({
    startDate,
    endDate,
    safeLimit,
    metric,
    brandId,
    platform,
    organizationId,
    source,
    selection = {},
    destinations,
  }: PostPeriodScope & {
    safeLimit: number;
    metric:
      | AnalyticsMetric.VIEWS
      | AnalyticsMetric.ENGAGEMENT
      | AnalyticsMetric.LIKES;
    source?: 'extension';
    selection?: AnalyticsPeriodSelection & { page?: number; search?: string };
    destinations?: ReadonlyMap<string, string>;
  }): Promise<RawAnalyticsRow[]> {
    const search = selection.search?.trim().toLowerCase();
    const paged = selection.page !== undefined || !!search;
    const offset = ((selection.page ?? 1) - 1) * safeLimit;
    // Keep the small top-N preview and export plans. A searched page needs
    // both branches in full to rank before filtering and count before paging.
    const previewLimit = paged
      ? Prisma.empty
      : Prisma.sql`ORDER BY ${this.postAnalyticsTopContentSortExpression(metric)}, post_id LIMIT ${safeLimit}`;
    const order = Prisma.sql`${metric === AnalyticsMetric.ENGAGEMENT ? Prisma.sql`total_engagement` : metric === AnalyticsMetric.LIKES ? Prisma.sql`total_likes` : Prisma.sql`total_views`} DESC NULLS LAST, post_id, platform`;
    const matches = search
      ? Prisma.sql`WHERE LOWER(post_id::text) = ${search}
      OR LOWER(content_post_id::text) = ${search}
      OR STRPOS(LOWER(REGEXP_REPLACE(label, '<[^>]*>', '', 'g')), ${search}) > 0
      OR STRPOS(LOWER(REGEXP_REPLACE(description, '<[^>]*>', '', 'g')), ${search}) > 0
      OR STRPOS(LOWER(brand_name), ${search}) > 0
      OR STRPOS(LOWER(platform), ${search}) > 0`
      : Prisma.empty;
    const brandFilter = this.postAnalyticsOptionalTextFilter(
      'brandId',
      brandId,
    );
    const platformFilter = this.postAnalyticsOptionalPlatformFilter(platform);
    const orgFilter = Prisma.sql`${this.postAnalyticsOptionalTextFilter('organizationId', organizationId)} ${this.selectionFilter(selection)}`;
    // Apply the export's pairs after resolving duplicate baselines, before ranking.
    // The shared period query enforces assigned brands even without a named brand.
    const destinationFilter = destinations
      ? Prisma.sql`WHERE (g."postId", g.platform::text) IN (
          SELECT * FROM unnest(${[...destinations.keys()]}::text[], ${[...destinations.values()]}::text[])
        )`
      : Prisma.empty;
    // The export already has every post. Only the page needs placeholder rows.
    const uncollectedScope =
      organizationId && !destinations
        ? Prisma.sql`AND p."organizationId" = ${organizationId}
        ${analyticsSelectionSql(selection)}
        ${brandId ? Prisma.sql`AND p."brandId" = ${brandId}` : Prisma.empty}
        ${platform ? Prisma.sql`AND p.platform = ${platform}` : Prisma.empty}`
        : Prisma.sql`AND false`;
    const includeHistoricalUncollected = Boolean(selection.postId);
    const postJoin = source
      ? Prisma.sql`INNER JOIN "posts" p ON p.id = pa."postId" AND ${sameTenant('p', 'pa')} AND p."isDeleted" = false`
      : Prisma.sql`LEFT JOIN "posts" p ON p.id = pa."postId" AND ${sameTenant('p', 'pa')} AND p."isDeleted" = false`;
    const brandJoin = source
      ? Prisma.sql`INNER JOIN "brands" b ON b.id = pa."brandId" AND b."organizationId" = pa."organizationId" AND b."isDeleted" = false`
      : Prisma.sql`LEFT JOIN "brands" b ON b.id = pa."brandId" AND b."organizationId" = pa."organizationId" AND b."isDeleted" = false`;
    const results = await runHandledRawSql(
      'brand-filtered',
      () => this.prisma.$queryRaw<RawAnalyticsRow[]>`
      ${analyticsPostPeriodSql({ startDate, endDate, brandFilter, orgFilter, platformFilter })},
      latest_snapshots AS (
        SELECT g.*, g."postId" AS id, g."totalViews" AS effective_views,
          p."organizationId", p."brandId"
        FROM post_gains g INNER JOIN posts p ON p.id = g."postId" AND p."isDeleted" = false
        ${destinationFilter}
      ),
      collected AS (SELECT
        pa.id,
        pa."postId" AS post_id,
        pa."platform"::text AS platform,
        pa."date",
        pa.effective_views AS total_views,
        pa.impressions AS total_impressions,
        pa."totalLikes" AS total_likes,
        pa."totalComments" AS total_comments,
        pa."totalSaves" AS total_saves,
        pa."totalShares" AS total_shares,
        CASE
          WHEN pa."rateExposures" > 0
            THEN ((pa."totalLikes" + pa."totalComments" + pa."totalShares")::float / pa."rateExposures") * 100
          ELSE 0
        END AS engagement_rate,
        (pa."totalLikes" + pa."totalComments" + pa."totalShares" + pa."totalSaves") AS total_engagement,
        p.label AS label,
        p.description AS description,
        p.visibility AS visibility,
        p.source AS source,
        pa."date" AS observed_at,
        p."credentialId" AS credential_id,
        COALESCE(p."originalPostId", p.id) AS content_post_id,
        CASE WHEN pa.effective_views IS NULL THEN 'unavailable' ELSE 'collected' END AS metrics_status,
        b.label AS brand_name,
        NULL AS brand_logo,
        i.id AS ingredient_id,
        i.category::text AS ingredient_category
      FROM latest_snapshots pa
      ${postJoin}
      ${brandJoin}
      LEFT JOIN "ingredients" i ON i.id = p."entityIngredientId"
        AND i."organizationId" = pa."organizationId"
        AND i."isDeleted" = false
      WHERE true
        ${source ? Prisma.sql`AND p.source = ${source}` : Prisma.empty}
      ${previewLimit}),
      combined AS (SELECT * FROM collected
      UNION ALL
      SELECT p.id, p.id AS post_id, p.platform::text, p."publishedAt" AS date,
        NULL AS total_views, NULL AS total_impressions, 0 AS total_likes, 0 AS total_comments, 0 AS total_saves,
        0 AS total_shares, 0 AS engagement_rate, 0 AS total_engagement,
        p.label, p.description, p.visibility, p.source,
        NULL AS observed_at,
        p."credentialId" AS credential_id, COALESCE(p."originalPostId", p.id) AS content_post_id,
        CASE WHEN p."isAnalyticsEnabled" THEN 'pending' ELSE 'unavailable' END AS metrics_status,
        b.label AS brand_name, NULL AS brand_logo, NULL AS ingredient_id, NULL AS ingredient_category
      FROM posts p
      INNER JOIN brands b ON b.id = p."brandId" AND b."organizationId" = p."organizationId" AND b."isDeleted" = false
      WHERE p."isDeleted" = false
        ${source ? Prisma.sql`AND p.source = ${source}` : Prisma.empty}
        AND p."targetExecutionState" = ${TargetExecutionState.PUBLISHED}
        AND p."publishedAt" <= ${endDate}
        AND (p."publishedAt" >= ${startDate} OR ${includeHistoricalUncollected})
        ${uncollectedScope}
        ${brandLimitSql('p."brandId"')}
        ${hiddenYoutubePostRowSql('p')}
        AND NOT EXISTS (
          SELECT 1 FROM post_analytics uncollected
          WHERE uncollected."postId" = p.id AND uncollected."organizationId" = p."organizationId"
            AND uncollected."brandId" = p."brandId" AND uncollected."isDeleted" = false
            AND uncollected."date" >= ${startDate} AND uncollected."date" <= ${endDate}
        )
      )
      ${
        paged
          ? Prisma.sql`, ranked AS (
        SELECT combined.*, ROW_NUMBER() OVER (ORDER BY ${order}) AS global_rank FROM combined
      )
      SELECT ranked.*, COUNT(*) OVER () AS match_count FROM ranked
      ${matches}
      ORDER BY global_rank LIMIT ${safeLimit} OFFSET ${offset}`
          : Prisma.sql`SELECT * FROM combined ORDER BY ${order} LIMIT ${safeLimit}`
      }
    `,
    );

    return results;
  }

  /**
   * Get platform comparison data
   */
  @LogMethod({ level: 'log', logEnd: true, logError: true, logStart: true })
  public async getPlatformComparison(
    startDateStr?: string,
    endDateStr?: string,
    brandId?: string,
    organizationId?: string,
  ): Promise<IPlatformComparison[]> {
    const { startDate, endDate } = DateRangeUtil.parseDateRange(
      startDateStr,
      endDateStr,
    );

    const brandFilter = this.postAnalyticsOptionalTextFilter(
      'brandId',
      brandId,
    );
    const orgFilter = this.postAnalyticsOptionalTextFilter(
      'organizationId',
      organizationId,
    );

    // One cumulative snapshot per post per day: compute period gains, not raw snapshot sums.
    const results = await runHandledRawSql('brand-filtered', () =>
      this.prisma.$queryRaw<RawAnalyticsRow[]>(
        analyticsPeriodPlatformComparisonSql({
          brandFilter,
          endDate,
          orgFilter,
          startDate,
        }),
      ),
    );

    return analyticsResponseProjection.buildPlatformComparison(results);
  }

  /**
   * Get growth trends over time
   */
  @LogMethod({ level: 'log', logEnd: true, logError: true, logStart: true })
  public async getGrowthTrends(
    startDateStr?: string,
    endDateStr?: string,
    metric:
      | AnalyticsMetric.VIEWS
      | AnalyticsMetric.ENGAGEMENT
      | AnalyticsMetric.POSTS = AnalyticsMetric.VIEWS,
    brandId?: string,
    organizationId?: string,
  ): Promise<unknown> {
    const { startDate, endDate, previousStartDate, previousEndDate } =
      DateRangeUtil.parseDateRange(startDateStr, endDateStr);

    const brandFilter = this.postAnalyticsOptionalTextFilter(
      'brandId',
      brandId,
    );
    const orgFilter = this.postAnalyticsOptionalTextFilter(
      'organizationId',
      organizationId,
    );

    const [currentResults, previous] = await Promise.all([
      this.fetchGrowthCurrent(startDate, endDate, brandFilter, orgFilter),
      this.fetchGrowthPrevious(
        previousStartDate,
        previousEndDate,
        brandFilter,
        orgFilter,
      ),
    ]);

    return {
      data: analyticsResponseProjection.buildGrowthTrends(
        currentResults,
        previous,
        metric,
      ),
      endDate: endDate.toISOString().split('T')[0],
      metric,
      startDate: startDate.toISOString().split('T')[0],
    };
  }

  private async fetchGrowthCurrent(
    startDate: Date,
    endDate: Date,
    brandFilter: PrismaSql,
    orgFilter: PrismaSql,
  ): Promise<RawAnalyticsRow[]> {
    return runHandledRawSql('brand-filtered', () =>
      this.prisma.$queryRaw<RawAnalyticsRow[]>(
        analyticsPeriodGrowthSeriesSql({
          brandFilter,
          endDate,
          orgFilter,
          startDate,
        }),
      ),
    );
  }

  private async fetchGrowthPrevious(
    previousStartDate: Date,
    previousEndDate: Date,
    brandFilter: PrismaSql,
    orgFilter: PrismaSql,
  ): Promise<RawAnalyticsRow> {
    const previousResults = await runHandledRawSql('brand-filtered', () =>
      this.prisma.$queryRaw<RawAnalyticsRow[]>(
        analyticsPeriodTotalsSql({
          brandFilter,
          endDate: previousEndDate,
          orgFilter,
          startDate: previousStartDate,
        }),
      ),
    );

    return (
      previousResults[0] || {
        total_comments: 0,
        total_likes: 0,
        total_posts: 0,
        total_saves: 0,
        total_shares: 0,
        total_views: 0,
      }
    );
  }

  /**
   * Get engagement breakdown by type
   */
  @LogMethod({ level: 'log', logEnd: true, logError: true, logStart: true })
  public async getEngagementBreakdown(
    startDateStr?: string,
    endDateStr?: string,
    brandId?: string,
    platform?: CredentialPlatform,
    organizationId?: string,
  ): Promise<unknown> {
    const { startDate, endDate } = DateRangeUtil.parseDateRange(
      startDateStr,
      endDateStr,
    );

    const brandFilter = this.postAnalyticsOptionalTextFilter(
      'brandId',
      brandId,
    );
    const platformFilter = this.postAnalyticsOptionalPlatformFilter(platform);
    const orgFilter = this.postAnalyticsOptionalTextFilter(
      'organizationId',
      organizationId,
    );

    const results = await runHandledRawSql('brand-filtered', () =>
      this.prisma.$queryRaw<RawAnalyticsRow[]>(
        analyticsPeriodEngagementSql({
          brandFilter,
          endDate,
          orgFilter,
          platformFilter,
          startDate,
        }),
      ),
    );

    return analyticsResponseProjection.buildEngagementBreakdown(results[0]);
  }

  /**
   * Get viral hooks analysis.
   * Extracts hook text (first sentence of description) from top-performing posts,
   * groups by hook pattern, and ranks by average engagement.
   */
  @LogMethod({ level: 'log', logEnd: true, logError: true, logStart: true })
  public async getViralHooks(
    startDateStr?: string,
    endDateStr?: string,
    brandId?: string,
    organizationId?: string,
    minOutlierTier?: 'outlier' | 'breakout',
    postId?: string,
  ): Promise<IViralHooksResult> {
    const { startDate, endDate } = DateRangeUtil.parseDateRange(
      startDateStr,
      endDateStr,
    );

    const brandFilter = this.postAnalyticsOptionalTextFilter(
      'brandId',
      brandId,
      'pa',
    );
    const orgFilter = this.postAnalyticsOptionalTextFilter(
      'organizationId',
      organizationId,
      'pa',
    );

    // Both queries describe the same post set: the outlier-tier and single-post
    // filters apply to the platform totals too.
    const postSetFilter = this.viralHookPostSetFilter(minOutlierTier, postId);

    // Get top performing posts with description data
    // Platform aggregation covers every platform with data for that post set
    const [videos, topPlatformsRaw] = await Promise.all([
      this.fetchViralHookVideos(
        startDate,
        endDate,
        brandFilter,
        orgFilter,
        postSetFilter,
      ),
      this.fetchViralHookPlatforms(
        startDate,
        endDate,
        brandFilter,
        orgFilter,
        postSetFilter,
      ),
    ]);

    return analyticsResponseProjection.buildViralHooks(videos, topPlatformsRaw);
  }

  private viralHookPostSetFilter(
    minOutlierTier?: 'outlier' | 'breakout',
    postId?: string,
  ): PrismaSql {
    const tiers =
      minOutlierTier === 'breakout'
        ? [Prisma.sql`'breakout'`]
        : minOutlierTier === 'outlier'
          ? [Prisma.sql`'outlier'`, Prisma.sql`'breakout'`]
          : [];
    const outlierFilter = minOutlierTier
      ? Prisma.sql`AND EXISTS (
          SELECT 1
          FROM "outlier_post_performances" opp
          INNER JOIN "outlier_baseline_snapshots" obs
            ON obs.id = opp."baselineSnapshotId"
           AND obs."organizationId" = opp."organizationId"
          WHERE opp."postId" = pa."postId"
            AND opp."organizationId" = pa."organizationId"
            AND opp."isDeleted" = false
            AND obs."isDeleted" = false
            AND obs.status = 'ready'
            AND opp."outlierTier" IN (${Prisma.join(tiers)})
        )`
      : Prisma.empty;
    const postFilter = postId
      ? Prisma.sql`AND pa."postId" = ${postId}`
      : Prisma.empty;

    return Prisma.sql`${outlierFilter} ${postFilter} ${hiddenYoutubeSql('pa."platform"')}`;
  }

  private async fetchViralHookVideos(
    startDate: Date,
    endDate: Date,
    brandFilter: PrismaSql,
    orgFilter: PrismaSql,
    postSetFilter: PrismaSql,
  ): Promise<RawAnalyticsRow[]> {
    // Deduplicate to each post and platform's latest snapshot in the window so
    // daily cumulative rows are never summed across days.
    const videos = await runHandledRawSql(
      'brand-filtered',
      () => this.prisma.$queryRaw<RawAnalyticsRow[]>`
      WITH latest_per_post AS (
        SELECT DISTINCT ON (pa."postId", pa."platform")
          pa."postId",
          pa."platform",
          p.description,
          p.label,
          CASE WHEN pa."totalViews" > 0 THEN pa."totalViews" ELSE COALESCE(pa."impressions", 0) END AS effective_views,
          (pa."totalLikes" + pa."totalComments" + pa."totalShares" + pa."totalSaves") AS engagement
        FROM "post_analytics" pa
        INNER JOIN "posts" p ON p.id = pa."postId"
          AND ${sameTenant('p', 'pa')}
          AND p."isDeleted" = false
        WHERE pa."isDeleted" = false
          AND pa."date" >= ${startDate} AND pa."date" <= ${endDate}
          ${brandFilter}
          ${orgFilter}
          ${postSetFilter}
        ORDER BY pa."postId", pa."platform", pa."date" DESC
      )
      SELECT
        lp."postId" AS id,
        ARRAY_AGG(DISTINCT lp."platform"::text) AS platforms,
        SUM(lp.engagement) AS total_engagement,
        SUM(lp.effective_views) AS total_views,
        lp.description AS description,
        lp.label AS title
      FROM latest_per_post lp
      GROUP BY lp."postId", lp.description, lp.label
      ORDER BY total_engagement DESC
      LIMIT 50
    `,
    );

    return videos;
  }

  private async fetchViralHookPlatforms(
    startDate: Date,
    endDate: Date,
    brandFilter: PrismaSql,
    orgFilter: PrismaSql,
    postSetFilter: PrismaSql,
  ): Promise<RawAnalyticsRow[]> {
    // One row per platform (no LIMIT: the hooks page shows every platform).
    // Deduplicate to each post's latest in-window snapshot before summing.
    const topPlatformsRaw = await runHandledRawSql(
      'brand-filtered',
      () => this.prisma.$queryRaw<RawAnalyticsRow[]>`
      WITH latest_per_post AS (
        SELECT DISTINCT ON (pa."postId", pa."platform")
          pa."postId",
          pa."platform",
          CASE WHEN pa."totalViews" > 0 THEN pa."totalViews" ELSE COALESCE(pa."impressions", 0) END AS effective_views,
          (pa."totalLikes" + pa."totalComments" + pa."totalShares" + pa."totalSaves") AS engagement
        FROM "post_analytics" pa
        INNER JOIN "posts" p ON p.id = pa."postId"
          AND ${sameTenant('p', 'pa')}
          AND p."isDeleted" = false
        WHERE pa."isDeleted" = false
          AND pa."date" >= ${startDate} AND pa."date" <= ${endDate}
          ${brandFilter}
          ${orgFilter}
          ${postSetFilter}
        ORDER BY pa."postId", pa."platform", pa."date" DESC
      )
      SELECT
        pa."platform"::text AS platform,
        COUNT(DISTINCT pa."postId") AS post_count,
        SUM(pa.engagement) AS total_engagement,
        SUM(pa.effective_views) AS total_views
      FROM latest_per_post pa
      GROUP BY pa."platform"
      ORDER BY total_engagement DESC
    `,
    );

    return topPlatformsRaw;
  }
}
