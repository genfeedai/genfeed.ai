import { type CredentialDocument } from '@api/collections/credentials/schemas/credential.schema';
import { PostsService } from '@api/collections/posts/services/posts.service';
import { FacebookService } from '@api/services/integrations/facebook/services/facebook.service';
import { BasePublisherService } from '@api/services/integrations/publishers/base-publisher.service';
import type {
  MediaInfo,
  PostValidationResult,
  PublishContext,
  PublishResult,
  ThreadChild,
} from '@api/services/integrations/publishers/interfaces/publisher.interface';
import {
  throwAsPublishError,
  withErrorKind,
} from '@api/services/integrations/publishers/publish-error.util';
import { verifyMediaPublish } from '@api/services/integrations/publishers/publisher-media-verification.util';
import { verifyProviderPublish } from '@api/services/integrations/publishers/publisher-verification.util';
import { mapMetaFailure } from '@api/services/integrations/publishers/social-publish-error.mappers';
import {
  CredentialPlatform,
  PostCategory,
  PublishErrorKind,
} from '@genfeedai/contracts';
import { ConfigService } from '@libs/config/config.service';
import { LoggerService } from '@libs/logger/logger.service';
import { Traced } from '@libs/tracing/traced';
import { CallerUtil } from '@libs/utils/caller/caller.util';
import { Injectable } from '@nestjs/common';

@Traced()
@Injectable()
export class FacebookPublisherService extends BasePublisherService {
  readonly platform = CredentialPlatform.FACEBOOK;
  readonly supportsTextOnly = true;
  readonly supportsImages = true;
  readonly supportsVideos = true;
  readonly supportsCarousel = false;
  readonly supportsThreads = true; // Supports TEXT children as first comments

  constructor(
    protected readonly configService: ConfigService,
    protected readonly logger: LoggerService,
    private readonly facebookService: FacebookService,
    private readonly postsService: PostsService,
  ) {
    super(configService, logger);
  }

  /**
   * Whether an earlier, unconfirmed publish landed on the Page.
   *
   * Matches the exact caption and media kind (photo, video or none) among the
   * Page's published feed items created since the attempt began. The Page is
   * the one the credential is connected to.
   */
  async verifyPublished(
    context: PublishContext,
    attemptStartedAt: Date,
  ): Promise<PublishResult | null> {
    const mediaShape = this.extractMediaShape(context.post);
    const pageId = context.credential.externalId;
    if (!pageId || mediaShape.isCarousel) {
      throw new Error(
        'Provider verification lacks exact Facebook page/media proof',
      );
    }
    const readPage = (cursor?: string) =>
      this.facebookService.listPublishVerificationPage(
        context.organizationId,
        context.brandId,
        context.credential.id,
        pageId,
        attemptStartedAt,
        cursor,
      );
    const text = this.sanitizeDescription(context.post.description);
    const found = mediaShape.hasIngredients
      ? await verifyMediaPublish(attemptStartedAt, readPage, {
          mediaCount: 1,
          mediaKind: mediaShape.isImagePost ? 'image' : 'video',
          text,
        })
      : await verifyProviderPublish(context, attemptStartedAt, readPage, {
          text,
        });
    return found
      ? this.createSuccessResult(
          found.id,
          this.platform,
          this.buildPostUrl(found.id, context.credential),
        )
      : null;
  }

  /**
   * A post without media is its text, so it needs some. A photo or video post
   * that lost its media is refused, not published as bare text.
   */
  override validatePost(
    context: PublishContext,
    mediaInfo: MediaInfo,
  ): PostValidationResult {
    if (!mediaInfo.hasIngredients) {
      if (context.post.category !== PostCategory.TEXT) {
        return {
          error: 'Facebook photo and video posts need their media attached',
          valid: false,
        };
      }
      if (!this.sanitizeDescription(context.post.description).trim()) {
        return { error: 'Facebook posts need text or media', valid: false };
      }
    }

    return super.validatePost(context, mediaInfo);
  }

