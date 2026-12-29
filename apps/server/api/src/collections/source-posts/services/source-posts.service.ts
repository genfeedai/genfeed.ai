import { createHash } from 'node:crypto';
import {
  assertPlatformAvailable,
  hiddenYoutubeWhere,
} from '@api/action-origin/youtube-app-only.policy';
import { CredentialsService } from '@api/collections/credentials/services/credentials.service';
import { captureAndDetectNativeSourceExposureObservation } from '@api/collections/outliers/services/breakout-collected-signal.util';
import { BreakoutRemixOfferService } from '@api/collections/outliers/services/breakout-remix-offer.service';
import { prepareNativeCollectedExposure } from '@api/collections/outliers/services/native-source-exposure-observation.util';
import { OutliersService } from '@api/collections/outliers/services/outliers.service';
import {
  orderedPostIngredientLinks,
  replacePostIngredientLinks,
} from '@api/collections/posts/services/post-ingredient-links.util';
import type { SourcePostDocument } from '@api/collections/source-posts/schemas/source-post.schema';
import {
  findStoredReplyIds,
  reactivateCollectedRow,
  recordCollectedReply,
} from '@api/collections/source-posts/services/collected-comment.util';
import {
  countCollectedReplies,
  countCollectedRepliesBySource,
  findCollectedReplies,
  findFeedItem,
  mergeNewest,
  NOT_REPLACED,
} from '@api/collections/source-posts/services/collected-replies/collected-reply.read';
import { toSourcePostColumns } from '@api/collections/source-posts/services/source-post-columns.util';
import { formatCorpusPost } from '@api/collections/source-posts/services/source-post-corpus.util';
import {
  readPlaybackFields,
  type TrendPlaybackFields,
} from '@api/collections/trends/services/modules/trend-playback.service';
import { NotFoundException } from '@api/exceptions/not-found.exception';
import { mergedPageReads } from '@api/helpers/utils/merged-page/merged-page.util';
import { scopedWhere } from '@api/index';
import type { SourceCollectResult } from '@api/services/source-collector/source-collector.types';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import {
  CredentialPlatform,
  isPlatform,
  type Platform,
  PostVisibility,
  SocialSourcePlatform,
  SocialSourceType,
  SourcePostActionType,
  SourcePostKind,
  TargetExecutionState,
} from '@genfeedai/contracts';
import type {
  ListeningPostAttributionInput,
  SourcePostDraftActionInput,
  SourcePostDraftActionResult,
  SourcePostMetrics,
} from '@genfeedai/contracts/interfaces';
import { MAX_LISTENING_ATTRIBUTION_EVIDENCE_IDS } from '@genfeedai/contracts/interfaces';
import { LoggerService } from '@libs/logger/logger.service';
import { Traced } from '@libs/tracing/traced';
import { BadRequestException, Injectable, Optional } from '@nestjs/common';

const FEED_ORDER = [
  { publishedAt: 'desc' },
  { collectedAt: 'desc' },
  { id: 'asc' },
];

type SourceRecord = {
  id: string;
  organizationId: string;
  brandId: string;
  userId: string;
  platform: string;
  handle: string;
  displayName?: string | null;
  avatarUrl?: string | null;
  followersCount?: number | null;
};

type SourcePostCreateInput = {
  organizationId: string;
  brandId: string;
  userId?: string | null;
  sourceId: string;
  platform: string;
  externalId: string;
  contentType: string;
  text?: string | null;
  authorId?: string | null;
  authorHandle?: string | null;
  authorDisplayName?: string | null;
  authorAvatarUrl?: string | null;
  authorFollowersCount?: number | null;
  sourceUrl?: string | null;
  mediaUrls?: string[];
  thumbnailUrl?: string | null;
  metrics?: SourcePostMetrics;
  hashtags?: string[];
  publishedAt?: Date | null;
  raw?: Record<string, unknown>;
};

