import { createHash } from 'node:crypto';
import { assertPlatformAvailable } from '@api/action-origin/youtube-app-only.policy';
import { replacePostIngredientLinks } from '@api/collections/posts/services/post-ingredient-links.util';
import { normalizeExtensionPublication } from '@api/collections/posts/services/post-publication-capture.util';
import {
  publicationIdentities,
  recordExternalPublicationWrite,
} from '@api/collections/posts/services/post-publication-capture.write';
import { findFeedItem } from '@api/collections/source-posts/services/collected-replies/collected-reply.read';
import { NotFoundException } from '@api/exceptions/not-found.exception';
import { scopedWhere } from '@api/index';
import { AgentSourceImportPendingError } from '@api/services/agent-source-ingest/agent-source-download.service';
import { AgentSourceIngestService } from '@api/services/agent-source-ingest/agent-source-ingest.service';
import { CacheService } from '@api/services/cache/cache.service';
import type { SourcePostMediaSet } from '@api/services/source-collector/source-collector.types';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { buildWriteCacheTags } from '@api/shared/services/base/base-cache-tags.util';
import { SocialSourceType, TargetExecutionState } from '@genfeedai/contracts';
import type { SourcePostSaveResult } from '@genfeedai/contracts/interfaces';
import type { ExtensionPublicationPlatform } from '@genfeedai/contracts/interfaces/content/extension-publication.interface';
import { classifySourcePostPublication } from '@genfeedai/helpers';
import {
  IngredientCategory,
  PostCategory,
  type Prisma,
} from '@genfeedai/prisma';
import { Traced } from '@libs/tracing/traced';
import {
  BadRequestException,
  Injectable,
  Optional,
  ServiceUnavailableException,
} from '@nestjs/common';

/** Platforms whose own-account sync stores downloadable media. */
const SAVABLE_PLATFORMS: ReadonlySet<ExtensionPublicationPlatform> = new Set([
  'instagram',
  'linkedin',
  'twitter',
  'youtube',
  'facebook',
]);

/** Instagram carousels are the largest multi-media posts (20 items). */
const MAX_MEDIA_PER_POST = 20;

const RETRY_HINT = 'Sync the account again, then save the post again.';

/**
 * Platforms whose sync must say how complete a post's media is before it can
 * be saved: an Instagram carousel synced without its items holds only a cover.
 */
const MEDIA_SET_REQUIRED_PLATFORMS: ReadonlySet<ExtensionPublicationPlatform> =
  new Set(['instagram']);

/** The media completeness the sync stored with the post, if it stored one. */
function readMediaSet(raw: Prisma.JsonValue): SourcePostMediaSet | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const mediaSet = raw.mediaSet;
  if (!mediaSet || typeof mediaSet !== 'object' || Array.isArray(mediaSet))
    return undefined;
  const { isComplete, itemCount } = mediaSet;
  if (
    typeof isComplete !== 'boolean' ||
    typeof itemCount !== 'number' ||
    !Number.isInteger(itemCount) ||
    itemCount < 0
  )
    return undefined;
  return { isComplete, itemCount };
}

/** A video still being copied: safe to show, and worth retrying shortly. */
export class SourcePostMediaPendingError extends ServiceUnavailableException {}

/** Replies are comments, not posts: the Library holds posts only. */
const REPLY_NOT_SAVABLE =
  "This is a reply to another post, and replies are comments, not posts, so it can't be saved to the Library. To reuse its words, start a new post with them.";

/**
 * Saves a post the brand's own connected account published as a Genfeed post:
 * its media is copied into the Library, so it survives the original post being
 * deleted, and the post can then be repurposed to other channels.
 *
 * Every step is idempotent: media lands on one ingredient per post and
 * position, and the post is matched by its permalink and provider id, so
 * saving twice, or saving a post Genfeed itself published, reuses what exists.
 */
