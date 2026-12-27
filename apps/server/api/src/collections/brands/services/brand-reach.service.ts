import { hiddenYoutubeSql } from '@api/action-origin/youtube-app-only.policy';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import type {
  IPublicBrandAnalytics,
  IPublicBrandReach,
} from '@genfeedai/contracts/interfaces';
import { Prisma } from '@genfeedai/prisma';
import { runHandledRawSql } from '@libs/prisma/brand-limit.context';
import { Traced } from '@libs/tracing/traced';
import { Injectable } from '@nestjs/common';

interface PublicBrandReachRow {
  engagements: bigint | number | null;
  views: bigint | number | null;
}

interface PublicBrandFollowersRow {
  followers: bigint | number | null;
}

interface PublicBrandPlatformRow {
  engagements: bigint | number | null;
  platform: string;
  posts: bigint | number | null;
  views: bigint | number | null;
}

interface PublicBrandPlatformFollowersRow {
  followers: bigint | number | null;
  platform: string;
}

/**
 * A post removed from its network leaves the public totals. The owner's totals
 * keep it: those views happened.
 */
const STILL_ON_PLATFORM_SQL = Prisma.sql`AND p."removedFromPlatformAt" IS NULL`;

/**
 * Each post and platform keeps one cumulative snapshot per day, so the
 * lifetime total is the latest snapshot of every post and platform, summed.
 * Summing every row would count a post once per day. Soft-deleted posts and
 * snapshots are left out. A network reports views, impressions or both for a
 * post, and the two are the same reach counted differently, so a post's views
 * are the larger of the two: none is left out and none is counted twice.
 */
function brandReachSql(options: {
  brandId: string;
  isPublic: boolean;
  organizationId: string;
}): Prisma.Sql {
  return Prisma.sql`
    SELECT
      COALESCE(SUM(GREATEST(latest."totalViews", COALESCE(latest."impressions", 0))), 0) AS views,
      COALESCE(SUM(
        latest."totalLikes" + latest."totalComments"
          + latest."totalShares" + latest."totalSaves"
      ), 0) AS engagements
    FROM (
      SELECT DISTINCT ON (pa."postId", pa."platform")
        pa."totalViews", pa."totalLikes", pa."totalComments",
        pa."totalShares", pa."totalSaves", pa."impressions"
      FROM "post_analytics" pa
      JOIN "posts" p ON p."id" = pa."postId" AND p."isDeleted" = false
        ${options.isPublic ? STILL_ON_PLATFORM_SQL : Prisma.empty}
      WHERE pa."brandId" = ${options.brandId}
        AND pa."organizationId" = ${options.organizationId}
        AND pa."isDeleted" = false
        ${hiddenYoutubeSql('pa."platform"')}
      ORDER BY pa."postId", pa."platform", pa."date" DESC
    ) latest
  `;
}

/**
 * Each connected account keeps one audience snapshot per day, so the audience
 * is the latest snapshot of every account that still has a count, summed. YouTube
 * reports subscribers where the other networks report followers. An account that
 * was disconnected, deleted or moved to another brand, or a snapshot that was deleted, is left out, and
 * a brand with no count at all answers NULL, never 0.
 */
function publicBrandFollowersSql(options: {
  brandId: string;
  organizationId: string;
}): Prisma.Sql {
  return Prisma.sql`
    SELECT SUM(latest."audience") AS followers
    FROM (
      SELECT DISTINCT ON (s."credentialId")
        COALESCE(s."followers", s."subscribers") AS audience
      FROM "account_analytics_snapshots" s
      JOIN "credentials" c ON c."id" = s."credentialId"
        AND c."isDeleted" = false
        AND c."isConnected" = true
        AND c."brandId" = s."brandId"
      WHERE s."brandId" = ${options.brandId}
        AND s."organizationId" = ${options.organizationId}
        AND s."isDeleted" = false
        ${hiddenYoutubeSql('s."platform"')}
        AND COALESCE(s."followers", s."subscribers") IS NOT NULL
      ORDER BY s."credentialId", s."date" DESC
    ) latest
  `;
}

function toCount(value: bigint | number | null | undefined): number | null {
  return value === null || value === undefined ? null : Number(value);
}

/** The aggregate row as the public contract: plain numbers, null when absent. */
function toPublicBrandReach(
  row: PublicBrandReachRow | undefined,
  followersRow: PublicBrandFollowersRow | undefined,
): IPublicBrandReach {
  return {
    engagements: toCount(row?.engagements),
    followers: toCount(followersRow?.followers),
    views: toCount(row?.views),
  };
}

/**
 * The same totals per platform: each post's latest snapshot on a platform,
 * summed by platform, with the number of posts that reported on it.
 */
function publicBrandPlatformsSql(options: {
  brandId: string;
  organizationId: string;
}): Prisma.Sql {
  return Prisma.sql`
    SELECT
      latest."platform" AS platform,
      COALESCE(SUM(GREATEST(latest."totalViews", COALESCE(latest."impressions", 0))), 0) AS views,
      COALESCE(SUM(
        latest."totalLikes" + latest."totalComments"
          + latest."totalShares" + latest."totalSaves"
      ), 0) AS engagements,
      COUNT(*) AS posts
    FROM (
      SELECT DISTINCT ON (pa."postId", pa."platform")
        pa."platform"::text AS "platform",
        pa."totalViews", pa."totalLikes", pa."totalComments",
        pa."totalShares", pa."totalSaves", pa."impressions"
      FROM "post_analytics" pa
      JOIN "posts" p ON p."id" = pa."postId" AND p."isDeleted" = false
        ${STILL_ON_PLATFORM_SQL}
      WHERE pa."brandId" = ${options.brandId}
        AND pa."organizationId" = ${options.organizationId}
        AND pa."isDeleted" = false
        ${hiddenYoutubeSql('pa."platform"')}
      ORDER BY pa."postId", pa."platform", pa."date" DESC
    ) latest
    GROUP BY latest."platform"
    ORDER BY views DESC
  `;
}