type CollectedPostData = {
  authorAvatarUrl: string | null;
  authorDisplayName: string | null;
  authorFollowersCount: number | null;
  authorHandle: string;
  authorId: string | null;
  contentType: string;
  hashtags: string[];
  inReplyToExternalId?: string;
  kind?: `${SourcePostKind}`;
  mediaUrls: string[];
  metrics: SourcePostMetrics;
  platform: string;
  publishedAt: Date | null;
  quotedExternalId?: string;
  raw: Record<string, unknown>;
  sourceUrl: string | null;
  text: string | null;
  thumbnailUrl: string | null;
  userId: string | null;
};

type PrismaDelegate<T> = {
  count: (args?: Record<string, unknown>) => Promise<number>;
  create: (args: Record<string, unknown>) => Promise<T>;
  findFirst: (args?: Record<string, unknown>) => Promise<T | null>;
  findMany: (args?: Record<string, unknown>) => Promise<T[]>;
  update: (args: Record<string, unknown>) => Promise<T>;
  upsert: (args: Record<string, unknown>) => Promise<T>;
};

type ListeningThemeAttributionRecord = {
  evidence: Array<{
    evidence: { id: string; sourcePostId?: string | null };
  }>;
  id: string;
};

type PrismaWithSourcePosts = Omit<
  PrismaService,
  'credential' | 'ingredient' | 'listeningTheme' | 'post' | 'sourcePost'
> & {
  credential: PrismaDelegate<{
    id: string;
    platform: string;
  }>;
  ingredient: PrismaDelegate<{
    id: string;
  }>;
  post: PrismaDelegate<{
    id: string;
    ingredientLinks: Array<{ ingredient: { id: string } }>;
    label?: string | null;
    status?: string | null;
  }>;
  listeningTheme: PrismaDelegate<ListeningThemeAttributionRecord>;
  sourcePost: PrismaDelegate<SourcePostDocument>;
};

export interface SourcePostListResult {
  docs: SourcePostDocument[];
  total: number;
  limit: number;
  page: number;
  pages: number;
}

export interface WeeklySourceCorpusResult {
  corpus: string;
  posts: SourcePostDocument[];
  count: number;
}

export interface SourcePostUpsertResult {
  posts: SourcePostDocument[];
  rejectedCount: number;
}

@Traced()
@Injectable()
export class SourcePostsService {
  constructor(
    private readonly prisma: PrismaService,
    readonly _logger: LoggerService,
    private readonly credentialsService: CredentialsService,
    private readonly outliersService: OutliersService,
    @Optional() private readonly remixOffers?: BreakoutRemixOfferService,
  ) {}

  private get db(): PrismaWithSourcePosts {
    return this.prisma as unknown as PrismaWithSourcePosts;
  }

  async listByBrand(
    context: { organizationId: string; brandId: string },
    query: {
      page?: number;
      limit?: number;
      platform?: string;
      search?: string;
      sourceId?: string;
      sourceType?: string;
      excludeSourceTypes?: readonly string[];
    } = {},
  ): Promise<SourcePostListResult> {
    const page = Math.max(1, query.page ?? 1);
    const limit = Math.min(100, Math.max(1, query.limit ?? 25));
    const where = this.buildScopedWhere(context, query);
    const window = { skip: (page - 1) * limit, take: limit };
    const { organizationId } = context;
    const replyFilter = {
      brandId: context.brandId,
      excludeSourceTypes: [...(query.excludeSourceTypes ?? [])],
      // The posts leave a deleted source out only when its type matters too.
      isLiveSourceOnly: Boolean(
        query.sourceType || query.excludeSourceTypes?.length,
      ),
      platform: query.platform,
      search: query.search,
      sourceIds: query.sourceId ? [query.sourceId] : undefined,
      sourceTypes: query.sourceType ? [query.sourceType] : undefined,
    };
    const [postTotal, replyTotal] = await Promise.all([
      this.db.sourcePost.count({ where: scopedWhere(organizationId, where) }),
      countCollectedReplies(this.prisma, organizationId, replyFilter),
    ]);
    // Replies are comments: a page holds the newest of both.
    const reads = mergedPageReads(window, postTotal, replyTotal);
    const [posts, replies] = await Promise.all([
      this.db.sourcePost.findMany({
        orderBy: FEED_ORDER,
        ...reads.first,
        where: scopedWhere(organizationId, where),
      }),
      findCollectedReplies(
        this.prisma,
        organizationId,
        replyFilter,
        reads.second,
      ),
    ]);
    const docs = mergeNewest(
      posts,
      replies as SourcePostDocument[],
      reads.merged,
    );
    const total = postTotal + replyTotal;

    return {
      docs,
      limit,
      page,
      pages: Math.max(1, Math.ceil(total / limit)),
      total,
    };
  }

