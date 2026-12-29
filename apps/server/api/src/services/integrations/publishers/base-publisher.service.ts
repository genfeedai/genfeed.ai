import type { CredentialDocument } from '@api/collections/credentials/credential.types';
import type { ServerLogger } from '@api/server.dependencies';
import type {
  IPublisher,
  MediaInfo,
  MediaShape,
  PostValidationResult,
  PublishContext,
  PublisherPostInput,
  PublishResult,
  ThreadChild,
} from '@api/services/integrations/publishers/interfaces/publisher.interface';
import { htmlToText } from '@api/shared/utils/html-to-text/html-to-text.util';
import {
  CredentialPlatform,
  IngredientCategory,
  PostCategory,
  PublishErrorKind,
  TargetExecutionState,
} from '@genfeedai/contracts';
import {
  getCaptionCeiling,
  getChannelCapability,
  getChannelThreadChildCapability,
} from '@genfeedai/contracts/api-types/contracts';
import { measurePlatformText } from '@genfeedai/contracts/api-types/contracts/platform-text-length.contract';
import { isPublishError } from '@genfeedai/contracts/interfaces';
import { Traced } from '@libs/tracing/traced';
import { CallerUtil } from '@libs/utils/caller/caller.util';

type PublisherConfig = {
  ingredientsEndpoint: string;
  isAuthorizedMediaDeliveryEnabled?: boolean;
};

type CommentPublishResult = {
  commentId?: string | null;
};

type ThreadChildStatusUpdate = {
  externalId?: string;
  lastAttemptAt?: Date;
  publicationDate?: Date;
  retryCount?: number;
  targetExecutionState?: TargetExecutionState;
};

/** The sweep tries a refused comment about once a minute. */
const MAX_REFUSED_COMMENT_ATTEMPTS = 15;

/**
 * One media item a comment can carry. Comment APIs take a single attachment,
 * so publishers receive the first item the channel accepts rather than a list.
 */
export type ThreadChildCommentMedia = {
  kind: 'image' | 'video';
  url: string;
};

type PublishChildrenAsCommentsParams = {
  children: ThreadChild[];
  context: PublishContext;
  logPrefix: string;
  parentExternalId: string;
  publishComment: (
    text: string,
    media?: ThreadChildCommentMedia,
  ) => Promise<CommentPublishResult | null | undefined>;
  updateChild: (
    childId: string,
    update: ThreadChildStatusUpdate,
  ) => Promise<unknown>;
};

/**
 * Base class for platform publishers
 * Provides common functionality for all platform publishers
 */
export abstract class BasePublisherService implements IPublisher {
  protected readonly constructorName: string;

  abstract readonly platform: CredentialPlatform;
  abstract readonly supportsTextOnly: boolean;
  abstract readonly supportsImages: boolean;
  abstract readonly supportsVideos: boolean;
  abstract readonly supportsCarousel: boolean;
  abstract readonly supportsThreads: boolean;
  readonly supportsDocuments: boolean = false;

  constructor(
    protected readonly configService: PublisherConfig,
    protected readonly logger: ServerLogger,
  ) {
    this.constructorName = this.constructor.name;
  }

  protected getRecordId(value: unknown): string {
    if (
      value !== null &&
      typeof value === 'object' &&
      'id' in value &&
      (value as { id?: unknown }).id
    ) {
      const id = (value as { id?: unknown }).id;

      if (typeof id === 'string') {
        return id;
      }

      if (
        id !== null &&
        typeof id === 'object' &&
        'toString' in id &&
        typeof (id as { toString: () => string }).toString === 'function'
      ) {
        return (id as { toString: () => string }).toString();
      }
    }

    return String(value);
  }

  /**
   * Main publish method - to be implemented by each platform
   */
  abstract publish(context: PublishContext): Promise<PublishResult>;

  /**
   * Build platform-specific post URL
   */
  abstract buildPostUrl(
    externalId: string,
    credential: CredentialDocument,
    externalShortcode?: string,
  ): string;

