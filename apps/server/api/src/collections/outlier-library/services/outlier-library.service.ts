import { outlierBlockKey } from '@api/collections/outlier-library/outlier-creator-block.util';
import {
  type NicheCandidate,
  rankNichePosts,
  summarizeCaptionOpenings,
} from '@api/collections/outlier-library/services/outlier-caption-openings';
import { equalsIgnoringCase } from '@api/helpers/utils/like-pattern/like-pattern.util';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { Platform } from '@genfeedai/contracts';
import {
  type NicheCaptionOpenings,
  OUTLIER_ACCOUNT_SIZE_RANGES,
  OUTLIER_BASELINE_LOOKUP_MAX_HANDLES,
  OUTLIER_LIBRARY_LISTED_PLATFORMS,
  OUTLIER_LIBRARY_PLATFORMS,
  type OutlierCreatorBaseline,
  type OutlierLibraryCreatorInput,
  type OutlierLibraryListedPlatform,
  type OutlierLibraryListQuery,
  type OutlierLibraryPlatform,
  type OutlierLibraryPostInput,
  type OutlierLibraryPostRecord,
  type OutlierLibraryReadResult,
  type OutlierLibraryTier,
  type OutlierPostedBy,
} from '@genfeedai/contracts/interfaces';
import { computeOutlierBaseline } from '@genfeedai/helpers';
import type { Prisma } from '@genfeedai/prisma';
import { extractHashtags } from '@genfeedai/utils/data/extract.util';
import { Traced } from '@libs/tracing/traced';
import { BadRequestException, Injectable } from '@nestjs/common';

/** The baseline helper wants a scope; library rows belong to the platform. */
const PLATFORM_SCOPE = 'platform';
const CONTENT_TYPE = 'video';

const MAX_CAPTION_EXCERPT = 140;
const MAX_HASHTAGS = 30;
const DEFAULT_LIST_LIMIT = 50;
const LEADING_AT = /^@/;
/** The last word of an excerpt that was cut, with its ellipsis. */
const CUT_WORD = /\S*…$/;
const NICHE_POSTS_PER_CREATOR = 20;

const DAY_MS = 24 * 60 * 60 * 1000;
/**
 * Counts of a creator who has not authorized Genfeed are refreshed or deleted
 * within 30 days (YouTube Developer Policies III.E.4); the weekly read
 * refreshes them, and this is the longest a count outlives its read.
 */
const OUTLIER_COUNTS_MAX_AGE_DAYS = 30;
const OUTLIER_FRESH_DAYS = 7;
/** A listed post that two reads in a row no longer return is gone. */
const OUTLIER_POST_MISSED_READS_LIMIT = 2;
/** Weekly reads in a row that returned nothing before a creator is hidden. */
const OUTLIER_CREATOR_MISSED_READS_LIMIT = 2;
/** A post dropped from the list is deleted for good after this long. */
const OUTLIER_DROPPED_POST_PURGE_DAYS = 7;
const DROP_BATCH = 1_000;
const NICHE_READ_BATCH = 500;
const MAX_LIST_LIMIT = 100;

/** `followersCount` is a 32 bit integer. */
const MAX_FOLLOWERS = 2_147_483_647;
/** Fewest matured posts a creator's typical post is trusted from. */
const OUTLIER_BASELINE_MIN_SAMPLE = 5;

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
/**
 * The default order ranks by the multiple only up to this cap, then by views,
 * so a post on a very small account never leads by its multiple alone. The
 * stored multiple, and the Multiple column, stay the real number.
 */
const OUTLIER_RANK_RATIO_CAP = 100;

function listLimit(limit?: number): number {
  return Math.min(MAX_LIST_LIMIT, Math.max(1, limit ?? DEFAULT_LIST_LIMIT));
}