  async findByExternalIdScoped(
    context: { organizationId: string; brandId: string },
    platform: string,
    externalId: string,
    excludedSourceTypes: readonly SocialSourceType[] = [],
  ): Promise<SourcePostDocument | null> {
    const post = await this.db.sourcePost.findFirst({
      where: scopedWhere(context.organizationId, {
        brandId: context.brandId,
        externalId,
        platform,
        ...(excludedSourceTypes.length > 0
          ? {
              source: {
                is: {
                  organizationId: context.organizationId,
                  brandId: context.brandId,
                  isDeleted: false,
                  sourceType: { notIn: [...excludedSourceTypes] },
                },
              },
            }
          : {}),
      }),
    });
    if (post) return post;
    const [reply] = await findCollectedReplies(
      this.prisma,
      context.organizationId,
      {
        brandId: context.brandId,
        excludeSourceTypes: [...excludedSourceTypes],
        externalId,
        isLiveSourceOnly: excludedSourceTypes.length > 0,
        platform,
      },
      { take: 1 },
    );
    return (reply as SourcePostDocument) ?? null;
  }

  async findOneScoped(
    id: string,
    context: { organizationId: string; brandId: string },
  ): Promise<SourcePostDocument> {
    const found = await findFeedItem(
      this.prisma,
      context.organizationId,
      id,
      context.brandId,
    );

    if (!found) {
      throw new NotFoundException({ message: 'Source post not found' });
    }
    assertPlatformAvailable(found.item.platform);

    return found.item as SourcePostDocument;
  }