  /**
   * Publish a post to Facebook
   */
  async publish(context: PublishContext): Promise<PublishResult> {
    const url = `${this.constructorName} ${CallerUtil.getCallerName()}`;
    const { post, credential, organizationId, brandId } = context;
    const mediaInfo = this.extractMediaInfo(post);

    this.logPublishAttempt(context, mediaInfo);

    // Validate
    const validation = this.validatePost(context, mediaInfo);
    if (!validation.valid) {
      return this.createFailedResult(
        this.platform,
        validation.error,
        validation.errorCode,
      );
    }

    try {
      // The account this post was scheduled for, already resolved by the
      // publish pipeline. Re-resolving it from brand + platform would hand the
      // post to a sibling account the moment the brand connects a second one.
      const fbCredential = credential;

      // A Facebook credential is connected to one Page; that Page is the
      // channel the post belongs to.
      const pageId = fbCredential?.externalId;

      if (!fbCredential?.accessToken || !pageId) {
        this.logger.error(`${url} Facebook credential or page ID not found`, {
          postId: context.postId,
        });
        return withErrorKind(
          this.createFailedResult(
            this.platform,
            'Facebook credential or page ID not found',
          ),
          PublishErrorKind.CHANNEL_DISCONNECTED,
        );
      }

      // Get page access token from user token
      const pagesResponse = await this.facebookService.getUserPages(
        organizationId,
        brandId,
        fbCredential.id,
      );
      const targetPage = pagesResponse.find((page) => page.id === pageId);

      if (!targetPage?.accessToken) {
        this.logger.error(`${url} Facebook page access token not found`, {
          postId: context.postId,
        });
        return withErrorKind(
          this.createFailedResult(
            this.platform,
            'Facebook page access token not found. Reconnect Facebook and choose the Page to post to.',
          ),
          PublishErrorKind.CHANNEL_DISCONNECTED,
        );
      }

      let externalId: string | null = null;

      // Sanitize HTML to plain text - Facebook doesn't support HTML markup
      const caption = this.sanitizeDescription(post.description);

      if (!mediaInfo.hasIngredients) {
        externalId = await this.facebookService.createTextPost(
          pageId,
          targetPage.accessToken,
          caption,
        );
      } else if (mediaInfo.isImagePost) {
        // Upload single image with caption
        externalId = await this.facebookService.uploadImage(
          pageId,
          targetPage.accessToken, // pageAccessToken
          mediaInfo.mediaUrls[0],
          caption,
        );
      } else {
        // Upload video (has built-in page handling)
        externalId = await this.facebookService.uploadVideo(
          pageId,
          targetPage.accessToken,
          mediaInfo.mediaUrls[0],
          post.label ?? '',
          caption,
        );
      }

      if (!externalId) {
        return withErrorKind(
          this.createFailedResult(this.platform, 'Failed to get external ID'),
          PublishErrorKind.OUTCOME_UNKNOWN,
        );
      }

      const postUrl = this.buildPostUrl(externalId, credential);
      return this.createSuccessResult(externalId, this.platform, postUrl);
    } catch (error: unknown) {
      this.logger.error(`${url} failed to publish`, {
        error: (error as Error)?.message,
        postId: context.postId,
      });
      throwAsPublishError(error, mapMetaFailure);
    }
  }

  /**
   * Build Facebook post URL
   */
  buildPostUrl(
    externalId: string,
    _credential: CredentialDocument,
    _externalShortcode?: string,
  ): string {
    return `https://www.facebook.com/${externalId}`;
  }

  /**
   * Publish TEXT children as comments on the Facebook post
   */
  async publishThreadChildren(
    context: PublishContext,
    children: ThreadChild[],
    parentExternalId: string,
  ): Promise<void> {
    const url = `${this.constructorName} ${CallerUtil.getCallerName()}`;
    const { organizationId, brandId } = context;
    return this.publishChildrenAsComments({
      children,
      context,
      logPrefix: url,
      parentExternalId,
      publishComment: (text, media) =>
        this.facebookService.postComment(
          organizationId,
          brandId,
          parentExternalId,
          text,
          context.credential.id,
          media ? { attachmentUrl: media.url } : {},
        ),
      updateChild: (childId, update) =>
        this.postsService.patch(childId, update),
    });
  }
}