@Traced()
@Injectable()
export class SourcePostLibraryService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly sourceIngest: AgentSourceIngestService,
    @Optional() private readonly cacheService?: CacheService,
  ) {}

  /**
   * The brand a source post belongs to, read inside the caller's organization,
   * so a caller without a brand in context can authorize it before saving.
   */
  async findBrandId(
    sourcePostId: string,
    organizationId: string,
  ): Promise<string | null> {
    const found = await findFeedItem(this.prisma, organizationId, sourcePostId);
    return found?.item.brandId || null;
  }

  /** Automatic collection must never undo a member's edits or deletion. */
  async resolveBreakoutPost(
    sourcePostId: string,
    context: { organizationId: string; brandId: string; userId: string },
  ): Promise<string | null> {
    const source = await this.findOwnPost(sourcePostId, context);
    if (classifySourcePostPublication(source) !== 'post') return null;
    const platform = source.platform as ExtensionPublicationPlatform;
    if (source.sourceUrl && SAVABLE_PLATFORMS.has(platform)) {
      const normalized = normalizeExtensionPublication({
        platform,
        publicationKind: 'post',
        externalId: source.externalId,
        url: source.sourceUrl,
      });
      const saved = await this.prisma.post.findFirst({
        where: scopedWhere(context.organizationId, {
          brandId: context.brandId,
          platform,
          isDeleted: undefined,
          OR: publicationIdentities(platform, normalized),
        }),
        orderBy: [{ isDeleted: 'asc' }, { createdAt: 'asc' }],
        select: { id: true, isDeleted: true, targetExecutionState: true },
      });
      if (saved)
        return saved.isDeleted ||
          saved.targetExecutionState !== TargetExecutionState.PUBLISHED
          ? null
          : saved.id;
    }
    return (await this.saveSource(source, context, true)).postId;
  }

  async saveAsPost(
    sourcePostId: string,
    context: { organizationId: string; brandId: string; userId: string },
  ): Promise<SourcePostSaveResult> {
    const sourcePost = await this.findOwnPost(sourcePostId, context);
    return this.saveSource(sourcePost, context, false);
  }

  private async saveSource(
    sourcePost: Awaited<ReturnType<SourcePostLibraryService['findOwnPost']>>,
    context: { organizationId: string; brandId: string; userId: string },
    automatic: boolean,
  ): Promise<SourcePostSaveResult> {
    const publication = classifySourcePostPublication(sourcePost);
    if (publication === 'reply')
      throw new BadRequestException(REPLY_NOT_SAVABLE);
    if (publication === 'thread_segment')
      throw new BadRequestException(
        "This is part of a thread, not a post on its own. Save the thread's first post instead.",
      );
    const platform = sourcePost.platform as ExtensionPublicationPlatform;
    if (platform === 'tiktok')
      throw new BadRequestException(
        "TikTok doesn't share the video file of synced posts, so this post can't be saved with its media. Upload the video to the Library instead.",
      );
    if (!SAVABLE_PLATFORMS.has(platform))
      throw new BadRequestException(
        `Posts from ${sourcePost.platform} can't be saved to the Library yet.`,
      );
    if (!sourcePost.sourceUrl)
      throw new BadRequestException(
        `This post has no link to the original. ${RETRY_HINT}`,
      );

    const mediaUrls = this.readCompleteMedia(sourcePost, platform);
    const ingredientIds = await this.copyMedia(
      { ...sourcePost, mediaUrls },
      context,
    );
    const capture = await recordExternalPublicationWrite(
      this.prisma,
      {
        brandId: context.brandId,
        platform,
        publicationKind: 'post',
        url: sourcePost.sourceUrl,
        externalId: sourcePost.externalId,
        description: sourcePost.text ?? '',
        publicationDate: (
          sourcePost.publishedAt ?? sourcePost.collectedAt
        ).toISOString(),
        ...(sourcePost.authorId || sourcePost.authorHandle
          ? {
              author: {
                ...(sourcePost.authorId
                  ? { externalId: sourcePost.authorId }
                  : {}),
                ...(sourcePost.authorHandle
                  ? { handle: sourcePost.authorHandle }
                  : {}),
              },
            }
          : {}),
      },
      context,
      { origin: 'source-post' },
    );
    if (!automatic || capture.created)
      await this.attachMedia(capture.postId, ingredientIds, context);
    // The post list caches per organization: without this a post saved here
    // (new, or one that just got its media) stays hidden behind a cached page.
    await this.cacheService?.invalidateByTags(
      buildWriteCacheTags('post', context.organizationId),
    );
    return {
      postId: capture.postId,
      ingredientIds,
      isCreated: capture.created,
    };
  }

  private async findOwnPost(
    sourcePostId: string,
    context: { organizationId: string; brandId: string },
  ) {
    const sourcePost = await this.prisma.sourcePost.findFirst({
      where: scopedWhere(context.organizationId, {
        brandId: context.brandId,
        id: sourcePostId,
        source: { isDeleted: false },
      }),
      include: { source: { select: { sourceType: true } } },
    });
    if (!sourcePost) {
      const found = await findFeedItem(
        this.prisma,
        context.organizationId,
        sourcePostId,
        context.brandId,
      );
      if (found?.isComment) throw new BadRequestException(REPLY_NOT_SAVABLE);
      throw new NotFoundException({ message: 'Source post not found' });
    }
    assertPlatformAvailable(sourcePost.platform);
    if (sourcePost.source.sourceType !== SocialSourceType.OWN_ACCOUNT)
      throw new BadRequestException(
        "Only your own accounts' posts can be saved as posts. Use Remix to make new content inspired by this one.",
      );
    return sourcePost;
  }

  /**
   * The post's media, refused unless the sync read all of it: saving the
   * cover of a ten-item carousel as if it were the post would lose the rest
   * silently. A post with no media at all (a text post) saves as text.
   *
   * The refusals name a way forward that works. Unknown completeness (a post
   * read from the public profile, or synced before completeness was stored)
   * clears with a sync through the account's Instagram connection. Items
   * Instagram withholds stay withheld on every sync, so that refusal points
   * to uploading the media instead of syncing again.
   */
  private readCompleteMedia(
    sourcePost: { mediaUrls: string[]; raw: Prisma.JsonValue },
    platform: ExtensionPublicationPlatform,
  ): string[] {
    const urls = sourcePost.mediaUrls.map((url) => url.trim()).filter(Boolean);
    const mediaSet = readMediaSet(sourcePost.raw);
    if (!mediaSet && MEDIA_SET_REQUIRED_PLATFORMS.has(platform))
      throw new BadRequestException(
        "Genfeed can't confirm it has every item of this post. Only a sync through the account's Instagram connection lists every item: check that the connection is active, sync the account, then save again.",
      );
    if (
      mediaSet &&
      (!mediaSet.isComplete || urls.length !== mediaSet.itemCount)
    )
      throw new BadRequestException(
        `${platform === 'instagram' ? 'Instagram' : 'The platform'} didn't share every item of this post, so saving it would leave some out. Upload the post's media to the Library and create the post from it instead.`,
      );
    if (urls.length > MAX_MEDIA_PER_POST)
      throw new BadRequestException(
        `This post has ${urls.length} media items; a post can be saved with at most ${MAX_MEDIA_PER_POST}.`,
      );
    return urls;
  }

  private async copyMedia(
    sourcePost: { id: string; mediaUrls: string[]; text: string | null },
    context: { organizationId: string; brandId: string; userId: string },
  ): Promise<string[]> {
    const urls = sourcePost.mediaUrls;
    const label = sourcePost.text?.trim().slice(0, 200) || 'Saved post media';
    const ingredientIds: string[] = [];
    for (const [position, url] of urls.entries()) {
      const digest = createHash('sha256')
        .update(
          JSON.stringify({
            organizationId: context.organizationId,
            brandId: context.brandId,
            sourcePostId: sourcePost.id,
            position,
          }),
        )
        .digest('hex');
      try {
        const { ingredientId } = await this.sourceIngest.importUrl(
          {
            url,
            ingredientId: `c${digest.slice(0, 48)}`,
            sourceActionId: `source-post:${digest}`,
            label,
            retryHint: RETRY_HINT,
          },
          context,
          () => this.findOwnPost(sourcePost.id, context).then(() => undefined),
        );
        ingredientIds.push(ingredientId);
      } catch (error) {
        if (error instanceof AgentSourceImportPendingError)
          throw new SourcePostMediaPendingError(
            'The video is still being copied to your Library. Save the post again in a minute.',
            { cause: error },
          );
        if (error instanceof BadRequestException)
          throw new BadRequestException(
            `Couldn't copy this post's media: its links may have expired. ${RETRY_HINT}`,
            { cause: error },
          );
        throw error;
      }
    }
    return ingredientIds;
  }

  /**
   * Gives a post its saved media unless it already has its own: a post Genfeed
   * published keeps its media. A post whose media all came from an earlier save
   * of this same source post (ids are per post and position, so an earlier
   * partial save is a prefix of this one) gets the full set.
   */
  private async attachMedia(
    postId: string,
    ingredientIds: string[],
    context: { organizationId: string; brandId: string },
  ): Promise<void> {
    if (ingredientIds.length === 0) return;
    const postWhere = scopedWhere(context.organizationId, {
      brandId: context.brandId,
      id: postId,
    });
    const savedIds = new Set(ingredientIds);
    const [post, media] = await Promise.all([
      this.prisma.post.findFirst({
        where: {
          ...postWhere,
          ingredientLinks: { every: { ingredientId: { in: ingredientIds } } },
        },
        select: { ingredientLinks: { select: { ingredientId: true } } },
      }),
      this.prisma.ingredient.findMany({
        where: scopedWhere(context.organizationId, {
          brandId: context.brandId,
          id: { in: ingredientIds },
        }),
        select: { category: true },
      }),
    ]);
    if (
      !post ||
      (post.ingredientLinks.length === savedIds.size &&
        post.ingredientLinks.every((link) => savedIds.has(link.ingredientId)))
    )
      return;
    await this.prisma.post.update({
      where: postWhere,
      data: {
        category: media.some(
          (item) => item.category === IngredientCategory.VIDEO,
        )
          ? PostCategory.VIDEO
          : PostCategory.IMAGE,
        ingredientLinks: replacePostIngredientLinks(ingredientIds),
      },
    });
  }
}