  async upsertCollectedPosts(
    source: SourceRecord,
    posts: SourcePostCreateInput[],
    collection?: SourceCollectResult,
  ): Promise<SourcePostUpsertResult> {
    const accountSource = await this.prisma.socialSource.findFirst({
      where: {
        id: source.id,
        organizationId: source.organizationId,
        brandId: source.brandId,
        isDeleted: false,
      },
      select: { sourceType: true, credentialId: true },
    });
    if (!accountSource)
      throw new NotFoundException({ message: 'Source not found' });
    const isAccountSource = [
      SocialSourceType.ACCOUNT,
      SocialSourceType.OWN_ACCOUNT,
    ].includes(accountSource.sourceType as SocialSourceType);
    const account = {
      organizationId: source.organizationId,
      brandId: source.brandId,
      accountType: 'social_source' as const,
      accountId: source.id,
    };
    if (isAccountSource) await this.outliersService.authorize(account);
    const collected: SourcePostDocument[] = [];
    let rejectedCount = 0;

    const savedCopies = await this.readSavedPlaybackCopies(source, posts);
    const storedReplies = await findStoredReplyIds(
      this.prisma,
      source,
      source.platform,
      posts.flatMap(({ externalId }) =>
        typeof externalId === 'string' && externalId.trim()
          ? [externalId.trim()]
          : [],
      ),
    );

    for (const post of posts) {
      const externalId =
        typeof post.externalId === 'string' ? post.externalId.trim() : '';
      if (!externalId) {
        rejectedCount++;
        continue;
      }

      const postData = this.buildCollectedPostData(post, source);
      const savedCopy = savedCopies.get(externalId);
      if (savedCopy) {
        postData.raw = { ...postData.raw, ...savedCopy };
      }
      if (
        postData.kind === SourcePostKind.REPLY ||
        storedReplies.has(externalId)
      ) {
        const reply = await recordCollectedReply(this.prisma, {
          brandId: source.brandId,
          credentialId: accountSource.credentialId,
          isOwnAccount:
            accountSource.sourceType === SocialSourceType.OWN_ACCOUNT,
          organizationId: source.organizationId,
          post: { ...postData, externalId },
          sourceId: source.id,
        });
        if (reply) collected.push(reply as SourcePostDocument);
        continue;
      }
      // tenant-scope-ignore: sourceId is tenant-owned and globally unique; isDeleted is omitted so recollection finds a tombstoned post, which is reactivated below.
      const stored = await this.db.sourcePost.upsert({
        create: {
          ...postData,
          brandId: source.brandId,
          externalId,
          organizationId: source.organizationId,
          sourceId: source.id,
        },
        update: postData,
        where: {
          sourceId_externalId: {
            externalId,
            sourceId: source.id,
          },
        },
      });
      const saved = await reactivateCollectedRow(this.prisma, stored);
      if (
        accountSource.sourceType === SocialSourceType.OWN_ACCOUNT &&
        accountSource.credentialId &&
        collection?.breakoutAttempt &&
        isPlatform(source.platform)
      ) {
        const platform = source.platform;
        const credentialId = accountSource.credentialId;
        const attempt = collection.breakoutAttempt;
        const evidence = collection.posts.find(
          (item) => item.id === externalId,
        );
        if (evidence && attempt.provider === collection.provider) {
          const captured = await this.prisma.$transaction(
            async (tx) => {
              const prepared = await prepareNativeCollectedExposure(
                tx,
                {
                  organizationId: source.organizationId,
                  brandId: source.brandId,
                  credentialId,
                  platform,
                  postId: null,
                  nativeSourcePostId: saved.id,
                  externalId,
                },
                attempt,
                evidence,
              );
              return prepared
                ? captureAndDetectNativeSourceExposureObservation(tx, prepared)
                : null;
            },
            { maxWait: 10000, timeout: 60000 },
          );
          if (
            captured?.status === 'captured' ||
            captured?.status === 'replayed'
          )
            await this.offerNativeRemix(
              source,
              credentialId,
              platform,
              externalId,
            );
        }
      }
      collected.push(saved);
    }

    if (rejectedCount > 0) {
      this._logger.warn(
        'Rejected collected posts without stable external identifiers',
        { rejectedCount, sourceId: source.id },
      );
    }

    if (isAccountSource) await this.outliersService.refresh(account);
    return { posts: collected, rejectedCount };
  }

  /**
   * A native own-account outlier gets the same free remix offer as a post
   * published from Genfeed (#7708). Collection runs without an acting member,
   * so the offer goes to the member who connected the account. It only records
   * an activity: no spend, no publication. The offer dedups per detected
   * response, so a repeat collection of the same post notifies once.
   */
  private async offerNativeRemix(
    source: SourceRecord,
    credentialId: string,
    platform: Platform,
    externalId: string,
  ): Promise<void> {
    if (!this.remixOffers) return;
    try {
      const credential = await this.prisma.credential.findFirst({
        select: { userId: true },
        where: scopedWhere(source.organizationId, {
          brandId: source.brandId,
          id: credentialId,
        }),
      });
      if (!credential?.userId) return;
      await this.remixOffers.offerAfterCommit(
        { organizationId: source.organizationId, userId: credential.userId },
        {
          brandId: source.brandId,
          credentialId,
          externalId,
          organizationId: source.organizationId,
          platform,
        },
      );
    } catch (error: unknown) {
      this._logger.warn('Native breakout remix offer was not recorded', {
        error: error instanceof Error ? error.message : String(error),
        organizationId: source.organizationId,
      });
    }
  }

