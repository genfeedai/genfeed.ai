import {
  assertPlatformAvailable,
  hiddenYoutubeWhere,
} from '@api/action-origin/youtube-app-only.policy';
import type { CreateSocialSourceDto } from '@api/collections/social-sources/dto/create-social-source.dto';
import type { ImportSocialPostDto } from '@api/collections/social-sources/dto/import-social-post.dto';
import type { SocialSourcesQueryDto } from '@api/collections/social-sources/dto/social-sources-query.dto';
import type { UpdateSocialSourceDto } from '@api/collections/social-sources/dto/update-social-source.dto';
import type {
  SocialPostImportDocumentResult,
  SocialSourceBrandSyncDocumentResult,
  SocialSourceDocument,
  SocialSourceSyncDocumentResult,
} from '@api/collections/social-sources/schemas/social-source.schema';
import {
  buildProfileUrl,
  normalizeHandle,
  normalizePlatform,
  resolveSourceType,
  resolveXListId,
  toSocialSourcePlatform,
} from '@api/collections/social-sources/utils/social-source-handle.util';
import type { SourcePostDocument } from '@api/collections/source-posts/schemas/source-post.schema';
import { SourcePostsService } from '@api/collections/source-posts/services/source-posts.service';
import { NotFoundException } from '@api/exceptions/not-found.exception';
import type { RequestContext } from '@api/helpers/utils/auth/auth.util';
import { scopedWhere } from '@api/index';
import {
  isHandledSourceSyncRejection,
  SourceCollectionFailedException,
} from '@api/services/source-collector/source-collection-failed.exception';
import { SourceCollectorService } from '@api/services/source-collector/source-collector.service';
import type {
  CollectedSourcePost,
  SourceCollectContext,
  SourceCollectResult,
} from '@api/services/source-collector/source-collector.types';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import {
  buildXListUrl,
  isStreamerChannel,
  parseSocialPostUrl,
  SocialSourcePlatform,
  SocialSourceType,
  toPrismaCredentialPlatform,
} from '@genfeedai/contracts';
import type { SocialSourceValidationResult } from '@genfeedai/contracts/interfaces';
import { LoggerService } from '@libs/logger/logger.service';
import { Traced } from '@libs/tracing/traced';
import {
  BadRequestException,
  HttpStatus,
  Injectable,
  ServiceUnavailableException,
} from '@nestjs/common';

const UNAVAILABLE_POST_ERROR_PATTERN = /not found|deleted|private|incomplete/i;
const LEADING_AT_SIGN_PATTERN = /^@/;

/** How far back a scheduled own-account resync reaches. */
const SOCIAL_OWN_ACCOUNT_RESYNC_WINDOW_DAYS = 90;
/** Upper bound on posts pulled per scheduled own-account resync. */
const SOCIAL_OWN_ACCOUNT_RESYNC_LIMIT = 100;

export interface SocialSourcesFeedResult {
  sources: SocialSourceDocument[];
  posts: SourcePostDocument[];
  summary: {
    totalSources: number;
    activeSources: number;
    totalPosts: number;
    lastSyncedAt?: string | null;
  };
}

