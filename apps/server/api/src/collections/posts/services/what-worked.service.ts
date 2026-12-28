import {
  assertPlatformAvailable,
  hiddenYoutubeWhere,
} from '@api/action-origin/youtube-app-only.policy';
import { AnalyticsAggregationService } from '@api/collections/posts/services/analytics-aggregation.service';
import { scopedWhere } from '@api/index';
import { readPostCoverUrl } from '@api/services/source-collector/source-post-cover';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import {
  AnalyticsMetric,
  AnalyticsMetricAvailability,
  IngredientCategory,
  SocialSourceType,
} from '@genfeedai/contracts';
import type { WhatWorkedFormat } from '@genfeedai/contracts/constants';
import type {
  AgentWhatWorkedAuthor,
  AgentWhatWorkedItem,
  AgentWhatWorkedMedia,
  SourcePostMetrics,
} from '@genfeedai/contracts/interfaces';
import {
  classifySourcePostPublication,
  isReplyPublication,
} from '@genfeedai/helpers';
import { Traced } from '@libs/tracing/traced';
import { Injectable } from '@nestjs/common';

/** Posts read before the format and platform cuts, so a cut still leaves a full list. */
const CANDIDATE_LIMIT = 40;
/**
 * Imported posts read per period, newest first. Their views live in a JSON
 * column the database cannot sort by, so they are ranked here.
 */
const IMPORT_READ_LIMIT = 200;
const TITLE_MAX_LENGTH = 90;
const DAY_MS = 24 * 60 * 60 * 1000;

export interface OwnWhatWorkedQuery {
  brandId?: string;
  format?: WhatWorkedFormat;
  limit: number;
  organizationId: string;
  periodDays: number;
  platform?: string;
}

/** A count the platform did not report is absent, never zero. */
interface WorkedMetrics {
  comments?: number;
  impressions?: number;
  likes?: number;
  saves?: number;
  shares?: number;
  views?: number;
}

interface FirstMedia {
  category: IngredientCategory;
  ingredientId: string;
  url: string | null;
}

/** One ranked post: a Genfeed post, or a post imported from the brand's own account. */
interface WorkedCandidate extends WorkedMetrics {
  author?: AgentWhatWorkedAuthor;
  /** The platform's own cover link, for an import with no Library media. */
  coverUrl?: string;
  id: string;
  /** Format read from the import's content type, for an import with no Library media. */
  importFormat?: WhatWorkedFormat;
  platform: string;
  /** The Genfeed post that holds its Library media, when there is one. */
  postId?: string;
  postedAt?: Date;
  /** The audience count an import ranks by when the platform gave no views; never shown as views. */
  rankViews?: number;
  title: string;
  url?: string;
}

interface ImportedSourcePostRow {
  authorAvatarUrl: string | null;
  authorDisplayName: string | null;
  authorHandle: string | null;
  brandId: string;
  contentType: string;
  externalId: string;
  id: string;
  mediaUrls: string[];
  metrics: unknown;
  platform: string;
  publishedAt: Date | null;
  raw: unknown;
  sourceUrl: string | null;
  text: string | null;
  thumbnailUrl: string | null;
}

const IMPORT_VIDEO_CONTENT_TYPES = new Set(['reel', 'short', 'video']);

function readImportFormat(
  row: ImportedSourcePostRow,
): WhatWorkedFormat | undefined {
  const contentType = row.contentType.toLowerCase();
  if (IMPORT_VIDEO_CONTENT_TYPES.has(contentType)) return 'video';
  if (contentType === 'image') return 'image';
  // An Instagram photo or carousel, or a post with an attached picture.
  if (contentType === 'post' && row.mediaUrls.length > 0) return 'image';
  return undefined;
}

function readMetric(
  metrics: SourcePostMetrics,
  key: string,
): number | undefined {
  const value = metrics[key];
  return typeof value === 'number' && Number.isFinite(value) && value >= 0
    ? value
    : undefined;
}