  /**
   * A recollection replaces a post's `raw`, which also holds the saved playback
   * copy of a TikTok or Instagram clip. Read the live ones first so the upsert
   * can put them back; otherwise the stored clip loses the row that expires it.
   */
  private async readSavedPlaybackCopies(
    source: SourceRecord,
    posts: SourcePostCreateInput[],
  ): Promise<Map<string, TrendPlaybackFields>> {
    const externalIds = posts
      .map((post) =>
        typeof post.externalId === 'string' ? post.externalId.trim() : '',
      )
      .filter(Boolean);
    if (externalIds.length === 0) {
      return new Map();
    }
    // tenant-scope-ignore: scoped by organization, brand and source; isDeleted is omitted so recollection of a tombstoned post keeps its copy.
    const rows = await this.db.sourcePost.findMany({
      select: { externalId: true, raw: true },
      where: {
        brandId: source.brandId,
        externalId: { in: externalIds },
        organizationId: source.organizationId,
        sourceId: source.id,
      },
    });
    const copies = new Map<string, TrendPlaybackFields>();
    for (const row of rows) {
      const fields = readPlaybackFields(row.raw);
      if (fields) {
        copies.set(row.externalId, fields);
      }
    }
    return copies;
  }

  private buildCollectedPostData(
    post: SourcePostCreateInput,
    source: SourceRecord,
  ): CollectedPostData {
    return {
      ...toSourcePostColumns({
        platform: source.platform,
        raw: post.raw,
        text: post.text,
      }),
      authorAvatarUrl: post.authorAvatarUrl ?? source.avatarUrl ?? null,
      authorDisplayName: post.authorDisplayName ?? source.displayName ?? null,
      authorFollowersCount:
        post.authorFollowersCount ?? source.followersCount ?? null,
      authorHandle: post.authorHandle ?? source.handle,
      authorId: post.authorId ?? null,
      contentType: post.contentType,
      hashtags: post.hashtags ?? [],
      mediaUrls: post.mediaUrls ?? [],
      metrics: post.metrics ?? {},
      platform: source.platform,
      publishedAt: post.publishedAt ?? null,
      raw: post.raw ?? {},
      sourceUrl: post.sourceUrl ?? null,
      text: post.text ?? null,
      thumbnailUrl: post.thumbnailUrl ?? null,
      userId: post.userId ?? source.userId ?? null,
    };
  }

  async getWeeklyCorpus(
    organizationId: string,
    brandId: string,
    days = 7,
    limit = 50,
    filter: { sourceIds?: string[]; sourceTypes?: string[] } = {},
  ): Promise<WeeklySourceCorpusResult> {
    const since = new Date(Date.now() - days * 24 * 60 * 60 * 1000);
    const sourceIds = filter.sourceIds?.filter(Boolean) ?? [];
    const sourceTypes = filter.sourceTypes?.filter(Boolean) ?? [];
    const take = Math.min(100, Math.max(1, limit));
    const [collected, replies] = await Promise.all([
      this.db.sourcePost.findMany({
        orderBy: FEED_ORDER,
        take: take,
        where: scopedWhere(organizationId, {
          brandId,
          ...hiddenYoutubeWhere('youtube'),
          ...NOT_REPLACED,
          ...(sourceIds.length > 0 ? { sourceId: { in: sourceIds } } : {}),
          ...(sourceTypes.length > 0
            ? { source: { is: { sourceType: { in: sourceTypes } } } }
            : {}),
          OR: [
            { publishedAt: { gte: since } },
            { publishedAt: null, collectedAt: { gte: since } },
          ],
        }),
      }),
      findCollectedReplies(
        this.prisma,
        organizationId,
        {
          brandId,
          since,
          sourceIds: sourceIds.length > 0 ? sourceIds : undefined,
          sourceTypes: sourceTypes.length > 0 ? sourceTypes : undefined,
        },
        { take },
      ),
    ]);
    const posts = mergeNewest(collected, replies as SourcePostDocument[], {
      take,
    });

    const corpus = posts
      .map((post, index) => formatCorpusPost(post, index + 1))
      .join('\n\n');

    return {
      corpus:
        corpus ||
        `No followed source posts were collected for this brand in the last ${days} days.`,
      count: posts.length,
      posts,
    };
  }

