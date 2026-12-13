import { createHash } from 'node:crypto';
import { replacePostIngredientLinks } from '@api/collections/posts/services/post-ingredient-links.util';
import { recordExternalPublicationWrite } from '@api/collections/posts/services/post-publication-capture.write';
import { NotFoundException } from '@api/exceptions/not-found.exception';
import { scopedWhere } from '@api/index';
import { AgentSourceImportPendingError } from '@api/services/agent-source-ingest/agent-source-download.service';
import { AgentSourceIngestService } from '@api/services/agent-source-ingest/agent-source-ingest.service';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { SocialSourceType } from '@genfeedai/contracts';
import type { SourcePostSaveResult } from '@genfeedai/contracts/interfaces';
import type { ExtensionPublicationPlatform } from '@genfeedai/contracts/interfaces/content/extension-publication.interface';
import { IngredientCategory, PostCategory } from '@genfeedai/prisma';
import { Traced } from '@libs/tracing/traced';
import {
  BadRequestException,
  Injectable,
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

/** A video still being copied: safe to show, and worth retrying shortly. */
export class SourcePostMediaPendingError extends ServiceUnavailableException {}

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
  ) {}

  /**
   * The brand a source post belongs to, read inside the caller's organization,
   * so a caller without a brand in context can authorize it before saving.
   */
  async findBrandId(
    sourcePostId: string,
    organizationId: string,
  ): Promise<string | null> {
    const sourcePost = await this.prisma.sourcePost.findFirst({
      where: scopedWhere(organizationId, { id: sourcePostId }),
      select: { brandId: true },
    });
    return sourcePost?.brandId ?? null;
  }

  async saveAsPost(
    sourcePostId: string,
    context: { organizationId: string; brandId: string; userId: string },
  ): Promise<SourcePostSaveResult> {
    const sourcePost = await this.findOwnPost(sourcePostId, context);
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

    const ingredientIds = await this.copyMedia(sourcePost, context);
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
    await this.attachMedia(capture.postId, ingredientIds, context);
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
    if (!sourcePost)
      throw new NotFoundException({ message: 'Source post not found' });
    if (sourcePost.source.sourceType !== SocialSourceType.OWN_ACCOUNT)
      throw new BadRequestException(
        "Only your own accounts' posts can be saved as posts. Use Remix to make new content inspired by this one.",
      );
    return sourcePost;
  }

  private async copyMedia(
    sourcePost: { id: string; mediaUrls: string[]; text: string | null },
    context: { organizationId: string; brandId: string; userId: string },
  ): Promise<string[]> {
    const urls = sourcePost.mediaUrls
      .map((url) => url.trim())
      .filter(Boolean)
      .slice(0, MAX_MEDIA_PER_POST);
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
   * Gives a post its saved media unless it already has some: a post Genfeed
   * published, or one saved before, keeps its own.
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
    const [post, media] = await Promise.all([
      this.prisma.post.findFirst({
        where: { ...postWhere, ingredientLinks: { none: {} } },
        select: { id: true },
      }),
      this.prisma.ingredient.findMany({
        where: scopedWhere(context.organizationId, {
          brandId: context.brandId,
          id: { in: ingredientIds },
        }),
        select: { category: true },
      }),
    ]);
    if (!post) return;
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