function readImportMetrics(
  value: unknown,
): WorkedMetrics & Pick<WorkedCandidate, 'rankViews'> {
  const metrics =
    value && typeof value === 'object' && !Array.isArray(value)
      ? (value as SourcePostMetrics)
      : {};
  // Ranked with the fallbacks the performance summary uses for imports.
  const audience = ['views', 'impressions', 'reach'].map((key) =>
    readMetric(metrics, key),
  );
  return {
    comments: readMetric(metrics, 'comments'),
    impressions: readMetric(metrics, 'impressions'),
    likes: readMetric(metrics, 'likes'),
    saves: readMetric(metrics, 'saves'),
    shares: readMetric(metrics, 'shares'),
    rankViews:
      audience.find((count) => Boolean(count)) ??
      audience.find((count) => count !== undefined),
    views: readMetric(metrics, 'views'),
  };
}

/**
 * A stored 0 is a real zero only when the platform reported it. The analytics
 * row says which counts it did not get.
 */
function readStoredMetric(
  value: number,
  key: keyof WorkedMetrics,
  availability: Record<string, unknown> | undefined,
): number | undefined {
  if (value > 0) return value;
  return availability?.[key] === AnalyticsMetricAvailability.OBSERVED
    ? value
    : undefined;
}

function toAuthor({
  avatarUrl,
  handle,
  name,
}: {
  avatarUrl?: string | null;
  handle?: string | null;
  name?: string | null;
}): AgentWhatWorkedAuthor | undefined {
  const author = {
    ...(avatarUrl ? { avatarUrl } : {}),
    ...(handle ? { handle } : {}),
    ...(name ? { name } : {}),
  };
  return handle || name ? author : undefined;
}

/**
 * The counts of an analytics row the platform reported. X counts views for
 * video only, so a text post there has impressions and no views.
 */
export function toStoredMetrics(
  stored: WorkedMetrics,
  availability: Record<string, unknown> | undefined,
): WorkedMetrics {
  const read = (key: keyof WorkedMetrics) =>
    readStoredMetric(stored[key] ?? 0, key, availability);
  return {
    comments: read('comments'),
    impressions: read('impressions'),
    likes: read('likes'),
    saves: read('saves'),
    shares: read('shares'),
    views: read('views'),
  };
}

function toItemMedia(first: FirstMedia): AgentWhatWorkedMedia {
  return {
    ingredientId: first.ingredientId,
    kind: first.category === IngredientCategory.VIDEO ? 'video' : 'image',
    url: first.url,
  };
}

function byViews(a: WorkedCandidate, b: WorkedCandidate): number {
  return (b.rankViews ?? b.views ?? 0) - (a.rankViews ?? a.views ?? 0);
}

/** Brands of one organization can share an account; their posts stay apart. */
function isOtherBrand(
  a: string | null | undefined,
  b: string | null | undefined,
): boolean {
  return Boolean(a && b) && a !== b;
}

function importKey(platform: string, externalId: string): string {
  return `${platform.toLowerCase()}:${externalId}`;
}

export function toPostTitle(text: string): string {
  const flat = text.replace(/\s+/g, ' ').trim();
  return flat.length > TITLE_MAX_LENGTH
    ? `${flat.slice(0, TITLE_MAX_LENGTH - 1)}…`
    : flat;
}