  /**
   * Recent post counts per followed source, keyed by `SocialSource.id`, over
   * the same window `getWeeklyCorpus` reads. Powers the cold-start seed
   * preview so a caller can see how much material each source would add
   * before choosing it.
   */
  async countRecentPostsBySource(
    organizationId: string,
    brandId: string,
    days: number,
  ): Promise<Record<string, number>> {
    const since = new Date(Date.now() - days * 24 * 60 * 60 * 1000);
    const grouped = await this.prisma.sourcePost.groupBy({
      _count: { _all: true },
      by: ['sourceId'],
      where: scopedWhere(organizationId, {
        brandId,
        ...NOT_REPLACED,
        OR: [
          { publishedAt: { gte: since } },
          { publishedAt: null, collectedAt: { gte: since } },
        ],
      }),
    });
    const counts = Object.fromEntries(
      grouped.map((row) => [row.sourceId, row._count._all]),
    );
    const replies = await countCollectedRepliesBySource(
      this.prisma,
      organizationId,
      { brandId, since },
    );
    for (const [sourceId, count] of Object.entries(replies))
      counts[sourceId] = (counts[sourceId] ?? 0) + count;
    return counts;
  }

  async createDraftFromPost(
    id: string,
    context: { organizationId: string; brandId: string; userId: string },
    input: SourcePostDraftActionInput = {},
  ): Promise<SourcePostDraftActionResult> {
    const sourcePost = await this.findOneScoped(id, context);
    const attribution = await this.resolveListeningAttribution(
      id,
      input,
      context,
    );
    const platform = normalizeCredentialPlatform(sourcePost.platform);
    const credential = await this.credentialsService.resolveBrandAccount({
      brandId: context.brandId,
      credentialId: input.credentialId,
      organizationId: context.organizationId,
      platform,
    });

    if (!credential?.id) {
      throw new BadRequestException(
        `No connected ${sourcePost.platform} credential found for this brand`,
      );
    }

    const actionType = input.actionType ?? SourcePostActionType.DRAFT;
    const description = input.text?.trim() || buildDraftDescription(sourcePost);
    const targetIdempotencyKey = attribution
      ? buildAttributionIdempotencyKey(id, actionType, attribution)
      : null;
    const data = {
      brandId: context.brandId,
      category: 'TEXT',
      credentialId: credential.id,
      description,
      label: buildDraftLabel(actionType, sourcePost),
      ...(attribution && {
        listeningEvidenceIds: attribution.listeningEvidenceIds,
        listeningThemeId: attribution.listeningThemeId,
        listeningTopicId: attribution.listeningTopicId,
        targetIdempotencyKey,
      }),
      organizationId: context.organizationId,
      platform,
      quoteTweetId:
        sourcePost.platform === SocialSourcePlatform.TWITTER &&
        actionType === SourcePostActionType.QUOTE
          ? sourcePost.externalId
          : null,
      source: 'source-post',
      // Listening evidence names the item by the id the caller has.
      sourceActionId: id,
      targetExecutionState: TargetExecutionState.DRAFT,
      userId: context.userId,
      visibility: PostVisibility.PUBLIC,
    };
    if (attribution) {
      // tenant-scope-ignore: organizationId is pinned by the compound idempotency key; isDeleted is omitted so the draft can reactivate a tombstone
      const post = await this.db.post.upsert({
        create: data,
        update: { isDeleted: false },
        where: {
          organizationId_targetIdempotencyKey: {
            organizationId: context.organizationId,
            targetIdempotencyKey,
          },
        },
      });
      return { draftId: post.id, post };
    }

    const post = await this.db.post.create({ data });
    return { draftId: post.id, post };
  }