  /**
   * Describe a post's media without its URLs. Verification uses this: it only
   * looks a publish up, so its context never carries signed media URLs.
   */
  protected extractMediaShape(post: PublisherPostInput): MediaShape {
    const ingredients = post.ingredients || [];
    const hasIngredients = ingredients && ingredients.length > 0;

    // Extract ingredient IDs from scalar IDs or populated records.
    const ingredientIds = ingredients.map((ingredient: unknown) =>
      this.getRecordId(ingredient),
    );

    const isCarousel = ingredientIds.length > 1;

    // A PDF from the Library is its own kind of post, never an image or video.
    const isDocumentPost = ingredients.some((ingredient) =>
      this.isDocumentIngredient(ingredient),
    );

    // Determine if this is an image post
    // TEXT posts with ingredients are treated as IMAGE posts
    const isImagePost =
      !isDocumentPost &&
      (post.category === PostCategory.IMAGE ||
        (post.category === PostCategory.TEXT && hasIngredients));

    return {
      hasIngredients,
      ingredientIds,
      isCarousel,
      isDocumentPost,
      isImagePost,
    };
  }

  /**
   * Extract media information from a post
   */
  protected extractMediaInfo(post: PublisherPostInput): MediaInfo {
    const ingredients = post.ingredients || [];
    const shape = this.extractMediaShape(post);

    const mediaUrls = ingredients.map((ingredient) =>
      this.requireAuthorizedMediaUrl(ingredient, !shape.isImagePost),
    );

    const altTexts = ingredients.map((ingredient) =>
      this.getAltText(ingredient),
    );

    return { ...shape, altTexts, mediaUrls };
  }

  protected isDocumentIngredient(ingredient: unknown): boolean {
    return (
      ingredient !== null &&
      typeof ingredient === 'object' &&
      'category' in ingredient &&
      String((ingredient as { category?: unknown }).category).toUpperCase() ===
        IngredientCategory.DOCUMENT
    );
  }

  private getAltText(ingredient: unknown): string | undefined {
    if (ingredient === null || typeof ingredient !== 'object') {
      return undefined;
    }
    const altText = (ingredient as { altText?: unknown }).altText;
    return typeof altText === 'string' && altText.trim()
      ? altText.trim()
      : undefined;
  }

  protected requireAuthorizedMediaUrl(
    ingredient: unknown,
    isVideo = false,
  ): string {
    if (!this.configService.isAuthorizedMediaDeliveryEnabled) {
      const folder = this.isDocumentIngredient(ingredient)
        ? 'documents'
        : isVideo
          ? 'videos'
          : 'images';
      return `${this.configService.ingredientsEndpoint}/${folder}/${this.getRecordId(ingredient)}`;
    }
    const mediaUrl =
      ingredient !== null &&
      typeof ingredient === 'object' &&
      'mediaUrl' in ingredient
        ? ingredient.mediaUrl
        : undefined;
    if (typeof mediaUrl !== 'string' || !mediaUrl.trim()) {
      throw new Error('Publisher media has no authorized execution URL');
    }
    const parsed = new URL(mediaUrl);
    if (!['http:', 'https:'].includes(parsed.protocol)) {
      throw new Error('Publisher media URL uses an unsupported protocol');
    }
    return mediaUrl;
  }

  /**
   * Validate post can be published on this platform
   * Override in subclasses for platform-specific validation
   */
  validatePost(
    context: PublishContext,
    mediaInfo: MediaInfo,
  ): PostValidationResult {
    const { post } = context;
    const url = `${this.constructorName} ${CallerUtil.getCallerName()}`;

    // Check text-only support
    if (post.category === PostCategory.TEXT && !mediaInfo.hasIngredients) {
      if (!this.supportsTextOnly) {
        this.logger.warn(`${url} text-only posts not supported`, {
          platform: this.platform,
          postId: post.id.toString(),
        });
        return {
          error: `${this.platform} does not support text-only posts`,
          valid: false,
        };
      }
    }

    if (mediaInfo.isImagePost && !this.supportsImages) {
      return {
        error: `${this.platform} does not support image posts`,
        valid: false,
      };
    }

    if (mediaInfo.isDocumentPost) {
      if (!this.supportsDocuments) {
        return {
          error: `${this.platform} does not support document posts`,
          valid: false,
        };
      }
      if (mediaInfo.ingredientIds.length > 1) {
        return {
          error: `${this.platform} document posts take one PDF and no other media`,
          valid: false,
        };
      }
      return this.validateCaptionLength(context);
    }

    // Check video support
    if (
      !mediaInfo.isImagePost &&
      mediaInfo.hasIngredients &&
      !this.supportsVideos
    ) {
      return {
        error: `${this.platform} does not support video posts`,
        valid: false,
      };
    }

    if (mediaInfo.isCarousel && !this.supportsCarousel) {
      return {
        error: `${this.platform} does not support carousel posts`,
        valid: false,
      };
    }

    return this.validateCaptionLength(context);
  }