/**
 * The brand's own best posts over a period, for one format, with the numbers a
 * person judges a reference by: views, likes, comments, shares, saves and the
 * average watch time, each only when the platform reported it. Ranked by
 * views. Posts published through Genfeed and
 * posts imported from the brand's own connected accounts rank together, each
 * once. A post with no finished image or video has no format, so a format cut
 * leaves it out; an import with no Library media takes its format from its
 * content type.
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
    const wantedPlatform = query.platform?.trim().toLowerCase();
    assertPlatformAvailable(wantedPlatform);
    const [top, imports] = await Promise.all([
      this.aggregation.getTopPerformingContent(
        query.organizationId,
        query.brandId,
        CANDIDATE_LIMIT,
        AnalyticsMetric.VIEWS,
        startDate,
        endDate,
      ),
      this.readImports(query, startDate, endDate, wantedPlatform),
    ]);
    const posts: WorkedCandidate[] = (
      wantedPlatform
        ? top.filter((post) => post.platform.toLowerCase() === wantedPlatform)
        : top
    ).map((post) => ({
      comments: post.comments,
      id: post.postId,
      likes: post.likes,
      platform: post.platform,
      postId: post.postId,
      postedAt: new Date(post.publishDate),
      saves: post.saves,
      shares: post.shares,
      title:
        post.title && post.title !== 'Untitled'
          ? toPostTitle(post.title)
          : toPostTitle(post.description) || 'Untitled',
      ...(post.url ? { url: post.url } : {}),
      views: post.views,
    }));
    const rankedPostIds = new Set(posts.map((post) => post.id));
    const imported = await this.toImportCandidates(
      query.organizationId,
      imports,
      rankedPostIds,
    );
    // Stable sort: posts keep the order the aggregation ranked them in.
    const candidates = [...posts, ...imported].sort(byViews);
    if (candidates.length === 0) return [];

    const postIds = candidates.flatMap((candidate) =>
      candidate.postId ? [candidate.postId] : [],
    );
    const [media, watch, authors, availability] = await Promise.all([
      postIds.length > 0
        ? this.readFirstMedia(query.organizationId, postIds)
        : new Map<string, FirstMedia>(),
      postIds.length > 0
        ? this.readAverageWatch(query.organizationId, postIds, startDate)
        : new Map<string, number>(),
      postIds.length > 0
        ? this.readAuthors(query.organizationId, postIds)
        : new Map<string, AgentWhatWorkedAuthor>(),
      posts.length > 0
        ? this.readMetricAvailability(
            query.organizationId,
            posts.map((post) => post.id),
            startDate,
          )
        : new Map<string, Record<string, unknown>>(),
    ]);

    const items: AgentWhatWorkedItem[] = [];
    for (const candidate of candidates) {
      const first = candidate.postId ? media.get(candidate.postId) : undefined;
      const format = first
        ? first.category === IngredientCategory.VIDEO
          ? 'video'
          : 'image'
        : candidate.importFormat;
      if (query.format && format !== query.format) continue;
      const averageWatch = candidate.postId
        ? watch.get(candidate.postId)
        : undefined;
      const author =
        (candidate.postId ? authors.get(candidate.postId) : undefined) ??
        candidate.author;
      const reported = availability.get(candidate.id);
      const metrics = rankedPostIds.has(candidate.id)
        ? toStoredMetrics(
            {
              ...candidate,
              impressions:
                typeof reported?.storedImpressions === 'number'
                  ? reported.storedImpressions
                  : undefined,
            },
            reported,
          )
        : candidate;
      const redditUpvoteRatio = availability.get(
        candidate.id,
      )?.redditUpvoteRatio;
      const linkedInMemberStatistics = availability.get(
        candidate.id,
      )?.linkedInMemberStatistics;
      items.push({
        ...(candidate.platform === 'reddit' &&
        typeof redditUpvoteRatio === 'number'
          ? { redditUpvoteRatio }
          : {}),
        ...(candidate.platform === 'linkedin' &&
        linkedInMemberStatistics &&
        typeof linkedInMemberStatistics === 'object' &&
        !Array.isArray(linkedInMemberStatistics)
          ? { linkedInMemberStatistics }
          : {}),
        ...(author ? { author } : {}),
        ...(averageWatch !== undefined
          ? { averageWatchSeconds: averageWatch }
          : {}),
        ...(metrics.comments !== undefined
          ? { comments: metrics.comments }
          : {}),
        ...(!first && candidate.coverUrl
          ? { coverUrl: candidate.coverUrl }
          : {}),
        id: candidate.id,
        ...(metrics.impressions !== undefined
          ? { impressions: metrics.impressions }
          : {}),
        ...(metrics.likes !== undefined ? { likes: metrics.likes } : {}),
        ...(first ? { media: toItemMedia(first) } : {}),
        platform: candidate.platform,
        ...(candidate.postedAt
          ? { postedAt: candidate.postedAt.toISOString() }
          : {}),
        ...(metrics.saves !== undefined ? { saves: metrics.saves } : {}),
        ...(metrics.shares !== undefined ? { shares: metrics.shares } : {}),
        source: 'own',
        title: candidate.title,
        ...(candidate.url ? { url: candidate.url } : {}),
        ...(metrics.views !== undefined ? { views: metrics.views } : {}),
      });
      if (items.length >= query.limit) break;
    }
    return items;
  }

  /**
   * Posts the brand published outside Genfeed, imported from its own connected
   * accounts and published in the period. Competitor and timeline sources are
   * never read: they are not the brand's own work.
   */
  private async readImports(
    query: OwnWhatWorkedQuery,
    startDate: Date,
    endDate: Date,
    platform: string | undefined,
  ): Promise<ImportedSourcePostRow[]> {
    return this.prisma.sourcePost.findMany({
      orderBy: { publishedAt: 'desc' },
      select: {
        authorAvatarUrl: true,
        authorDisplayName: true,
        authorHandle: true,
        brandId: true,
        contentType: true,
        externalId: true,
        id: true,
        mediaUrls: true,
        metrics: true,
        platform: true,
        publishedAt: true,
        raw: true,
        sourceUrl: true,
        text: true,
        thumbnailUrl: true,
      },
      take: IMPORT_READ_LIMIT,
      where: scopedWhere(query.organizationId, {
        ...(query.brandId ? { brandId: query.brandId } : {}),
        isDeleted: false,
        ...(platform
          ? { platform: { equals: platform, mode: 'insensitive' as const } }
          : hiddenYoutubeWhere('youtube')),
        publishedAt: { gte: startDate, lte: endDate },
        source: {
          is: { isDeleted: false, sourceType: SocialSourceType.OWN_ACCOUNT },
        },
      }),
    });
  }

  /**
   * Imports ranked by their own numbers. An import Genfeed also holds as a
   * post (published through Genfeed, or saved to the Library) is that post:
   * dropped when the post is already ranked, otherwise shown under the post's
   * id so its Library media and reference reads work.
   */
  private async toImportCandidates(
    organizationId: string,
    rows: ImportedSourcePostRow[],
    rankedPostIds: ReadonlySet<string>,
  ): Promise<WorkedCandidate[]> {
    // Replies are comments, not posts: they are never a reference.
    const posts = rows.filter(
      (row) => !isReplyPublication(classifySourcePostPublication(row)),
    );
    if (posts.length === 0) return [];
    const held = await this.readHeldPosts(organizationId, posts);
    const candidates: WorkedCandidate[] = [];
    for (const row of posts) {
      const postId = held
        .get(importKey(row.platform, row.externalId))
        ?.find((post) => !isOtherBrand(post.brandId, row.brandId))?.id;
      if (postId && rankedPostIds.has(postId)) continue;
      const importFormat = readImportFormat(row);
      const author = toAuthor({
        avatarUrl: row.authorAvatarUrl,
        handle: row.authorHandle,
        name: row.authorDisplayName,
      });
      const coverUrl = readPostCoverUrl(row);
      candidates.push({
        ...readImportMetrics(row.metrics),
        ...(author ? { author } : {}),
        ...(coverUrl ? { coverUrl } : {}),
        id: postId ?? row.id,
        ...(importFormat ? { importFormat } : {}),
        platform: row.platform,
        ...(postId ? { postId } : {}),
        ...(row.publishedAt ? { postedAt: row.publishedAt } : {}),
        title: toPostTitle(row.text ?? '') || 'Untitled',
        ...(row.sourceUrl ? { url: row.sourceUrl } : {}),
      });
    }
    return candidates.sort(byViews).slice(0, CANDIDATE_LIMIT);
  }

  /** The Genfeed posts each import may be, keyed by platform and platform id. */
  private async readHeldPosts(
    organizationId: string,
    rows: ImportedSourcePostRow[],
  ): Promise<Map<string, Array<{ brandId: string; id: string }>>> {
    // sql-risk-audit: ignore unbounded-read -- Bounded by `externalIds`, at most IMPORT_READ_LIMIT imports.
    const posts = await this.prisma.post.findMany({
      select: { brandId: true, externalId: true, id: true, platform: true },
      where: scopedWhere(organizationId, {
        externalId: { in: [...new Set(rows.map((row) => row.externalId))] },
        isDeleted: false,
      }),
    });
    const held = new Map<string, Array<{ brandId: string; id: string }>>();
    for (const post of posts) {
      if (post.externalId && post.platform) {
        const key = importKey(post.platform, post.externalId);
        held.set(key, [
          ...(held.get(key) ?? []),
          { brandId: post.brandId, id: post.id },
        ]);
      }
    }
    return held;
  }

  /**
   * Who posted each of these posts and its first picture or video, so a list
   * of posts can show the posts themselves. The caller picked the post ids for
   * this organization; media and accounts are read inside it too.
   */
  async readPostFaces(
    organizationId: string,
    postIds: string[],
  ): Promise<Map<string, Pick<AgentWhatWorkedItem, 'author' | 'media'>>> {
    if (postIds.length === 0) return new Map();
    const [media, authors] = await Promise.all([
      this.readFirstMedia(organizationId, postIds),
      this.readAuthors(organizationId, postIds),
    ]);
    return new Map(
      postIds.map((id) => {
        const first = media.get(id);
        const author = authors.get(id);
        return [
          id,
          {
            ...(author ? { author } : {}),
            ...(first ? { media: toItemMedia(first) } : {}),
          },
        ];
      }),
    );
  }

  /** The first finished image or video of each post, in the post's own order. */
  private async readFirstMedia(
    organizationId: string,
    postIds: string[],
  ): Promise<Map<string, FirstMedia>> {
    // sql-risk-audit: ignore unbounded-read -- Bounded by `postIds`, at most CANDIDATE_LIMIT top posts, each with a handful of media rows.
    const rows = await this.prisma.postIngredient.findMany({
      orderBy: { position: 'asc' },
      select: {
        ingredient: { select: { category: true, cdnUrl: true } },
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
    const first = new Map<string, FirstMedia>();
    for (const row of rows) {
      if (!first.has(row.postId)) {
        first.set(row.postId, {
          category: row.ingredient.category as IngredientCategory,
          ingredientId: row.ingredientId,
          url: row.ingredient.cdnUrl,
        });
      }
    }
    return first;
  }

  /** The connected account each post went out on. */
  private async readAuthors(
    organizationId: string,
    postIds: string[],
  ): Promise<Map<string, AgentWhatWorkedAuthor>> {
    const posts = await this.prisma.post.findMany({
      select: {
        brandId: true,
        credential: {
          select: {
            brandId: true,
            externalAvatar: true,
            externalHandle: true,
            externalName: true,
            isDeleted: true,
            label: true,
            organizationId: true,
          },
        },
        id: true,
      },
      take: postIds.length,
      where: scopedWhere(organizationId, {
        id: { in: postIds },
        isDeleted: false,
      }),
    });
    const authors = new Map<string, AgentWhatWorkedAuthor>();
    for (const { brandId, credential, id } of posts) {
      if (
        !credential ||
        credential.isDeleted ||
        credential.organizationId !== organizationId ||
        isOtherBrand(credential.brandId, brandId)
      )
        continue;
      const author = toAuthor({
        avatarUrl: credential.externalAvatar,
        handle: credential.externalHandle,
        name: credential.externalName || credential.label,
      });
      if (author) authors.set(id, author);
    }
    return authors;
  }

  /** Which counts the platform reported for each post, from its newest read. */
  private async readMetricAvailability(
    organizationId: string,
    postIds: string[],
    since: Date,
  ): Promise<Map<string, Record<string, unknown>>> {
    const rows = await this.prisma.postAnalytics.findMany({
      distinct: ['postId'],
      orderBy: { date: 'desc' },
      select: {
        impressions: true,
        metricAvailability: true,
        postId: true,
        redditUpvoteRatio: true,
        linkedInMemberStatistics: true,
      },
      take: postIds.length,
      where: scopedWhere(organizationId, {
        date: { gte: since },
        isDeleted: false,
        postId: { in: postIds },
      }),
    });
    return new Map(
      rows.flatMap(
        ({
          impressions,
          metricAvailability,
          postId,
          linkedInMemberStatistics,
          redditUpvoteRatio,
        }) =>
          metricAvailability &&
          typeof metricAvailability === 'object' &&
          !Array.isArray(metricAvailability)
            ? [
                [
                  postId,
                  {
                    ...metricAvailability,
                    linkedInMemberStatistics,
                    redditUpvoteRatio,
                    storedImpressions: impressions,
                  },
                ] as const,
              ]
            : [],
      ),
    );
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