/** The audience per platform, from the latest snapshot of each connected account. */
function publicBrandPlatformFollowersSql(options: {
  brandId: string;
  organizationId: string;
}): Prisma.Sql {
  return Prisma.sql`
    SELECT latest."platform" AS platform, SUM(latest."audience") AS followers
    FROM (
      SELECT DISTINCT ON (s."credentialId")
        s."platform"::text AS "platform",
        COALESCE(s."followers", s."subscribers") AS audience
      FROM "account_analytics_snapshots" s
      JOIN "credentials" c ON c."id" = s."credentialId"
        AND c."isDeleted" = false
        AND c."isConnected" = true
        AND c."brandId" = s."brandId"
      WHERE s."brandId" = ${options.brandId}
        AND s."organizationId" = ${options.organizationId}
        AND s."isDeleted" = false
        ${hiddenYoutubeSql('s."platform"')}
        AND COALESCE(s."followers", s."subscribers") IS NOT NULL
      ORDER BY s."credentialId", s."date" DESC
    ) latest
    GROUP BY latest."platform"
  `;
}

/**
 * The totals a profile shows, public or private. Only sums leave the analytics
 * rows: no post, platform or account is named. Whether a viewer may see them is
 * the caller's decision.
 */
@Traced()
@Injectable()
export class BrandReachService {
  constructor(private readonly prisma: PrismaService) {}

  /** The owner's totals, with the posts since removed from their network. */
  async findForBrand(
    brandId: string,
    organizationId: string,
  ): Promise<IPublicBrandReach> {
    return this.readTotals({ brandId, isPublic: false, organizationId });
  }

  /** The totals a visitor sees: only posts still on their network. */
  async findPublicForBrand(
    brandId: string,
    organizationId: string,
  ): Promise<IPublicBrandReach> {
    return this.readTotals({ brandId, isPublic: true, organizationId });
  }

  private async readTotals(options: {
    brandId: string;
    isPublic: boolean;
    organizationId: string;
  }): Promise<IPublicBrandReach> {
    const [rows, followersRows] = await runHandledRawSql(
      // Every caller passes a brand it checked, and the SQL reads only that one.
      'checked-records',
      () =>
        Promise.all([
          // sql-risk-audit: ignore raw-sql-review -- Filtered by brandId and organizationId on the (brandId, date) index; one brand's snapshots only, and the public route caches the answer for 30 minutes. Verified against PostgreSQL in public-brand-reach.postgres.spec.ts.
          this.prisma.$queryRaw<PublicBrandReachRow[]>(brandReachSql(options)),
          // sql-risk-audit: ignore raw-sql-review -- Same brandId and organizationId filter, on the (brandId, isDeleted, date) index of account_analytics_snapshots; one row per connected account.
          this.prisma.$queryRaw<PublicBrandFollowersRow[]>(
            publicBrandFollowersSql(options),
          ),
        ]),
    );
    return toPublicBrandReach(rows[0], followersRows[0]);
  }

  /**
   * The totals and the same numbers per platform, for the public analytics
   * page. A platform appears when it has posts that reported or an account
   * with an audience count.
   */
  async findAnalyticsForBrand(
    brandId: string,
    organizationId: string,
  ): Promise<IPublicBrandAnalytics> {
    // sql-risk-audit: ignore raw-sql-review -- Same brandId and organizationId filters as findForBrand, grouped by platform: at most one row per connected platform.
    const [totals, platformRows, followerRows] = await Promise.all([
      this.findPublicForBrand(brandId, organizationId),
      this.prisma.$queryRaw<PublicBrandPlatformRow[]>(
        publicBrandPlatformsSql({ brandId, organizationId }),
      ),
      // sql-risk-audit: ignore raw-sql-review -- Same filters on account_analytics_snapshots, grouped by platform.
      this.prisma.$queryRaw<PublicBrandPlatformFollowersRow[]>(
        publicBrandPlatformFollowersSql({ brandId, organizationId }),
      ),
    ]);
    const followersByPlatform = new Map(
      followerRows.map((row) => [row.platform, toCount(row.followers)]),
    );
    const platforms = platformRows.map((row) => ({
      engagements: toCount(row.engagements) ?? 0,
      followers: followersByPlatform.get(row.platform) ?? null,
      platform: row.platform.toLowerCase(),
      posts: toCount(row.posts) ?? 0,
      views: toCount(row.views) ?? 0,
    }));
    for (const [platform, followers] of followersByPlatform) {
      if (!platformRows.some((row) => row.platform === platform)) {
        platforms.push({
          engagements: 0,
          followers,
          platform: platform.toLowerCase(),
          posts: 0,
          views: 0,
        });
      }
    }
    platforms.sort(
      (left, right) =>
        right.views - left.views || left.platform.localeCompare(right.platform),
    );
    return { platforms, totals };
  }
}