  /**
   * Validate the image count of a photo carousel against the channel
   * capability catalog (the single source of truth for per-platform limits).
   * Runs before any provider call so an over-limit carousel fails here, not
   * halfway through creating provider containers. Platforms without catalog
   * image limits have no known limit and skip the check. Publishers call it
   * from their own `validatePost` (Instagram does); LinkedIn and Threads
   * keep their own limit messages.
   */
  protected validateCarouselImageCount(
    mediaInfo: MediaInfo,
  ): PostValidationResult | undefined {
    if (!mediaInfo.isCarousel || !mediaInfo.isImagePost) {
      return undefined;
    }

    const capability = getChannelCapability(this.platform);
    const images = capability?.media.images;
    if (!capability || !images) {
      return undefined;
    }

    const count = mediaInfo.ingredientIds.length;
    const min = Math.max(2, images.minItems);
    if (count >= min && count <= images.maxItems) {
      return undefined;
    }

    return {
      error: `${capability.label} carousels take ${min}-${images.maxItems} images`,
      errorCode: 'carousel_image_count',
      valid: false,
    };
  }

  /**
   * Validate the outgoing caption length against the channel capability
   * catalog. The catalog is the single source of truth for per-platform
   * limits; platforms without an entry have no known limit and skip the
   * check. Counts the sanitized text actually sent to the provider the way
   * the channel does (`measurePlatformText`: weighted on X, code points
   * elsewhere), matching the autopilot gate and account fan-out.
   */
  protected validateCaptionLength(
    context: PublishContext,
  ): PostValidationResult {
    const capability = getChannelCapability(this.platform);
    if (!capability) {
      return { valid: true };
    }

    const caption = this.sanitizeDescription(context.post.description);
    const captionLength = measurePlatformText(caption, this.platform);
    const { maxLength } = capability.caption;
    const ceiling = getCaptionCeiling(capability.caption);

    if (captionLength <= maxLength) {
      return { valid: true };
    }

    const url = `${this.constructorName} ${CallerUtil.getCallerName()}`;
    if (captionLength <= ceiling) {
      // Past the standard length but within what the channel can take for an
      // account with long posts (X Premium). The provider has the last word.
      this.logger.log(`${url} caption exceeds the standard length`, {
        captionLength,
        maxLength,
        platform: this.platform,
        postId: context.postId,
      });
      return { valid: true };
    }

    this.logger.warn(`${url} caption exceeds platform limit`, {
      captionLength,
      maxLength: ceiling,
      platform: this.platform,
      postId: context.postId,
    });

    return {
      error: `${capability.label} caption is ${captionLength} characters; the limit is ${ceiling} characters.`,
      errorCode: 'caption_too_long',
      valid: false,
    };
  }

  /**
   * Create a failed result
   */
  protected createFailedResult(
    platform: CredentialPlatform | string,
    error?: string,
    errorCode?: string,
    errorKind?: PublishErrorKind,
  ): PublishResult {
    return {
      error,
      errorCode,
      errorKind,
      externalId: null,
      platform,
      executionState: TargetExecutionState.FAILED,
      success: false,
      url: '',
    };
  }

  /**
   * Create a success result
   */
  protected createSuccessResult(
    externalId: string,
    platform: CredentialPlatform | string,
    url: string,
    externalShortcode?: string,
  ): PublishResult {
    return {
      externalId,
      externalShortcode,
      platform,
      executionState: TargetExecutionState.PUBLISHED,
      success: true,
      url,
    };
  }

  /**
   * Log publishing attempt
   */
  protected logPublishAttempt(
    context: PublishContext,
    mediaInfo: MediaInfo,
  ): void {
    const url = `${this.constructorName} ${CallerUtil.getCallerName()}`;
    this.logger.log(`${url} publishing to ${this.platform}`, {
      category: context.post.category,
      ingredientCount: mediaInfo.ingredientIds.length,
      isCarousel: mediaInfo.isCarousel,
      isImagePost: mediaInfo.isImagePost,
      postId: context.postId,
    });
  }

  /**
   * Sanitize description by converting HTML to plain text
   * Strips HTML tags and converts block elements to newlines
   * Use this for platforms that don't support HTML markup in captions
   */
  protected sanitizeDescription(
    description: string | null | undefined,
  ): string {
    return htmlToText(description);
  }

