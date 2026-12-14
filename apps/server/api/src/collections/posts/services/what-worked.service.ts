import { AnalyticsAggregationService } from '@api/collections/posts/services/analytics-aggregation.service';
import { scopedWhere } from '@api/index';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import {
  AnalyticsMetric,
  IngredientCategory,
  SocialSourceType,
} from '@genfeedai/contracts';
import type { WhatWorkedFormat } from '@genfeedai/contracts/constants';
import type {
  AgentWhatWorkedItem,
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

/** One ranked post: a Genfeed post, or a post imported from the brand's own account. */
interface WorkedCandidate {
  id: string;
  /** Format read from the import's content type, for an import with no Library media. */
  importFormat?: WhatWorkedFormat;
  platform: string;
  /** The Genfeed post that holds its Library media, when there is one. */
  postId?: string;
  postedAt?: Date;
  saves: number;
  title: string;
  url?: string;
  views: number;
}

interface ImportedSourcePostRow {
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

function readMetric(metrics: SourcePostMetrics, key: string): number {
  const value = metrics[key];
  return typeof value === 'number' && Number.isFinite(value) && value >= 0
    ? value
    : 0;
}

function readImportMetrics(value: unknown): { saves: number; views: number } {
  const metrics =
    value && typeof value === 'object' && !Array.isArray(value)
      ? (value as SourcePostMetrics)
      : {};
  return {
    saves: readMetric(metrics, 'saves'),
    // The same fallbacks the performance summary uses for imports.
    views:
      readMetric(metrics, 'views') ||
      readMetric(metrics, 'impressions') ||
      readMetric(metrics, 'reach'),
  };
}

function importKey(platform: string, externalId: string): string {
  return `${platform.toLowerCase()}:${externalId}`;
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
 * platform reported. Ranked by views. Posts published through Genfeed and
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
      id: post.postId,
      platform: post.platform,
      postId: post.postId,
      postedAt: new Date(post.publishDate),
      saves: post.saves,
      title:
        post.title && post.title !== 'Untitled'
          ? excerpt(post.title)
          : excerpt(post.description) || 'Untitled',
      ...(post.url ? { url: post.url } : {}),
      views: post.views,
    }));
    const imported = await this.toImportCandidates(
      query.organizationId,
      imports,
      new Set(posts.map((post) => post.id)),
    );
    // Stable sort: posts keep the order the aggregation ranked them in.
    const candidates = [...posts, ...imported].sort(
      (a, b) => b.views - a.views,
    );
    if (candidates.length === 0) return [];

    const postIds = candidates.flatMap((candidate) =>
      candidate.postId ? [candidate.postId] : [],
    );
    const [media, watch] = await Promise.all([
      postIds.length > 0
        ? this.readFirstMedia(query.organizationId, postIds)
        : new Map<
            string,
            { category: IngredientCategory; ingredientId: string }
          >(),
      postIds.length > 0
        ? this.readAverageWatch(query.organizationId, postIds, startDate)
        : new Map<string, number>(),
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
      items.push({
        ...(averageWatch !== undefined
          ? { averageWatchSeconds: averageWatch }
          : {}),
        id: candidate.id,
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
        platform: candidate.platform,
        ...(candidate.postedAt
          ? { postedAt: candidate.postedAt.toISOString() }
          : {}),
        saves: candidate.saves,
        source: 'own',
        title: candidate.title,
        ...(candidate.url ? { url: candidate.url } : {}),
        views: candidate.views,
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
      },
      take: IMPORT_READ_LIMIT,
      where: scopedWhere(query.organizationId, {
        ...(query.brandId ? { brandId: query.brandId } : {}),
        isDeleted: false,
        ...(platform
          ? { platform: { equals: platform, mode: 'insensitive' as const } }
          : {}),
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
    const heldAs = await this.readHeldPosts(organizationId, posts);
    const candidates: WorkedCandidate[] = [];
    for (const row of posts) {
      const postId = heldAs.get(importKey(row.platform, row.externalId));
      if (postId && rankedPostIds.has(postId)) continue;
      const importFormat = readImportFormat(row);
      const metrics = readImportMetrics(row.metrics);
      candidates.push({
        id: postId ?? row.id,
        ...(importFormat ? { importFormat } : {}),
        platform: row.platform,
        ...(postId ? { postId } : {}),
        ...(row.publishedAt ? { postedAt: row.publishedAt } : {}),
        saves: metrics.saves,
        title: excerpt(row.text ?? '') || 'Untitled',
        ...(row.sourceUrl ? { url: row.sourceUrl } : {}),
        views: metrics.views,
      });
    }
    return candidates
      .sort((a, b) => b.views - a.views)
      .slice(0, CANDIDATE_LIMIT);
  }

  /** The Genfeed post each import is, keyed by platform and platform id. */
  private async readHeldPosts(
    organizationId: string,
    rows: ImportedSourcePostRow[],
  ): Promise<Map<string, string>> {
    // sql-risk-audit: ignore unbounded-read -- Bounded by `externalIds`, at most IMPORT_READ_LIMIT imports.
    const posts = await this.prisma.post.findMany({
      select: { externalId: true, id: true, platform: true },
      where: scopedWhere(organizationId, {
        externalId: { in: [...new Set(rows.map((row) => row.externalId))] },
        isDeleted: false,
      }),
    });
    const held = new Map<string, string>();
    for (const post of posts) {
      if (post.externalId && post.platform) {
        held.set(importKey(post.platform, post.externalId), post.id);
      }
    }
    return held;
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
