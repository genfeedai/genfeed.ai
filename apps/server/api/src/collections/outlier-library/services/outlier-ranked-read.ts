import { toOutlierVideoBreakdown } from '@api/collections/outlier-library/outlier-video-breakdown.util';
import {
  type NicheCandidate,
  rankNichePosts,
  summarizeCaptionOpenings,
} from '@api/collections/outlier-library/services/outlier-caption-openings';
import type { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import {
  OUTLIER_ACCOUNT_SIZE_RANGES,
  OUTLIER_LIBRARY_LISTED_PLATFORMS,
  type OutlierLibraryListQuery,
  type OutlierLibraryPlatform,
  type OutlierLibraryPostRecord,
  type OutlierLibraryTier,
  type OutlierPostedBy,
} from '@genfeedai/contracts/interfaces';
import type { Prisma } from '@genfeedai/prisma';
import { traced } from '@libs/tracing/traced';

const DEFAULT_LIST_LIMIT = 50;
const NICHE_READ_BATCH = 500;
const MAX_LIST_LIMIT = 100;

/** Above the 35 a week the listed window of 45 days can hold. */
export const OUTLIER_ANALYSES_LISTED_MAX = 500;

const DAY_MS = 24 * 60 * 60 * 1000;
/**
 * Counts of a creator who has not authorized Genfeed are refreshed or deleted
 * within 30 days (YouTube Developer Policies III.E.4); the weekly read
 * refreshes them, and this is the longest a count outlives its read.
 */
const OUTLIER_COUNTS_MAX_AGE_DAYS = 30;
const OUTLIER_FRESH_DAYS = 7;
/**
 * The list answers "what is working now" (#12355): only posts published within
 * this many days are listed. Older posts still count toward the creator's
 * typical post, and drop out of the list on their own as they age.
 */
const OUTLIER_LISTED_MAX_AGE_DAYS = 45;
/**
 * A creator whose typical post is under this many views is not listed: on such
 * an account one lucky post reads as thousands of times typical. Matches the
 * floor `isBoughtReach` already uses for a post's own reach.
 */
const OUTLIER_LISTED_MIN_MEDIAN_VIEWS = 1_000;

export function oldestAllowedRead(now: Date) {
  return new Date(now.getTime() - OUTLIER_COUNTS_MAX_AGE_DAYS * DAY_MS);
}

/** The oldest publish date a listed post may have. */
export function oldestListedPublish(now: Date) {
  return new Date(now.getTime() - OUTLIER_LISTED_MAX_AGE_DAYS * DAY_MS);
}

export function outlierListLimit(limit?: number): number {
  return Math.min(MAX_LIST_LIMIT, Math.max(1, limit ?? DEFAULT_LIST_LIMIT));
}

export function listedWhere(query: OutlierLibraryListQuery, now: Date) {
  const search = query.search?.trim();
  return {
    countsReadAt: {
      gte: oldestAllowedRead(now),
    },
    isDeleted: false,
    publishedAt: {
      gte: oldestListedPublish(now),
    },
    ...(search
      ? {
          OR: [
            {
              captionExcerpt: {
                contains: search,
                mode: 'insensitive' as const,
              },
            },
            {
              creator: {
                handle: { contains: search, mode: 'insensitive' as const },
              },
            },
          ],
        }
      : {}),
    platform: {
      in: OUTLIER_LIBRARY_LISTED_PLATFORMS.filter(
        (platform) => !query.platform || platform === query.platform,
      ),
    },
    ...(query.tier ? { outlierTier: query.tier } : {}),
    ...(query.type?.length ? { format: { in: [...query.type] } } : {}),
    ...creatorWhere(query),
  };
}

/**
 * What the listed creator must be: one with a real audience, judged by the
 * creator's current typical post, not the one stored on a post (a post kept
 * for one missed read still carries the median it was listed under), then the
 * niche, account size and kind of account a person asked for.
 */
function creatorWhere(query: OutlierLibraryListQuery) {
  const niches = query.niche?.length ? [...query.niche] : null;
  const sizes = query.accountSize?.length
    ? query.accountSize.map((size) => OUTLIER_ACCOUNT_SIZE_RANGES[size])
    : null;
  return {
    creator: {
      medianViews: { gte: OUTLIER_LISTED_MIN_MEDIAN_VIEWS },
      ...(niches ? { nicheTags: { hasSome: niches } } : {}),
      ...(query.postedBy ? { postedBy: query.postedBy } : {}),
      ...(sizes
        ? {
            OR: sizes.map(({ max, min }) => ({
              followersCount: {
                gte: min,
                ...(max === null ? {} : { lt: max }),
              },
            })),
          }
        : {}),
    },
  };
}

/**
 * `listedWhere` plus the video format, which lives with the analyses. There are
 * at most 35 of those a week, so the few in the listed window are named.
 */
export const listedQueryWhere = traced(
  'listedQueryWhere',
  async (prisma: PrismaService, query: OutlierLibraryListQuery, now: Date) => {
    const where = listedWhere(query, now);
    if (!query.videoFormat?.length) {
      return where;
    }
    const analyses = await prisma.outlierVideoAnalysis.findMany({
      select: { externalId: true, platform: true },
      take: OUTLIER_ANALYSES_LISTED_MAX,
      where: {
        analysedAt: { gte: oldestListedPublish(now) },
        status: 'analysed',
        videoFormat: { in: [...query.videoFormat] },
      },
    });
    // Prisma reads a nested empty OR as "everything", so none is said outright.
    return {
      ...where,
      AND: [analyses.length > 0 ? { OR: analyses } : { id: { in: [] } }],
    };
  },
);

export const readRankedOutliers = traced(
  'readRankedOutliers',
  async (prisma: PrismaService, query: OutlierLibraryListQuery, now: Date) => {
    const limit = outlierListLimit(query.limit);
    const offset = Math.max(0, query.offset ?? 0);
    const freshSince = new Date(now.getTime() - OUTLIER_FRESH_DAYS * DAY_MS);
    const where = await listedQueryWhere(prisma, query, now);
    const niches = query.niche ?? [];
    if (niches.length > 0) {
      // Rank the whole filtered niche, never just the requested page. Read in
      // batches and keep only the fields needed for ranking and examples.
      const candidates = await readNicheCandidates(prisma, where);
      const ranked = rankNichePosts(candidates, niches, freshSince);
      const selected = ranked.slice(offset, offset + limit);
      const ids = selected.map(({ row }) => row.id);
      const rows = ids.length
        ? await readPosts(prisma, { ...where, id: { in: ids } }, 0, ids.length)
        : [];
      const byId = new Map(rows.map((post) => [post.id, post]));
      return {
        captionOpenings:
          niches.length === 1
            ? { groups: summarizeCaptionOpenings(ranked), niche: niches[0] }
            : null,
        docs: selected.flatMap(({ row, matchedNiche, nicheMatch }) => {
          const post = byId.get(row.id);
          return post ? [{ ...post, matchedNiche, nicheMatch }] : [];
        }),
        totalDocs: ranked.length,
      };
    }

    // Without a niche, page the two time bands directly in the database.
    const fresh = { ...where, countsReadAt: { gte: freshSince } };
    const older = {
      ...where,
      countsReadAt: { ...where.countsReadAt, lt: freshSince },
    };
    const [freshCount, olderCount] = await Promise.all([
      prisma.outlierPost.count({ where: fresh }),
      prisma.outlierPost.count({ where: older }),
    ]);
    const takeFresh = Math.min(limit, Math.max(0, freshCount - offset));
    const [recent, previous] = await Promise.all([
      takeFresh ? readPosts(prisma, fresh, offset, takeFresh) : [],
      takeFresh < limit && olderCount > 0
        ? readPosts(
            prisma,
            older,
            Math.max(0, offset - freshCount),
            limit - takeFresh,
          )
        : [],
    ]);
    return {
      captionOpenings: null,
      docs: [...recent, ...previous],
      totalDocs: freshCount + olderCount,
    };
  },
);

async function readNicheCandidates(
  prisma: PrismaService,
  where: Prisma.OutlierPostWhereInput,
) {
  const select = {
    captionExcerpt: true,
    countsReadAt: true,
    creator: { select: { handle: true, id: true, nicheTags: true } },
    hashtags: true,
    id: true,
    outlierRatio: true,
    url: true,
  } as const;
  const rows: NicheCandidate[] = [];
  for (;;) {
    const cursor = rows.at(-1)?.id;
    const batch = await prisma.outlierPost.findMany({
      ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
      orderBy: [{ rankRatio: 'desc' }, { views: 'desc' }, { id: 'asc' }],
      select,
      take: NICHE_READ_BATCH,
      where,
    });
    rows.push(...batch);
    if (batch.length < NICHE_READ_BATCH) return rows;
  }
}

async function readPosts(
  prisma: PrismaService,
  where: Prisma.OutlierPostWhereInput,
  offset: number,
  limit: number,
): Promise<OutlierLibraryPostRecord[]> {
  const rows = await prisma.outlierPost.findMany({
    include: {
      creator: {
        select: {
          avatarUrl: true,
          displayName: true,
          followersCount: true,
          handle: true,
          id: true,
          nicheTags: true,
          postedBy: true,
        },
      },
    },
    orderBy: [{ rankRatio: 'desc' }, { views: 'desc' }, { id: 'asc' }],
    skip: offset,
    take: limit,
    where,
  });

  const analyses = rows.length
    ? await prisma.outlierVideoAnalysis.findMany({
        select: {
          analysedAt: true,
          externalId: true,
          guess: true,
          platform: true,
          seen: true,
          status: true,
          videoFormat: true,
        },
        take: rows.length,
        where: {
          OR: rows.map(({ externalId, platform }) => ({
            externalId,
            platform,
          })),
        },
      })
    : [];
  const breakdowns = new Map(
    analyses.map((analysis) => [
      `${analysis.platform}:${analysis.externalId}`,
      toOutlierVideoBreakdown(analysis),
    ]),
  );

  return rows.map((row) => ({
    breakdown: breakdowns.get(`${row.platform}:${row.externalId}`) ?? null,
    captionExcerpt: row.captionExcerpt,
    comments: row.comments,
    countsReadAt: row.countsReadAt,
    coverUrl: row.coverUrl,
    creator: {
      ...row.creator,
      postedBy: row.creator.postedBy as OutlierPostedBy | null,
    },
    externalId: row.externalId,
    format: row.format,
    hashtags: row.hashtags,
    id: row.id,
    likes: row.likes,
    matchedNiche: null,
    medianViews: row.medianViews,
    nicheMatch: null,
    outlierRatio: row.outlierRatio,
    outlierTier: row.outlierTier as OutlierLibraryTier,
    platform: row.platform as OutlierLibraryPlatform,
    publishedAt: row.publishedAt,
    sampleSize: row.sampleSize,
    saves: row.saves,
    shares: row.shares,
    soundId: row.soundId,
    url: row.url,
    views: row.views,
  }));
}