  /**
   * Resolve the media a comment can carry on this channel.
   *
   * The follow-up capability is narrower than the post-level one — a channel
   * that publishes video in a post may only accept an image on a comment — so
   * anything the channel cannot attach is dropped here and reported by the
   * caller rather than failing the comment.
   */
  protected resolveThreadChildMedia(
    child: ThreadChild,
  ): ThreadChildCommentMedia[] {
    const ingredientIds = (child.ingredients || [])
      .map((ingredient) => this.getRecordId(ingredient))
      .filter((id) => id.length > 0 && id !== 'undefined');

    if (ingredientIds.length === 0) {
      return [];
    }

    const isVideo =
      child.category === PostCategory.VIDEO ||
      child.category === PostCategory.REEL;
    const acceptedKinds = getChannelThreadChildCapability(
      this.platform,
    ).mediaKinds;

    if (!acceptedKinds.includes(isVideo ? 'video' : 'image')) {
      return [];
    }

    return (child.ingredients || []).map((ingredient) => ({
      kind: isVideo ? ('video' as const) : ('image' as const),
      url: this.requireAuthorizedMediaUrl(ingredient, isVideo),
    }));
  }

  /**
   * Nothing was posted, so the comments stay SCHEDULED. The counted attempt is
   * what makes the thread-comment sweep pick up one that had no delay.
   */
  @Traced()
  private async leaveCommentsForSweep(
    children: ThreadChild[],
    updateChild: PublishChildrenAsCommentsParams['updateChild'],
  ): Promise<void> {
    const lastAttemptAt = new Date();
    for (const child of children) {
      await updateChild(child.id.toString(), {
        lastAttemptAt,
        retryCount: (child.retryCount ?? 0) + 1,
      });
    }
  }

  @Traced()
  protected async publishChildrenAsComments({
    children,
    context,
    logPrefix,
    parentExternalId,
    publishComment,
    updateChild,
  }: PublishChildrenAsCommentsParams): Promise<void> {
    if (children.length === 0) {
      this.logger.log(`${logPrefix} no children to post as comments`, {
        parentExternalId,
        parentPostId: context.postId,
      });
      return;
    }

    const sortedChildren = [...children].sort(
      (a, b) => (a.order || 0) - (b.order || 0),
    );

    this.logger.log(`${logPrefix} posting ${sortedChildren.length} comments`, {
      childrenCount: sortedChildren.length,
      parentExternalId,
      parentPostId: context.postId,
    });

    for (const [index, child] of sortedChildren.entries()) {
      const childId = child.id.toString();
      const text = this.sanitizeDescription(child.description);
      const [media] = this.resolveThreadChildMedia(child);
      const hasIngredients = (child.ingredients || []).length > 0;

      if (hasIngredients && !media) {
        this.logger.warn(`${logPrefix} comment media dropped by channel`, {
          childPostId: childId,
          order: child.order,
          platform: this.platform,
        });
      }

      if (!text && !media) {
        this.logger.error(`${logPrefix} comment has no text and no media`, {
          childPostId: childId,
          order: child.order,
        });

        await updateChild(childId, {
          targetExecutionState: TargetExecutionState.FAILED,
        });
        continue;
      }

      try {
        const commentResult = await publishComment(text, media);

        if (commentResult?.commentId) {
          await updateChild(childId, {
            externalId: commentResult.commentId,
            publicationDate: new Date(),
            targetExecutionState: TargetExecutionState.PUBLISHED,
          });

          this.logger.log(`${logPrefix} posted comment`, {
            childPostId: childId,
            commentId: commentResult.commentId,
            order: child.order,
          });
        } else {
          this.logger.error(`${logPrefix} failed to post comment`, {
            childPostId: childId,
            order: child.order,
          });

          await updateChild(childId, {
            targetExecutionState: TargetExecutionState.FAILED,
          });
        }
      } catch (error: unknown) {
        const attempts = (child.retryCount ?? 0) + 1;
        if (
          isPublishError(error) &&
          error.kind === PublishErrorKind.RETRY_LATER &&
          attempts < MAX_REFUSED_COMMENT_ATTEMPTS
        ) {
          this.logger.warn(`${logPrefix} comment refused for now`, {
            attempts,
            childPostId: childId,
            error: error.message,
            order: child.order,
          });
          await this.leaveCommentsForSweep(
            sortedChildren.slice(index),
            updateChild,
          );
          return;
        }

        this.logger.error(`${logPrefix} error posting comment`, {
          childPostId: childId,
          error: (error as Error)?.message,
          order: child.order,
        });

        await updateChild(childId, {
          targetExecutionState: TargetExecutionState.FAILED,
        });
      }
    }

    this.logger.log(`${logPrefix} completed posting comments`, {
      childrenCount: sortedChildren.length,
      parentPostId: context.postId,
    });
  }
}