function listedWhere(query: OutlierLibraryListQuery, now: Date) {
  const search = query.search?.trim();
  return {
    countsReadAt: {
      gte: new Date(now.getTime() - OUTLIER_COUNTS_MAX_AGE_DAYS * DAY_MS),
    },
    isDeleted: false,
    publishedAt: {
      gte: new Date(now.getTime() - OUTLIER_LISTED_MAX_AGE_DAYS * DAY_MS),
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
 * Likes under this share of views, from 1,000 views, look like bought reach. X
 * counts an impression whenever a post is on screen, not a started view, so an
 * honest like rate there is several times lower than on a video feed.
 */
const BOUGHT_REACH_MIN_VIEWS = 1_000;
const BOUGHT_REACH_MAX_LIKE_RATE = 0.005;
const BOUGHT_REACH_MAX_LIKE_RATE_X = 0.001;

function isBoughtReach(
  post: OutlierLibraryPostInput,
  platform: string,
): boolean {
  if (post.isPromoted === true) {
    return true;
  }
  return (
    post.views !== null &&
    post.views >= BOUGHT_REACH_MIN_VIEWS &&
    typeof post.likes === 'number' &&
    post.likes / post.views <
      (platform === Platform.TWITTER
        ? BOUGHT_REACH_MAX_LIKE_RATE_X
        : BOUGHT_REACH_MAX_LIKE_RATE)
  );
}

function toExcerpt(caption: string | null | undefined): string | null {
  // Keep the first line boundary for caption classification on future reads.
  const text = caption
    ?.trim()
    .replace(/[^\S\r\n]+/g, ' ')
    .replace(/[\r\n]+/g, '\n');
  if (!text) {
    return null;
  }
  return text.length > MAX_CAPTION_EXCERPT
    ? `${text.slice(0, MAX_CAPTION_EXCERPT - 1)}…`
    : text;
}

/** A stored link is opened by a person, so only http(s) is kept. */
function isHttpUrl(value: string): boolean {
  try {
    const { protocol } = new URL(value);
    return protocol === 'https:' || protocol === 'http:';
  } catch {
    return false;
  }
}

function isLibraryPlatform(value: string): value is OutlierLibraryPlatform {
  return (OUTLIER_LIBRARY_PLATFORMS as readonly string[]).includes(value);
}

/**
 * The shared store of other creators' outlier posts (#11641). Rows have no
 * tenant column: one creator followed by ten organizations is one row, read
 * once. Numbers, links and a short caption excerpt only; never a video file.
 */
@Traced()
@Injectable()
export class OutlierLibraryService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Registers a creator, or returns the one that already exists. Calling it
   * for the same creator from two organizations, or twice at once, leaves
   * one row. A creator who asked to be removed is never reactivated.
   */
  async trackCreator(input: OutlierLibraryCreatorInput): Promise<string> {
    if (!isLibraryPlatform(input.platform)) {
      throw new BadRequestException(
        `Outlier library does not track ${input.platform}`,
      );
    }
    const externalId = input.externalId.trim();
    const handle = input.handle.trim();
    if (!externalId || !handle) {
      throw new BadRequestException('A creator needs an id and a handle');
    }
    const nicheTags = [...new Set(input.nicheTags ?? [])];

    // A creator who asked to be removed stays out, whatever scrape finds them.
    const removed = await this.prisma.outlierCreator.findFirst({
      select: { id: true },
      where: {
        externalId: outlierBlockKey(input.platform, input.handle),
        platform: input.platform,
      },
    });
    if (removed) {
      return removed.id;
    }

    // ON CONFLICT DO NOTHING: two organizations asking at once leave one row.
    await this.prisma.outlierCreator.createMany({
      data: [
        {
          displayName: input.displayName ?? null,
          externalId,
          followersCount: input.followersCount ?? null,
          handle,
          nicheSource: nicheTags.length > 0 ? 'seed' : null,
          nicheTags,
          platform: input.platform,
          postedBy: input.postedBy ?? null,
        },
      ],
      skipDuplicates: true,
    });
    const creator = await this.prisma.outlierCreator.findUniqueOrThrow({
      select: { id: true, nicheSource: true, nicheTags: true, status: true },
      where: { platform_externalId: { externalId, platform: input.platform } },
    });
    if (creator.status === 'removed') {
      return creator.id;
    }

    const missingTags = nicheTags.filter(
      (tag) => !creator.nicheTags.includes(tag),
    );
    await this.prisma.outlierCreator.update({
      data: {
        displayName: input.displayName ?? undefined,
        followersCount: input.followersCount ?? undefined,
        handle,
        postedBy: input.postedBy,
        ...(missingTags.length > 0
          ? {
              // A hand-listed niche is the first word and is kept over any
              // niche the hashtags or the model gave.
              nicheSource: 'seed',
              nicheTags: [...missingTags, ...creator.nicheTags],
            }
          : {}),
      },
      where: { id: creator.id },
    });
    return creator.id;
  }

  /**
   * Honours a removal request (#11644): the creator's posts are deleted, the
   * creator's row is scrubbed down to a block entry that holds a hash of the
   * platform and handle and nothing else, and no seed or read brings the
   * creator back. Asking twice, or for a creator never tracked, is fine: the
   * block is recorded either way.
   */
  async removeCreator(input: {
    handle: string;
    platform: OutlierLibraryPlatform;
  }): Promise<void> {
    if (!isLibraryPlatform(input.platform)) {
      throw new BadRequestException(
        `Outlier library does not track ${input.platform}`,
      );
    }
    const handle = input.handle.trim().replace(LEADING_AT, '');
    if (!handle) {
      throw new BadRequestException('A handle is required');
    }
    const blockKey = outlierBlockKey(input.platform, handle);
    const [block, live] = await Promise.all([
      this.prisma.outlierCreator.findFirst({
        select: { id: true },
        where: { externalId: blockKey, platform: input.platform },
      }),
      this.prisma.outlierCreator.findMany({
        select: { id: true },
        take: DROP_BATCH,
        where: {
          OR: [
            { externalId: handle.toLowerCase() },
            { handle: equalsIgnoringCase(handle) },
          ],
          platform: input.platform,
        },
      }),
    ]);
    const keep = block?.id ?? live[0]?.id;
    const drop = live.filter((row) => row.id !== keep).map((row) => row.id);
    const everyId = [...new Set([...live.map((row) => row.id), keep ?? ''])];
    const blocked = {
      avatarUrl: null,
      displayName: null,
      externalId: blockKey,
      followersCount: null,
      handle: 'removed',
      isDeleted: true,
      lastReadAt: null,
      lastReadAttemptAt: null,
      medianViews: null,
      missedReads: 0,
      nicheCheckedAt: null,
      nicheSource: null,
      nicheTags: [],
      postedBy: null,
      readClaimId: null,
      readClaimedUntil: null,
      sampleSize: 0,
      status: 'removed',
    };

    // The row first: a read that holds the creator makes this wait for it, and
    // a read that starts after it finds the creator removed.
    await this.prisma.$transaction([
      keep
        ? // // sql-risk-audit: ignore bulk-write-tenant-review -- outlier_creators and outlier_posts are platform tables with no tenant column; the where names the creator being removed or hidden.
          this.prisma.outlierCreator.updateMany({
            data: blocked,
            where: { id: keep },
          })
        : this.prisma.outlierCreator.createMany({
            data: [{ ...blocked, platform: input.platform }],
            skipDuplicates: true,
          }),
      // // sql-risk-audit: ignore bulk-write-tenant-review -- outlier_creators and outlier_posts are platform tables with no tenant column; the where names the creator being removed or hidden.
      this.prisma.outlierPost.deleteMany({
        where: { creatorId: { in: everyId } },
      }),
      // // sql-risk-audit: ignore bulk-write-tenant-review -- outlier_creators and outlier_posts are platform tables with no tenant column; the where names the creator being removed or hidden.
      this.prisma.outlierCreator.deleteMany({ where: { id: { in: drop } } }),
    ]);
  }

  /**
   * The retention sweep (#11644), run by the daily read job:
   * - a count not refreshed within 30 days is dropped from the list;
   * - a creator whose last weekly reads in a row returned nothing is hidden;
   * - a post dropped from the list is deleted for good once its counts are a
   *   week old.
   */
  async enforceRetention(now: Date = new Date()): Promise<{
    deletedPosts: number;
    hiddenCreators: number;
    staleCounts: number;
  }> {
    const staleCutoff = new Date(
      now.getTime() - OUTLIER_COUNTS_MAX_AGE_DAYS * DAY_MS,
    );
    const purgeCutoff = new Date(
      now.getTime() - OUTLIER_DROPPED_POST_PURGE_DAYS * DAY_MS,
    );

    const stale = await this.prisma.outlierPost.updateMany({
      data: { isDeleted: true },
      where: { countsReadAt: { lt: staleCutoff }, isDeleted: false },
    });

    const unreadable = await this.prisma.outlierCreator.findMany({
      select: { id: true },
      take: DROP_BATCH,
      where: {
        isDeleted: false,
        missedReads: { gte: OUTLIER_CREATOR_MISSED_READS_LIMIT },
        status: 'active',
      },
    });
    const unreadableIds = unreadable.map((row) => row.id);
    if (unreadableIds.length > 0) {
      await this.prisma.$transaction([
        // // sql-risk-audit: ignore bulk-write-tenant-review -- outlier_creators and outlier_posts are platform tables with no tenant column; the where names the creator being removed or hidden.
        this.prisma.outlierCreator.updateMany({
          data: { status: 'unreadable' },
          where: { id: { in: unreadableIds }, status: 'active' },
        }),
        this.prisma.outlierPost.updateMany({
          data: { isDeleted: true },
          where: { creatorId: { in: unreadableIds }, isDeleted: false },
        }),
      ]);
    }

    const purged = await this.prisma.outlierPost.deleteMany({
      where: { countsReadAt: { lt: purgeCutoff }, isDeleted: true },
    });

    return {
      deletedPosts: purged.count,
      hiddenCreators: unreadableIds.length,
      staleCounts: stale.count,
    };
  }

  /**
   * Stores one read of a creator: computes the creator's typical post with the
   * same baseline Analytics > Outliers uses, lists every post at the outlier
   * threshold or more, and drops from the list a post that fell below it.
   * A read with too few settled posts to know a typical post changes nothing
   * beyond when it was read, so an empty or thin read never wipes good numbers.
   */
  async recordRead(
    creatorId: string,
    posts: readonly OutlierLibraryPostInput[],
    now: Date = new Date(),
    claimId?: string,
  ): Promise<OutlierLibraryReadResult> {
    const creator = await this.prisma.outlierCreator.findFirst({
      select: { id: true, platform: true, status: true },
      where: { id: creatorId, isDeleted: false },
    });
    if (!creator || creator.status === 'removed') {
      throw new BadRequestException('Outlier creator is not tracked');
    }

    const baseline = computeOutlierBaseline({
      nowMs: now.getTime(),
      posts: posts.map((post) => ({
        accountId: creatorId,
        contentType: CONTENT_TYPE,
        id: post.externalId,
        isDeleted: false,
        isPinned: post.isPinned ?? null,
        isPromoted: post.isPromoted ?? null,
        organizationId: PLATFORM_SCOPE,
        platform: creator.platform,
        publishedAtMs: post.publishedAt.getTime(),
        views: post.views,
      })),
      scope: {
        accountId: creatorId,
        contentType: CONTENT_TYPE,
        organizationId: PLATFORM_SCOPE,
        platform: creator.platform,
      },
    });

    if (baseline.status !== 'ready' || baseline.median === null) {
      // A worker whose claim moved on leaves the newer owner's timestamps alone.
      // sql-risk-audit: ignore bulk-write-tenant-review -- Outlier creators are platform-wide rows with no tenant column; the write is keyed on one creator id.
      const touched = await this.prisma.outlierCreator.updateMany({
        data: { lastReadAt: now },
        where: { id: creatorId, ...(claimId ? { readClaimId: claimId } : {}) },
      });
      if (touched.count === 0) {
        throw new BadRequestException(
          claimId
            ? 'Outlier creator read claim was lost'
            : 'Outlier creator is not tracked',
        );
      }
      const listedCount = await this.prisma.outlierPost.count({
        where: { creatorId, isDeleted: false },
      });
      return {
        creatorId,
        listedCount,
        medianViews: null,
        sampleSize: baseline.sampleSize,
        status: baseline.status,
      };
    }

    const median = baseline.median;
    const followersCount = posts
      .map((post) => post.authorFollowersCount)
      .find(
        (count): count is number =>
          typeof count === 'number' && Number.isFinite(count) && count >= 0,
      );
    const avatarUrl = posts
      .map((post) => post.authorAvatarUrl)
      .find((url): url is string => Boolean(url && isHttpUrl(url)));
    const results = new Map(baseline.posts.map((post) => [post.id, post]));
    const listed: Array<{
      input: OutlierLibraryPostInput;
      ratio: number;
      tier: OutlierLibraryTier;
    }> = [];
    for (const input of posts) {
      const result = results.get(input.externalId);
      if (!result?.tier || result.ratio === null || input.views === null) {
        continue;
      }
      if (isBoughtReach(input, creator.platform) || !isHttpUrl(input.url)) {
        continue;
      }
      listed.push({ input, ratio: result.ratio, tier: result.tier });
    }

    const isStillTracked = await this.writeListedRead({
      avatarUrl,
      baseline,
      claimId,
      creator,
      creatorId,
      followersCount,
      listed,
      median,
      now,
      posts,
    });
    if (!isStillTracked) {
      throw new BadRequestException(
        claimId
          ? 'Outlier creator read claim was lost'
          : 'Outlier creator is not tracked',
      );
    }

    return {
      creatorId,
      listedCount: listed.length,
      medianViews: median,
      sampleSize: baseline.sampleSize,
      status: baseline.status,
    };
  }

  /**
   * The write of one read, in one transaction. Returns false, having written
   * nothing, when the creator was removed after the read began or, with a
   * `claimId`, when another worker now holds the creator.
   */
  private async writeListedRead({
    avatarUrl,
    baseline,
    claimId,
    creator,
    creatorId,
    followersCount,
    listed,
    median,
    now,
    posts,
  }: {
    avatarUrl?: string;
    baseline: { sampleSize: number };
    claimId?: string;
    creator: { platform: string };
    creatorId: string;
    followersCount?: number;
    listed: ReadonlyArray<{
      input: OutlierLibraryPostInput;
      ratio: number;
      tier: OutlierLibraryTier;
    }>;
    median: number;
    now: Date;
    posts: readonly OutlierLibraryPostInput[];
  }): Promise<boolean> {
    const listedIds = listed.map(({ input }) => input.externalId);
    const returnedIds = posts.map((post) => post.externalId);
    return this.prisma.$transaction(async (transaction) => {
      // The first statement locks the creator's row, so a removal waits for
      // this read and a read that starts after a removal writes nothing.
      const tracked = await transaction.outlierCreator.updateMany({
        data: {
          ...(avatarUrl ? { avatarUrl } : {}),
          // A read that returns the creator's followers keeps the account size
          // filter current; one that does not leaves the last count alone.
          ...(followersCount === undefined
            ? {}
            : {
                followersCount: Math.min(
                  Math.round(followersCount),
                  MAX_FOLLOWERS,
                ),
              }),
          lastReadAt: now,
          medianViews: median,
          sampleSize: baseline.sampleSize,
          status: 'active',
        },
        where: {
          id: creatorId,
          isDeleted: false,
          // The read only writes under the claim it took: a worker whose lease
          // ran out and whose creator was claimed again must not overwrite the
          // newer owner's posts and timestamps.
          ...(claimId ? { readClaimId: claimId } : {}),
          status: { not: 'removed' },
        },
      });
      if (tracked.count === 0) {
        return false;
      }
      // A post this read returned but no longer ranks is no longer an outlier.
      await transaction.outlierPost.updateMany({
        data: { isDeleted: true },
        where: {
          creatorId,
          externalId: { in: returnedIds, notIn: listedIds },
          isDeleted: false,
        },
      });
      // A post this read did not return at all: the first miss is kept in
      // case the read was partial, the second in a row drops it.
      await transaction.outlierPost.updateMany({
        data: { isDeleted: true },
        where: {
          creatorId,
          externalId: { notIn: returnedIds },
          isDeleted: false,
          missedReads: { gte: OUTLIER_POST_MISSED_READS_LIMIT - 1 },
        },
      });
      await transaction.outlierPost.updateMany({
        data: { missedReads: { increment: 1 } },
        where: {
          creatorId,
          externalId: { notIn: returnedIds },
          isDeleted: false,
        },
      });
      for (const { input, ratio, tier } of listed) {
        const fields = {
          captionExcerpt: toExcerpt(input.caption),
          comments: input.comments ?? null,
          countsReadAt: now,
          coverUrl:
            input.coverUrl && isHttpUrl(input.coverUrl) ? input.coverUrl : null,
          format: input.format ?? null,
          hashtags: [...new Set(input.hashtags ?? [])].slice(0, MAX_HASHTAGS),
          isDeleted: false,
          likes: input.likes ?? null,
          medianViews: median,
          missedReads: 0,
          outlierRatio: ratio,
          outlierTier: tier,
          publishedAt: input.publishedAt,
          rankRatio: Math.min(ratio, OUTLIER_RANK_RATIO_CAP),
          sampleSize: baseline.sampleSize,
          saves: input.saves ?? null,
          shares: input.shares ?? null,
          soundId: input.soundId ?? null,
          url: input.url,
          views: input.views as number,
        };
        await transaction.outlierPost.upsert({
          create: {
            ...fields,
            creatorId,
            externalId: input.externalId,
            platform: creator.platform,
          },
          update: fields,
          where: {
            platform_externalId: {
              externalId: input.externalId,
              platform: creator.platform,
            },
          },
        });
      }
      return true;
    });
  }

  async listOutliers(
    query: OutlierLibraryListQuery = {},
    now: Date = new Date(),
  ): Promise<OutlierLibraryPostRecord[]> {
    return (await this.readRanked(query, now)).docs;
  }

  private async readRanked(query: OutlierLibraryListQuery, now: Date) {
    const limit = listLimit(query.limit);
    const offset = Math.max(0, query.offset ?? 0);
    const freshSince = new Date(now.getTime() - OUTLIER_FRESH_DAYS * DAY_MS);
    const where = listedWhere(query, now);
    const niches = query.niche ?? [];
    if (niches.length > 0) {
      // Rank the whole filtered niche, never just the requested page. Read in
      // batches and keep only the fields needed for ranking and examples.
      const candidates = await this.readNicheCandidates(where);
      const ranked = rankNichePosts(candidates, niches, freshSince);
      const selected = ranked.slice(offset, offset + limit);
      const ids = selected.map(({ row }) => row.id);
      const rows = ids.length
        ? await this.readPosts({ ...where, id: { in: ids } }, 0, ids.length)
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
      this.prisma.outlierPost.count({ where: fresh }),
      this.prisma.outlierPost.count({ where: older }),
    ]);
    const takeFresh = Math.min(limit, Math.max(0, freshCount - offset));
    const [recent, previous] = await Promise.all([
      takeFresh ? this.readPosts(fresh, offset, takeFresh) : [],
      takeFresh < limit && olderCount > 0
        ? this.readPosts(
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
  }

  private async readNicheCandidates(where: Prisma.OutlierPostWhereInput) {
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
      const batch = await this.prisma.outlierPost.findMany({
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

  private async readPosts(
    where: Prisma.OutlierPostWhereInput,
    skip: number,
    take: number,
  ): Promise<OutlierLibraryPostRecord[]> {
    const rows = await this.prisma.outlierPost.findMany({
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
      skip,
      take,
      where,
    });

    return rows.map((row) => ({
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

  /**
   * Creators the list could show that have no niche yet, for the weekly read's
   * log line: their posts are the "no niche" posts the niche filter leaves out.
   */
  async countCreatorsWithoutNiche(): Promise<{
    withoutNiche: number;
    withNiche: number;
  }> {
    const where = {
      isDeleted: false,
      platform: { in: [...OUTLIER_LIBRARY_LISTED_PLATFORMS] },
      status: 'active',
    };
    const [withNiche, total] = await Promise.all([
      this.prisma.outlierCreator.count({
        where: { ...where, nicheTags: { isEmpty: false } },
      }),
      this.prisma.outlierCreator.count({ where }),
    ]);
    return { withNiche, withoutNiche: total - withNiche };
  }

  /**
   * Listed creators nobody has given a niche or asked the model about, with
   * their listed posts, best post first. One whose last call failed comes
   * after the ones never tried.
   */
  async listCreatorsToNiche(
    limit: number,
    now: Date = new Date(),
  ): Promise<{ id: string; posts: OutlierLibraryPostInput[] }[]> {
    const { creator, ...listedPost } = listedWhere({}, now);
    const rows = await this.prisma.outlierCreator.findMany({
      orderBy: [
        { nicheCheckedAt: { nulls: 'first', sort: 'asc' } },
        { id: 'asc' },
      ],
      select: {
        id: true,
        posts: {
          orderBy: { rankRatio: 'desc' },
          select: {
            captionExcerpt: true,
            externalId: true,
            hashtags: true,
            publishedAt: true,
            url: true,
            views: true,
          },
          take: NICHE_POSTS_PER_CREATOR,
          where: listedPost,
        },
      },
      take: limit,
      where: {
        ...creator,
        isDeleted: false,
        nicheSource: null,
        nicheTags: { isEmpty: true },
        posts: { some: listedPost },
        status: 'active',
      },
    });
    return rows.map(({ id, posts }) => ({
      id,
      posts: posts.map(({ captionExcerpt, hashtags, ...post }) => ({
        ...post,
        caption: captionExcerpt,
        hashtags: hashtags.length
          ? hashtags
          : // The excerpt may end in the middle of a tag.
            extractHashtags((captionExcerpt ?? '').replace(CUT_WORD, '')),
      })),
    }));
  }

  /** One page of the list with the total behind it, for a screen or a tool. */
  async listOutlierPage(
    query: OutlierLibraryListQuery & { page?: number },
    now: Date = new Date(),
  ): Promise<{
    captionOpenings: NicheCaptionOpenings | null;
    docs: OutlierLibraryPostRecord[];
    limit: number;
    page: number;
    totalDocs: number;
  }> {
    const limit = listLimit(query.limit);
    const page = Math.max(1, query.page ?? 1);
    const result = await this.readRanked(
      { ...query, limit, offset: (page - 1) * limit },
      now,
    );
    return { ...result, limit, page };
  }

  /**
   * The typical post of each named creator, for the extension to score the
   * posts it sees (#11888). Only readable creators on a listed platform with
   * a ready baseline come back; a creator who asked to be removed never does.
   */
  async listCreatorBaselines(
    platform: OutlierLibraryListedPlatform,
    handles: readonly string[],
  ): Promise<OutlierCreatorBaseline[]> {
    if (!OUTLIER_LIBRARY_LISTED_PLATFORMS.includes(platform)) {
      return [];
    }
    const wanted = [
      ...new Set(
        handles
          .map((handle) => handle.trim().replace(LEADING_AT, ''))
          .filter(Boolean),
      ),
    ].slice(0, OUTLIER_BASELINE_LOOKUP_MAX_HANDLES);
    if (wanted.length === 0) {
      return [];
    }
    const rows = await this.prisma.outlierCreator.findMany({
      select: {
        displayName: true,
        handle: true,
        lastReadAt: true,
        medianViews: true,
        platform: true,
        sampleSize: true,
      },
      where: {
        isDeleted: false,
        lastReadAt: { not: null },
        medianViews: { not: null },
        OR: wanted.map((handle) => ({
          handle: equalsIgnoringCase(handle),
        })),
        platform,
        sampleSize: { gte: OUTLIER_BASELINE_MIN_SAMPLE },
        status: 'active',
      },
      // One row per wanted handle: the request is capped at that many.
      take: OUTLIER_BASELINE_LOOKUP_MAX_HANDLES,
    });
    return rows.flatMap((row) =>
      row.medianViews === null || row.lastReadAt === null
        ? []
        : [
            {
              displayName: row.displayName,
              handle: row.handle,
              medianViews: row.medianViews,
              platform: row.platform as OutlierLibraryListedPlatform,
              readAt: row.lastReadAt.toISOString(),
              sampleSize: row.sampleSize,
            },
          ],
    );
  }
}