  private async resolveListeningAttribution(
    sourcePostId: string,
    input: SourcePostDraftActionInput,
    context: { organizationId: string; brandId: string },
  ): Promise<ListeningPostAttributionInput | null> {
    const hasAttribution = Boolean(
      input.listeningTopicId ||
        input.listeningThemeId ||
        input.listeningEvidenceIds,
    );
    if (!hasAttribution) {
      return null;
    }

    const listeningTopicId = input.listeningTopicId?.trim();
    const listeningThemeId = input.listeningThemeId?.trim();
    const listeningEvidenceIds = [
      ...new Set(
        (input.listeningEvidenceIds ?? [])
          .map((evidenceId) => evidenceId.trim())
          .filter(Boolean),
      ),
    ].sort();
    if (
      !listeningTopicId ||
      !listeningThemeId ||
      listeningEvidenceIds.length === 0 ||
      listeningEvidenceIds.length > MAX_LISTENING_ATTRIBUTION_EVIDENCE_IDS
    ) {
      throw new BadRequestException(
        'Listening attribution requires a topic, theme, and bounded evidence set',
      );
    }

    const theme = await this.db.listeningTheme.findFirst({
      include: {
        evidence: {
          include: {
            evidence: { select: { id: true, sourcePostId: true } },
          },
          where: {
            evidence: {
              brandId: context.brandId,
              id: { in: listeningEvidenceIds },
              isDeleted: false,
              organizationId: context.organizationId,
              topicId: listeningTopicId,
            },
          },
        },
      },
      where: scopedWhere(context.organizationId, {
        brandId: context.brandId,
        id: listeningThemeId,
        topic: {
          is: {
            brandId: context.brandId,
            isDeleted: false,
            organizationId: context.organizationId,
          },
        },
        topicId: listeningTopicId,
      }),
    });
    const representedEvidenceIds = new Set(
      theme?.evidence.map(({ evidence }) => evidence.id) ?? [],
    );
    const representsSourcePost = theme?.evidence.some(
      ({ evidence }) => evidence.sourcePostId === sourcePostId,
    );
    if (
      !theme ||
      representedEvidenceIds.size !== listeningEvidenceIds.length ||
      listeningEvidenceIds.some(
        (evidenceId) => !representedEvidenceIds.has(evidenceId),
      ) ||
      !representsSourcePost
    ) {
      throw new BadRequestException(
        'Listening attribution evidence is unavailable',
      );
    }

    return {
      listeningEvidenceIds,
      listeningThemeId,
      listeningTopicId,
    };
  }

  async attachIngredientToPost(
    postId: string,
    ingredientId: string,
    context: { organizationId: string; brandId: string },
  ) {
    const [post, ingredient] = await Promise.all([
      this.db.post.findFirst({
        include: {
          ingredientLinks: orderedPostIngredientLinks({ select: { id: true } }),
        },
        where: scopedWhere(context.organizationId, {
          brandId: context.brandId,
          id: postId,
        }),
      }),
      this.db.ingredient.findFirst({
        select: { id: true },
        where: scopedWhere(context.organizationId, {
          brandId: context.brandId,
          id: ingredientId,
        }),
      }),
    ]);

    if (!post) {
      throw new NotFoundException({
        message: 'Post draft not found for image attachment',
      });
    }

    if (!ingredient) {
      throw new NotFoundException({
        message: 'Image ingredient not found for post attachment',
      });
    }

    // The new image joins the end of the slides already attached.
    const ingredientIds = new Set([
      ...post.ingredientLinks.map((link) => link.ingredient.id),
      ingredientId,
    ]);
    await this.db.post.update({
      data: {
        category: 'IMAGE',
        ingredientLinks: replacePostIngredientLinks(Array.from(ingredientIds)),
      },
      where: scopedWhere(context.organizationId, {
        brandId: context.brandId,
        id: postId,
      }),
    });

    // The action returns ids only; the post row stays server-side.
    return { ingredientId, postId };
  }

