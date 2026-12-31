import type { Prisma, PrismaClient } from '@genfeedai/prisma';
import { traced } from '@libs/tracing/traced';

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * YouTube allows 30 days for public data read without a member's login
 * (Developer Policies III.E.4.d). Two days are left to repair a failing sweep.
 */
const YOUTUBE_TREND_DATA_DAYS = 28;

const YOUTUBE = { equals: 'youtube', mode: 'insensitive' } as const;

/**
 * Deletes trends, trending videos and source references last read from YouTube
 * 28 days ago, whether or not they are hidden or historical. A video still
 * trending is read again, which renews its date, so it stays. Posts made from a
 * trend stay and lose only the link to it.
 */
export const deleteOldYoutubeTrendData = traced(
  'deleteOldYoutubeTrendData',
  async (prisma: PrismaClient, now: Date): Promise<number> => {
    const readBefore = new Date(
      now.getTime() - YOUTUBE_TREND_DATA_DAYS * DAY_MS,
    );
    // A trend row is written once; a new read makes a new row.
    const trend = {
      createdAt: { lt: readBefore },
      platform: YOUTUBE,
    } satisfies Prisma.TrendWhereInput;
    const sourceReference = {
      OR: [
        { lastSeenAt: { lt: readBefore } },
        { createdAt: { lt: readBefore }, lastSeenAt: null },
      ],
      platform: YOUTUBE,
    } satisfies Prisma.TrendSourceReferenceWhereInput;

    return await prisma.$transaction(async (tx) => {
      // sql-risk-audit: ignore bulk-write-tenant-review -- YouTube's limit holds for every tenant; bound to YouTube rows past it, hidden ones included.
      await tx.trendSourceReferenceLink.deleteMany({
        where: { OR: [{ trend }, { sourceReference }] },
      });
      // sql-risk-audit: ignore bulk-write-tenant-review -- YouTube's limit holds for every tenant; bound to YouTube rows past it, hidden ones included.
      await tx.trendSourceReferenceSnapshot.deleteMany({
        where: {
          OR: [
            { sourceReference },
            {
              createdAt: { lt: readBefore },
              sourceReference: { platform: YOUTUBE },
            },
          ],
        },
      });
      // sql-risk-audit: ignore bulk-write-tenant-review -- YouTube's limit holds for every tenant; bound to YouTube rows past it, hidden ones included.
      const references = await tx.trendSourceReference.deleteMany({
        where: sourceReference,
      });
      // sql-risk-audit: ignore bulk-write-tenant-review -- YouTube's limit holds for every tenant; bound to YouTube rows past it, hidden ones included.
      // tenant-scope-ignore: YouTube's limit holds for every tenant's trends
      const trends = await tx.trend.deleteMany({ where: trend });
      // The last read is kept in `data` only, as an ISO date, which sorts as text.
      // sql-risk-audit: ignore raw-sql-review -- Global table without tenants; one pass over the refreshed trending catalog, bound to old YouTube rows.
      const videos = await tx.$executeRaw`
        DELETE FROM "trending_videos"
        WHERE lower(COALESCE("platform", "data"->>'platform')) = 'youtube'
          AND "createdAt" < ${readBefore}
          AND COALESCE("data"->>'lastSeenAt', '') < ${readBefore.toISOString()}`;
      return references.count + trends.count + videos;
    });
  },
);
