import {
  assertPlatformAvailable,
  hiddenYoutubePostSql,
  hiddenYoutubeSql,
} from '@api/action-origin/youtube-app-only.policy';
import type { LinkResultsQueryDto } from '@api/collections/tracked-links/dto/link-results-query.dto';
import { scopedWhere } from '@api/index';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import type {
  LinkClickBucket,
  LinkClickTotals,
  LinkPostClicks,
  LinkResults,
} from '@genfeedai/contracts/interfaces';
import { Prisma } from '@genfeedai/prisma';
import { runHandledRawSql } from '@libs/prisma/brand-limit.context';
import { brandLimitSql } from '@libs/prisma/brand-limit.sql';
import { Traced } from '@libs/tracing/traced';
import { Injectable } from '@nestjs/common';

/** Each ranking (referrers, platforms, posts, campaigns) keeps its top rows. */
const RANKING_LIMIT = 10;
const POST_LABEL_MAX_LENGTH = 80;

type LinkResultsDimension =
  | 'campaign'
  | 'date'
  | 'platform'
  | 'post'
  | 'referrer'
  | 'total';

type LinkResultsRow = {
  bucket: string;
  clicks: bigint;
  dimension: LinkResultsDimension;
  uniqueClicks: bigint;
};

/** Reports the clicks on an organization's short links. */
@Traced()
@Injectable()
export class LinkResultsService {
  constructor(private readonly prisma: PrismaService) {}

  async getResults(
    organizationId: string,
    query: LinkResultsQueryDto,
  ): Promise<LinkResults> {
    const rows = await this.countClicks(organizationId, query);
    const bucketsOf = (dimension: LinkResultsDimension): LinkClickBucket[] =>
      rows
        .filter((row) => row.dimension === dimension)
        .map((row) => ({
          clicks: Number(row.clicks),
          key: row.bucket,
          uniqueClicks: Number(row.uniqueClicks),
        }));
    const byClicks = (a: LinkClickTotals, b: LinkClickTotals) =>
      b.clicks - a.clicks;

    const [total] = bucketsOf('total');
    return {
      campaigns: bucketsOf('campaign').sort(byClicks),
      clicksByDate: bucketsOf('date')
        .map(({ clicks, key, uniqueClicks }) => ({
          clicks,
          date: key,
          uniqueClicks,
        }))
        .sort((a, b) => a.date.localeCompare(b.date)),
      platforms: bucketsOf('platform').sort(byClicks),
      posts: await this.describePosts(
        organizationId,
        bucketsOf('post').sort(byClicks),
      ),
      referrers: bucketsOf('referrer').sort(byClicks),
      totals: {
        clicks: total?.clicks ?? 0,
        uniqueClicks: total?.uniqueClicks ?? 0,
      },
    };
  }

  private countClicks(
    organizationId: string,
    query: LinkResultsQueryDto,
  ): Promise<LinkResultsRow[]> {
    const conditions = [
      Prisma.sql`link."organizationId" = ${organizationId}`,
      Prisma.sql`link."isDeleted" = false`,
    ];
    if (query.brandId) {
      conditions.push(Prisma.sql`link."brandId" = ${query.brandId}`);
    }
    if (query.postId) {
      conditions.push(Prisma.sql`link."postId" = ${query.postId}`);
    }
    if (query.platform) {
      assertPlatformAvailable(query.platform);
      conditions.push(Prisma.sql`link."platform" = ${query.platform}`);
    }
    if (query.campaignName) {
      conditions.push(Prisma.sql`link."campaignName" = ${query.campaignName}`);
    }
    if (query.startDate) {
      const start = new Date(query.startDate);
      start.setUTCHours(0, 0, 0, 0);
      conditions.push(Prisma.sql`click."timestamp" >= ${start}`);
    }
    if (query.endDate) {
      const end = new Date(query.endDate);
      end.setUTCHours(23, 59, 59, 999);
      conditions.push(Prisma.sql`click."timestamp" <= ${end}`);
    }

    // sql-risk-audit: ignore raw-sql-review -- organizationId and isDeleted are always in the WHERE clause, clicks join on the (linkId, timestamp) index, each ranking keeps its top rows and dates return one row per day. Prisma cannot group one read by several dimensions.
    return runHandledRawSql('brand-filtered', () =>
      this.prisma.$queryRaw<LinkResultsRow[]>(Prisma.sql`
      WITH scoped_clicks AS (
        SELECT
          click."timestamp",
          click."sessionId",
          click."referrer",
          link."platform",
          link."postId",
          link."campaignName"
        FROM "link_clicks" AS click
        INNER JOIN "tracked_links" AS link ON link."id" = click."linkId"
        WHERE ${Prisma.join(conditions, ' AND ')}
          ${brandLimitSql('link."brandId"')}
          ${hiddenYoutubeSql('link."platform"')}
          ${hiddenYoutubePostSql('link."postId"', organizationId)}
      ),
      counted AS (
        SELECT
          breakdown.dimension,
          breakdown.bucket,
          COUNT(*)::bigint AS "clicks",
          COUNT(DISTINCT scoped_clicks."sessionId") FILTER (
            WHERE scoped_clicks."sessionId" NOT LIKE 'anon:%'
          )::bigint AS "uniqueClicks"
        FROM scoped_clicks
        CROSS JOIN LATERAL (
          VALUES
            ('total', 'all'),
            ('date', TO_CHAR(scoped_clicks."timestamp", 'YYYY-MM-DD')),
            ('platform', scoped_clicks."platform"),
            ('post', scoped_clicks."postId"),
            ('campaign', scoped_clicks."campaignName"),
            (
              'referrer',
              COALESCE(
                LOWER(
                  SUBSTRING(
                    scoped_clicks."referrer"
                    FROM '^[[:alpha:]][[:alnum:]+.-]*://(?:[^@/]*@)?(\\[[^]]+\\]|[^:/?#]+)'
                  )
                ),
                'direct'
              )
            )
        ) AS breakdown(dimension, bucket)
        WHERE breakdown.bucket IS NOT NULL AND breakdown.bucket <> ''
        GROUP BY breakdown.dimension, breakdown.bucket
      ),
      ranked AS (
        SELECT
          counted.*,
          ROW_NUMBER() OVER (
            PARTITION BY counted.dimension
            ORDER BY counted."clicks" DESC, counted.bucket ASC
          ) AS position
        FROM counted
      )
      SELECT dimension, bucket, "clicks", "uniqueClicks"
      FROM ranked
      WHERE dimension = 'date' OR position <= ${RANKING_LIMIT}
    `),
    );
  }

  private async describePosts(
    organizationId: string,
    buckets: LinkClickBucket[],
  ): Promise<LinkPostClicks[]> {
    if (buckets.length === 0) return [];

    const posts = await this.prisma.post.findMany({
      select: {
        brandId: true,
        description: true,
        id: true,
        label: true,
        platform: true,
      },
      take: RANKING_LIMIT,
      where: scopedWhere(organizationId, {
        id: { in: buckets.map((bucket) => bucket.key) },
      }),
    });
    const postsById = new Map(posts.map((post) => [post.id, post]));

    // A deleted post has no page to open, so it leaves the ranking.
    return buckets.flatMap(({ clicks, key, uniqueClicks }) => {
      const post = postsById.get(key);
      return post
        ? [
            {
              brandId: post.brandId,
              clicks,
              label: (post.label || post.description).slice(
                0,
                POST_LABEL_MAX_LENGTH,
              ),
              platform: post.platform,
              postId: post.id,
              uniqueClicks,
            },
          ]
        : [];
    });
  }
}