@Traced()
@Injectable()
export class SocialSourcesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly logger: LoggerService,
    private readonly sourcePostsService: SourcePostsService,
    private readonly sourceCollector: SourceCollectorService,
  ) {}

  async createScoped(
    dto: CreateSocialSourceDto,
    context: { organizationId: string; brandId: string; userId: string },
  ): Promise<SocialSourceDocument> {
    if (dto.sourceType === SocialSourceType.TIMELINE)
      throw new BadRequestException(
        'Connected timelines are managed through Following.',
      );
    await this.ensureBrandAccess(context.organizationId, context.brandId);

    const platform = normalizePlatform(dto.platform);
    assertPlatformAvailable(platform);
    const listId = resolveXListId(platform, dto.handle, dto.sourceType);
    const handle = listId ?? normalizeHandle(platform, dto.handle);
    const sourceType = listId
      ? SocialSourceType.LIST
      : resolveSourceType(platform, dto.sourceType);
    const isSearch = sourceType === SocialSourceType.SEARCH;
    await this.ensureCredentialAccess(dto.credentialId, context, platform);
    const source = await this.prisma.socialSource.create({
      data: {
        avatarUrl: dto.avatarUrl ?? null,
        bio: dto.bio ?? null,
        brandId: context.brandId,
        credentialId: dto.credentialId ?? null,
        displayName: isSearch ? handle : (dto.displayName ?? null),
        externalId: dto.externalId ?? null,
        followersCount: dto.followersCount ?? null,
        handle,
        isActive: dto.isActive ?? true,
        metadata: {},
        organizationId: context.organizationId,
        platform,
        profileUrl: listId
          ? buildXListUrl(listId)
          : isSearch
            ? buildProfileUrl(platform, handle)
            : (dto.profileUrl ?? buildProfileUrl(platform, handle)),
        sourceType,
        userId: context.userId,
      },
    });

    return source;
  }

  async findAllScoped(
    context: { organizationId: string; brandId: string },
    query: SocialSourcesQueryDto,
  ) {
    const page = Math.max(1, query.page ?? 1);
    const limit = Math.min(100, Math.max(1, query.limit ?? 25));
    const where = this.buildScopedWhere(context, query);
    const [docs, total] = await Promise.all([
      this.prisma.socialSource.findMany({
        orderBy: [{ createdAt: 'desc' }],
        skip: (page - 1) * limit,
        take: limit,
        where,
      }),
      this.prisma.socialSource.count({ where }),
    ]);

    return {
      docs,
      limit,
      page,
      pages: Math.max(1, Math.ceil(total / limit)),
      total,
    };
  }

  async getFeed(
    context: { organizationId: string; brandId: string },
    query: SocialSourcesQueryDto,
  ): Promise<SocialSourcesFeedResult> {
    const [sourcesResult, postsResult] = await Promise.all([
      this.findAllScoped(context, {
        ...query,
        limit: 100,
        page: 1,
      }),
      this.sourcePostsService.listByBrand(context, {
        // The brand's own posts are analytics and voice input, not signals to
        // discover; they must not fill the page ahead of followed accounts.
        excludeSourceTypes: [SocialSourceType.OWN_ACCOUNT],
        limit: query.postsLimit ?? 25,
        page: query.page,
        platform: query.platform,
        search: query.search,
        sourceId: query.sourceId,
      }),
    ]);
    const sources = sourcesResult.docs;
    const lastSyncedAt = sources
      .map((source) => source.lastSyncedAt)
      .filter((value): value is Date => value instanceof Date)
      .map((value) => new Date(value).toISOString())
      .sort()
      .at(-1);

    return {
      posts: postsResult.docs,
      sources,
      summary: {
        activeSources: sources.filter((source) => source.isActive).length,
        lastSyncedAt: lastSyncedAt ?? null,
        totalPosts: postsResult.total,
        totalSources: sourcesResult.total,
      },
    };
  }

  async findOneScoped(
    id: string,
    context: { organizationId: string; brandId: string },
  ): Promise<SocialSourceDocument> {
    const source = await this.prisma.socialSource.findFirst({
      where: scopedWhere(context.organizationId, {
        brandId: context.brandId,
        id,
      }),
    });

    if (!source) {
      throw new NotFoundException({ message: 'Social source not found' });
    }
    assertPlatformAvailable(source.platform);

    return source;
  }

  async updateScoped(
    id: string,
    dto: UpdateSocialSourceDto,
    context: { organizationId: string; brandId: string },
  ): Promise<SocialSourceDocument> {
    const existing = await this.findOneScoped(id, context);
    if (
      existing.sourceType === SocialSourceType.TIMELINE ||
      dto.sourceType === SocialSourceType.TIMELINE
    )
      throw new BadRequestException(
        'Connected timelines are managed through Following.',
      );
    if (changesFixedIdentity(existing, dto)) {
      throw new BadRequestException(
        'An X List or a keyword search cannot become another source. Remove it and follow the new one instead.',
      );
    }
    const platform = dto.platform
      ? normalizePlatform(dto.platform)
      : normalizePlatform(existing.platform);
    assertPlatformAvailable(platform);
    const handle = dto.handle
      ? normalizeHandle(platform, dto.handle)
      : undefined;

    const effectiveHandle = handle ?? existing.handle;
    if (dto.credentialId !== undefined || dto.platform !== undefined) {
      await this.ensureCredentialAccess(
        dto.credentialId ?? existing.credentialId ?? undefined,
        context,
        platform,
      );
    }
    const shouldRefreshProfileUrl =
      dto.profileUrl === undefined &&
      (dto.platform !== undefined || dto.handle !== undefined);

    return this.prisma.socialSource.update({
      data: {
        ...(dto.avatarUrl !== undefined && { avatarUrl: dto.avatarUrl }),
        ...(dto.bio !== undefined && { bio: dto.bio }),
        ...(dto.credentialId !== undefined && {
          credentialId: dto.credentialId,
        }),
        ...(dto.displayName !== undefined && { displayName: dto.displayName }),
        ...(dto.externalId !== undefined && { externalId: dto.externalId }),
        ...(dto.followersCount !== undefined && {
          followersCount: dto.followersCount,
        }),
        ...(handle !== undefined && { handle }),
        ...(dto.isActive !== undefined && { isActive: dto.isActive }),
        ...(dto.platform !== undefined && { platform }),
        ...(dto.profileUrl !== undefined
          ? { profileUrl: dto.profileUrl }
          : shouldRefreshProfileUrl
            ? { profileUrl: buildProfileUrl(platform, effectiveHandle) }
            : {}),
        ...(dto.sourceType !== undefined && { sourceType: dto.sourceType }),
      },
      where: scopedWhere(context.organizationId, {
        brandId: context.brandId,
        id,
      }),
    });
  }

  async removeScoped(
    id: string,
    context: { organizationId: string; brandId: string },
  ): Promise<SocialSourceDocument> {
    const source = await this.findOneScoped(id, context);
    if (source.sourceType === SocialSourceType.TIMELINE)
      throw new BadRequestException(
        'Disconnect the account to remove its connected timeline.',
      );
    return this.prisma.socialSource.update({
      data: { isActive: false, isDeleted: true },
      where: scopedWhere(context.organizationId, {
        brandId: context.brandId,
        id,
      }),
    });
  }

  async validateSource(
    platformInput: string,
    handleInput: string,
    context: Pick<RequestContext, 'organizationId' | 'brandId'>,
  ): Promise<SocialSourceValidationResult> {
    const platform = normalizePlatform(platformInput);
    assertPlatformAvailable(platform);
    const listId = resolveXListId(platform, handleInput);
    const handle = listId ?? normalizeHandle(platform, handleInput);
    try {
      await this.ensureBrandAccess(context.organizationId, context.brandId);
      if (listId) {
        const displayName = await this.sourceCollector.resolveListName(listId);
        return displayName
          ? {
              displayName,
              externalId: listId,
              handle: listId,
              platform,
              profileUrl: buildXListUrl(listId),
              sourceType: SocialSourceType.LIST,
              valid: true,
            }
          : { error: 'List not found, or it is private', valid: false };
      }
      if (platform === SocialSourcePlatform.THREADS) {
        // A phrase nobody used today is still worth following, so only a
        // refused search is invalid.
        await this.sourceCollector.collectSearch(handle, {
          brandId: context.brandId,
          limit: 1,
          organizationId: context.organizationId,
        });
        return {
          displayName: handle,
          handle,
          platform,
          profileUrl: buildProfileUrl(platform, handle),
          sourceType: SocialSourceType.SEARCH,
          valid: true,
        };
      }
      // Following validates with replies included so reply-heavy accounts still match.
      const collected = await this.sourceCollector.collectTimeline(
        platform,
        handle,
        {
          organizationId: context.organizationId,
          brandId: context.brandId,
          includeReplies: true,
          includeReposts: false,
          limit: 3,
        },
      );

      if (!collected.posts.length) {
        return {
          error: 'Source not found or has no recent posts',
          valid: false,
        };
      }

      const firstPost = collected.posts[0];
      return {
        avatarUrl: firstPost.authorAvatarUrl,
        displayName: firstPost.authorDisplayName,
        externalId: firstPost.authorId,
        followersCount: firstPost.authorFollowersCount,
        handle: firstPost.authorUsername || handle,
        platform,
        profileUrl: buildProfileUrl(
          platform,
          firstPost.authorUsername || handle,
        ),
        valid: true,
      };
    } catch (error: unknown) {
      const message =
        (error as Error)?.message ?? 'Failed to look up social source';
      this.logger.error('Social source validate failed', {
        error: message,
        handle,
        platform,
      });
      return { error: message, valid: false };
    }
  }

  async syncSource(
    id: string,
    context: { organizationId: string; brandId: string },
    options: { limit?: number } = {},
  ): Promise<SocialSourceSyncDocumentResult> {
    const source = await this.findOneScoped(id, context);
    if (source.sourceType === SocialSourceType.TIMELINE)
      throw new BadRequestException(
        'Use the connected timeline refresh endpoint for this source.',
      );
    if (source.sourceType === SocialSourceType.POST) {
      throw new BadRequestException(
        'Imported posts have no timeline sync — re-import the post URL to refresh its metrics',
      );
    }
    return this.syncResolvedSource(source, options);
  }

  /**
   * Backfill a connected account's existing posts into its own-account source.
   *
   * Unlike a routine sync this ignores `lastPostExternalId` so it walks the
   * whole `since` window, and it collects as the owning credential so the
   * official provider (not a scraper) serves the timeline.
   */
  async importHistory(
    source: SocialSourceDocument,
    options: { limit: number; since: Date },
  ): Promise<SocialSourceSyncDocumentResult> {
    if (source.sourceType !== SocialSourceType.OWN_ACCOUNT) {
      throw new BadRequestException(
        'History import is only available for the brand’s own connected accounts',
      );
    }
    if (!source.credentialId) {
      throw new BadRequestException(
        'History import requires the source to be linked to a connected account',
      );
    }
    return this.syncResolvedSource(source, {
      isHistoryImport: true,
      limit: options.limit,
      since: options.since,
    });
  }

  /**
   * Scheduled daily re-sync of a connected account's recent history so
   * imported metrics (views, likes, saves) keep maturing after the initial
   * import — metrics are otherwise captured once and never refreshed. Uses a
   * fixed, bounded window rather than the connect-time window so a
   * long-running resync never grows unbounded.
   */
  async resyncOwnAccount(
    source: SocialSourceDocument,
  ): Promise<SocialSourceSyncDocumentResult> {
    const since = new Date(
      Date.now() - SOCIAL_OWN_ACCOUNT_RESYNC_WINDOW_DAYS * 24 * 60 * 60 * 1000,
    );
    return this.importHistory(source, {
      limit: SOCIAL_OWN_ACCOUNT_RESYNC_LIMIT,
      since,
    });
  }

  /**
   * Import exactly one post by URL as a source item (issue #2660).
   *
   * The URL is parsed into `{ platform, postId }` — never fetched raw — then
   * the post is collected through the existing provider chain. Re-importing a
   * URL that already exists for this org/brand deduplicates onto the existing
   * item and refreshes its metrics snapshot.
   */
  async importPostScoped(
    dto: ImportSocialPostDto,
    context: { organizationId: string; brandId: string; userId: string },
  ): Promise<SocialPostImportDocumentResult> {
    const reference = parseSocialPostUrl(dto.url);
    if (!reference) {
      throw new BadRequestException(
        'URL is not a recognizable X, Instagram, or TikTok post link',
      );
    }

    assertPlatformAvailable(reference.platform);
    await this.ensureBrandAccess(context.organizationId, context.brandId);

    let collected: SourceCollectResult;
    try {
      collected = await this.sourceCollector.collectPost(reference, {
        brandId: context.brandId,
        organizationId: context.organizationId,
      });
    } catch (error: unknown) {
      if (error instanceof ServiceUnavailableException) throw error;
      const message = (error as Error)?.message ?? 'Failed to fetch post';
      this.logger.warn('Social post import fetch failed', {
        error: message,
        platform: reference.platform,
        postId: reference.postId,
      });
      if (
        error instanceof SourceCollectionFailedException &&
        error.getStatus() !== HttpStatus.NOT_FOUND
      ) {
        throw error;
      }
      if (UNAVAILABLE_POST_ERROR_PATTERN.test(message)) {
        throw new NotFoundException({
          message:
            'Post could not be resolved — it may be deleted, private, or the link is wrong',
        });
      }
      throw new BadRequestException(`Post import failed: ${message}`);
    }

    const collectedPost = collected.posts[0];
    if (!hasStableCollectedPostIdentifier(collectedPost)) {
      throw new BadRequestException(
        'Collected post is missing a stable external identifier',
      );
    }
    const externalId = collectedPost.id.trim();
    const existing = await this.sourcePostsService.findByExternalIdScoped(
      context,
      reference.platform,
      externalId,
      [SocialSourceType.TIMELINE],
    );

    // Timeline snapshots can remove their posts. URL imports must use a
    // durable non-timeline source, or create an inactive POST container.
    const existingSource = existing
      ? await this.prisma.socialSource.findFirst({
          where: scopedWhere(context.organizationId, {
            brandId: context.brandId,
            id: existing.sourceId,
            sourceType: { not: SocialSourceType.TIMELINE },
          }),
        })
      : null;
    const source =
      existingSource ??
      (await this.resolveImportContainer(reference, collectedPost, context));

    const normalized = normalizeCollectedPost(source, {
      ...collectedPost,
      id: externalId,
    });
    const { posts } = await this.sourcePostsService.upsertCollectedPosts(
      source,
      [{ ...normalized, sourceUrl: normalized.sourceUrl ?? reference.url }],
    );
    const [post] = posts;
    if (!post)
      throw new BadRequestException(
        'This reply was deleted in Messages, so it cannot be imported again.',
      );

    this.logger.log('Social post imported', {
      deduplicated: Boolean(existing),
      platform: reference.platform,
      postId: collectedPost.id,
      provider: collected.provider,
      sourceId: source.id,
    });

    return {
      deduplicated: Boolean(existing),
      post,
      source,
    };
  }

  /**
   * Find or create the per-author container source (`sourceType: post`) that
   * imported posts hang off. Containers are inactive so brand timeline sync
   * never picks them up.
   */
  private async resolveImportContainer(
    reference: NonNullable<ReturnType<typeof parseSocialPostUrl>>,
    collectedPost: CollectedSourcePost,
    context: { organizationId: string; brandId: string; userId: string },
  ): Promise<SocialSourceDocument> {
    const handle = (
      collectedPost.authorUsername ||
      reference.authorHandle ||
      'unknown'
    )
      .replace(LEADING_AT_SIGN_PATTERN, '')
      .toLowerCase();

    const existingContainer = await this.prisma.socialSource.findFirst({
      where: scopedWhere(context.organizationId, {
        brandId: context.brandId,
        handle,
        platform: reference.platform,
        sourceType: SocialSourceType.POST,
      }),
    });
    if (existingContainer) {
      return existingContainer;
    }

    return this.prisma.socialSource.create({
      data: {
        avatarUrl: collectedPost.authorAvatarUrl ?? null,
        bio: null,
        brandId: context.brandId,
        credentialId: null,
        displayName: collectedPost.authorDisplayName ?? null,
        externalId: collectedPost.authorId ?? null,
        followersCount: collectedPost.authorFollowersCount ?? null,
        handle,
        isActive: false,
        metadata: {},
        organizationId: context.organizationId,
        platform: reference.platform,
        profileUrl:
          handle === 'unknown'
            ? null
            : buildProfileUrl(reference.platform, handle),
        sourceType: SocialSourceType.POST,
        userId: context.userId,
      },
    });
  }

  async syncBrand(
    context: { organizationId: string; brandId: string },
    options: { limit?: number } = {},
  ): Promise<SocialSourceBrandSyncDocumentResult> {
    const sources = await this.prisma.socialSource.findMany({
      where: scopedWhere(context.organizationId, {
        brandId: context.brandId,
        isActive: true,
        ...hiddenYoutubeWhere('youtube'),
        sourceType: { not: SocialSourceType.TIMELINE },
      }),
    });

    const results: SocialSourceSyncDocumentResult[] = [];
    const failures: Array<{ error: string; sourceId: string }> = [];
    for (const source of sources) {
      try {
        results.push(await this.syncResolvedSource(source, options));
      } catch (error: unknown) {
        failures.push({
          error: (error as Error)?.message ?? 'Source sync failed',
          sourceId: source.id,
        });
      }
    }

    return {
      count: results.reduce((total, result) => total + result.count, 0),
      failures,
      results,
    };
  }

  private async syncResolvedSource(
    source: SocialSourceDocument,
    options: { isHistoryImport?: boolean; limit?: number; since?: Date },
  ): Promise<SocialSourceSyncDocumentResult> {
    try {
      await this.assertChannelAccess(source);
      // Following wants originals + replies; pure RTs stay out by default.
      // SourceCollector: brand OAuth → app bearer → Apify (per platform).
      // Own-account sources collect as their credential so the official
      // provider serves them; a history import walks the whole window
      // instead of stopping at the last seen post.
      const isList = source.sourceType === SocialSourceType.LIST;
      const isSearch = source.sourceType === SocialSourceType.SEARCH;
      const collectContext: SourceCollectContext = {
        ...(source.sourceType === SocialSourceType.OWN_ACCOUNT
          ? { captureBreakoutEvidence: true }
          : {}),
        brandId: source.brandId,
        credentialId: source.credentialId ?? undefined,
        includeReplies: true,
        includeReposts: false,
        limit: Math.min(
          options.isHistoryImport ? 500 : 100,
          Math.max(1, options.limit ?? 25),
        ),
        organizationId: source.organizationId,
        since: options.since,
        // Re-read recent uploads so a late breakout updates the same post.
        sinceId:
          options.isHistoryImport || isStreamerChannel(source)
            ? undefined
            : (source.lastPostExternalId ?? undefined),
      };
      const collected = isList
        ? await this.sourceCollector.collectList(source.handle, collectContext)
        : isSearch
          ? await this.sourceCollector.collectSearch(
              source.handle,
              collectContext,
            )
          : await this.sourceCollector.collectTimeline(
              normalizePlatform(source.platform),
              source.handle,
              collectContext,
            );
      this.logger.log('Social source collected', {
        count: collected.posts.length,
        provider: collected.provider,
        sourceId: source.id,
      });
      const normalizedPosts = collected.posts.map((item) =>
        normalizeCollectedPost(source, item),
      );
      const { posts, rejectedCount } = collected.breakoutAttempt
        ? await this.sourcePostsService.upsertCollectedPosts(
            source,
            normalizedPosts,
            collected,
          )
        : await this.sourcePostsService.upsertCollectedPosts(
            source,
            normalizedPosts,
          );
      const latestPost = posts[0];
      const rejectedPostMessage =
        rejectedCount > 0
          ? `Skipped ${rejectedCount} collected ${rejectedCount === 1 ? 'post' : 'posts'} without a stable external identifier`
          : null;
      const updatedSource = await this.prisma.socialSource.update({
        data: {
          // A list or a search is no account: its newest post's author says
          // nothing about the source, so its own name and link stay.
          ...(isList || isSearch
            ? {}
            : {
                avatarUrl: latestPost?.authorAvatarUrl ?? source.avatarUrl,
                displayName:
                  latestPost?.authorDisplayName ??
                  source.displayName ??
                  source.handle,
                externalId: latestPost?.authorId ?? source.externalId,
                followersCount:
                  latestPost?.authorFollowersCount ?? source.followersCount,
                profileUrl: buildProfileUrl(
                  source.platform,
                  latestPost?.authorHandle || source.handle,
                ),
              }),
          lastPostExternalId:
            latestPost?.externalId ?? source.lastPostExternalId,
          lastSyncError:
            rejectedPostMessage ??
            (posts.length === 0
              ? 'Sync completed but no posts were collected'
              : null),
          lastSyncStatus: posts.length === 0 ? 'empty' : 'success',
          lastSyncedAt: new Date(),
        },
        where: scopedWhere(source.organizationId, {
          brandId: source.brandId,
          id: source.id,
        }),
      });

      return {
        count: posts.length,
        posts,
        provider: collected.provider,
        rejectedCount,
        source: updatedSource,
      };
    } catch (error: unknown) {
      const message = (error as Error)?.message ?? 'Failed to sync source';
      // Provider rejections are expected states (reconnect, quota, private
      // handle); the source keeps its last collected posts either way.
      const log = isHandledSourceSyncRejection(error)
        ? this.logger.warn
        : this.logger.error;
      log.call(this.logger, 'Failed to sync social source', {
        error: message,
        sourceId: source.id,
      });
      await this.prisma.socialSource.update({
        data: {
          lastSyncError: message,
          lastSyncStatus: 'failed',
          lastSyncedAt: new Date(),
        },
        where: scopedWhere(source.organizationId, {
          brandId: source.brandId,
          id: source.id,
        }),
      });
      throw error;
    }
  }

  /**
   * A dated login lost its YouTube access. The collector would fall back to a
   * public read of the channel, so the brand's own source is not read at all.
   */
  private async assertChannelAccess(
    source: SocialSourceDocument,
  ): Promise<void> {
    if (
      source.sourceType !== SocialSourceType.OWN_ACCOUNT ||
      !source.credentialId
    )
      return;
    const ended = await this.prisma.credential.findFirst({
      select: { id: true },
      where: scopedWhere(source.organizationId, {
        dataDeletionDueAt: { not: null },
        id: source.credentialId,
        // Disconnecting in the app also deletes the login.
        isDeleted: undefined,
      }),
    });
    if (ended)
      throw new BadRequestException(
        'Genfeed no longer has access to this channel. Connect it again to read its posts.',
      );
  }

  private async ensureBrandAccess(
    organizationId: string,
    brandId: string,
  ): Promise<void> {
    const brand = await this.prisma.brand.findFirst({
      where: scopedWhere(organizationId, { id: brandId }),
      select: { id: true },
    });
    if (!brand) {
      throw new BadRequestException(
        'Brand is not available in this organization',
      );
    }
  }

  private async ensureCredentialAccess(
    credentialId: string | undefined,
    context: { organizationId: string; brandId: string },
    platform: SocialSourcePlatform,
  ): Promise<void> {
    if (!credentialId) {
      return;
    }

    const credentialPlatform = toPrismaCredentialPlatform(platform);
    if (!credentialPlatform) {
      throw new BadRequestException(
        `Unsupported credential platform: ${platform}`,
      );
    }

    const credential = await this.prisma.credential.findFirst({
      where: scopedWhere(context.organizationId, {
        brandId: context.brandId,
        id: credentialId,
        platform: credentialPlatform,
      }),
      select: { id: true },
    });
    if (!credential) {
      throw new BadRequestException(
        'Credential is not available for this brand and platform',
      );
    }
  }

  private buildScopedWhere(
    context: { organizationId: string; brandId: string },
    query: Pick<
      SocialSourcesQueryDto,
      'isActive' | 'platform' | 'search' | 'sourceType'
    >,
  ) {
    const where: Record<string, unknown> = scopedWhere(context.organizationId, {
      brandId: context.brandId,
      ...hiddenYoutubeWhere('youtube'),
    });

    if (query.platform) {
      where.platform = normalizePlatform(query.platform);
      assertPlatformAvailable(query.platform);
    }

    if (query.sourceType) {
      where.sourceType = query.sourceType;
    }

    if (query.isActive !== undefined) {
      where.isActive = query.isActive;
    }

    const search = query.search?.trim();
    if (search) {
      where.OR = [
        { handle: { contains: search, mode: 'insensitive' } },
        { displayName: { contains: search, mode: 'insensitive' } },
      ];
    }

    return where;
  }
}