  private buildScopedWhere(
    context: { organizationId: string; brandId: string },
    query: {
      platform?: string;
      search?: string;
      sourceId?: string;
      sourceType?: string;
      excludeSourceTypes?: readonly string[];
    },
  ) {
    const where: Record<string, unknown> = scopedWhere(context.organizationId, {
      brandId: context.brandId,
      ...hiddenYoutubeWhere('youtube'),
      ...NOT_REPLACED,
    });

    if (query.platform) {
      assertPlatformAvailable(query.platform);
      where.platform = query.platform;
    }

    if (query.sourceId) {
      where.sourceId = query.sourceId;
    }

    // Applied before take/skip so followed-account posts cannot fill the page.
    const excludedSourceTypes = query.excludeSourceTypes ?? [];
    if (query.sourceType || excludedSourceTypes.length > 0) {
      where.source = {
        brandId: context.brandId,
        isDeleted: false,
        organizationId: context.organizationId,
        sourceType:
          excludedSourceTypes.length > 0
            ? {
                ...(query.sourceType ? { equals: query.sourceType } : {}),
                notIn: [...excludedSourceTypes],
              }
            : query.sourceType,
      };
    }

    const search = query.search?.trim();
    if (search) {
      where.OR = [
        { text: { contains: search, mode: 'insensitive' } },
        { authorHandle: { contains: search, mode: 'insensitive' } },
        { authorDisplayName: { contains: search, mode: 'insensitive' } },
      ];
    }

    return where;
  }
}

function buildAttributionIdempotencyKey(
  sourcePostId: string,
  actionType: SourcePostDraftActionInput['actionType'],
  attribution: ListeningPostAttributionInput,
): string {
  const digest = createHash('sha256')
    .update(
      [
        sourcePostId,
        actionType ?? SourcePostActionType.DRAFT,
        attribution.listeningTopicId,
        attribution.listeningThemeId,
        ...attribution.listeningEvidenceIds,
      ].join(':'),
    )
    .digest('hex');
  return `listening-response:${digest}`;
}

function normalizeCredentialPlatform(platform: string): CredentialPlatform {
  switch (platform) {
    case SocialSourcePlatform.INSTAGRAM:
      return CredentialPlatform.INSTAGRAM;
    case SocialSourcePlatform.TIKTOK:
      return CredentialPlatform.TIKTOK;
    case SocialSourcePlatform.YOUTUBE:
      return CredentialPlatform.YOUTUBE;
    case SocialSourcePlatform.LINKEDIN:
      return CredentialPlatform.LINKEDIN;
    case SocialSourcePlatform.THREADS:
      return CredentialPlatform.THREADS;
    default:
      return CredentialPlatform.TWITTER;
  }
}

function buildDraftDescription(sourcePost: SourcePostDocument): string {
  const sourceText = sourcePost.text?.trim() || 'this source post';
  if (sourcePost.platform === SocialSourcePlatform.TWITTER) {
    return `Draft a brand-fit response inspired by: ${sourceText}`;
  }
  return `Draft a brand-fit remix inspired by: ${sourceText}`;
}

function buildDraftLabel(
  actionType: SourcePostDraftActionInput['actionType'],
  sourcePost: SourcePostDocument,
): string {
  const prefix =
    actionType === SourcePostActionType.REPLY
      ? 'Reply'
      : actionType === SourcePostActionType.QUOTE
        ? 'Quote'
        : actionType === SourcePostActionType.REPOST
          ? 'Repost'
          : 'Source draft';
  const handle = sourcePost.authorHandle
    ? `@${sourcePost.authorHandle}`
    : sourcePost.platform;
  return `${prefix}: ${handle}`.slice(0, 120);
}