function normalizeCollectedPost(
  source: SocialSourceDocument,
  item: CollectedSourcePost,
) {
  return {
    authorAvatarUrl: item.authorAvatarUrl ?? null,
    authorDisplayName: item.authorDisplayName ?? null,
    authorFollowersCount: item.authorFollowersCount ?? null,
    authorHandle: item.authorUsername,
    authorId: item.authorId,
    brandId: source.brandId,
    contentType: item.contentType ?? 'post',
    externalId: item.id,
    hashtags: item.hashtags ?? [],
    mediaUrls: item.mediaUrls ?? [],
    metrics: item.metrics ?? {},
    organizationId: source.organizationId,
    platform: item.platform,
    publishedAt: item.createdAt ? new Date(item.createdAt) : null,
    raw: item as unknown as Record<string, unknown>,
    sourceId: source.id,
    sourceUrl: item.contentUrl ?? null,
    text: item.text,
    thumbnailUrl: item.thumbnailUrl ?? null,
    userId: source.userId,
  };
}

/**
 * A list is its id and a search is its phrase, so neither can be edited into
 * another source, and no account can be edited into one of them.
 */
function changesFixedIdentity(
  existing: SocialSourceDocument,
  dto: UpdateSocialSourceDto,
): boolean {
  if (isFixedIdentity(existing.sourceType)) {
    return (
      (dto.sourceType !== undefined &&
        dto.sourceType !== existing.sourceType) ||
      dto.handle !== undefined ||
      dto.platform !== undefined ||
      dto.profileUrl !== undefined
    );
  }
  return (
    isFixedIdentity(dto.sourceType) ||
    toSocialSourcePlatform(dto.platform) === SocialSourcePlatform.THREADS
  );
}

function isFixedIdentity(sourceType: string | null | undefined): boolean {
  return (
    sourceType === SocialSourceType.LIST ||
    sourceType === SocialSourceType.SEARCH
  );
}

function hasStableCollectedPostIdentifier(
  post: CollectedSourcePost | undefined,
): post is CollectedSourcePost {
  return typeof post?.id === 'string' && post.id.trim().length > 0;
}
