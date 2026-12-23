import { type CredentialDocument } from '@api/collections/credentials/schemas/credential.schema';
import { PostsService } from '@api/collections/posts/services/posts.service';
import {
  LinkedInService,
  resolveLinkedInVisibility,
} from '@api/services/integrations/linkedin/services/linkedin.service';
import { LINKEDIN_MULTI_IMAGE_LIMITS } from '@api/services/integrations/linkedin/services/linkedin-image-upload.util';
import { resolveLinkedInAppliedVisibility } from '@api/services/integrations/linkedin/utils/linkedin-applied-visibility.util';
import { BasePublisherService } from '@api/services/integrations/publishers/base-publisher.service';
import type {
  FollowUpPublishContext,
  MediaInfo,
  PostValidationResult,
  PublishContext,
  PublishResult,
  ThreadChild,
} from '@api/services/integrations/publishers/interfaces/publisher.interface';
import {
  type ProviderErrorMapper,
  throwAsPublishError,
  withErrorKind,
} from '@api/services/integrations/publishers/publish-error.util';
import { verifyProviderPublish } from '@api/services/integrations/publishers/publisher-verification.util';
import {
  CredentialPlatform,
  PostCategory,
  PublishErrorKind,
} from '@genfeedai/contracts';
import { PostFollowUpAction } from '@genfeedai/contracts/api-types/contracts';
import {
  getIntegrationProviderDefinition,
  type IntegrationProviderCapability,
  providerSupportsCapability,
} from '@genfeedai/integrations';
import { ConfigService } from '@libs/config/config.service';
import { LoggerService } from '@libs/logger/logger.service';
import { Traced } from '@libs/tracing/traced';
import { CallerUtil } from '@libs/utils/caller/caller.util';
import { Injectable } from '@nestjs/common';

const LINKEDIN_PROVIDER = getIntegrationProviderDefinition('linkedin');

function linkedInSupports(capability: IntegrationProviderCapability): boolean {
  return LINKEDIN_PROVIDER
    ? providerSupportsCapability(LINKEDIN_PROVIDER, capability)
    : false;
}

/**
 * LinkedIn returns a video post's URN while it still processes the video, and
 * answers 404 to a comment on it until then. No comment was created.
 */
const mapLinkedInCommentError: ProviderErrorMapper = ({ httpStatus }) =>
  httpStatus === 404 ? { kind: PublishErrorKind.RETRY_LATER } : null;

@Traced()
@Injectable()
export class LinkedInPublisherService extends BasePublisherService {
  readonly platform =
    LINKEDIN_PROVIDER?.platform ?? CredentialPlatform.LINKEDIN;
  readonly supportsTextOnly = linkedInSupports('publish_post');
  readonly supportsImages = linkedInSupports('publish_post');
  readonly supportsVideos = linkedInSupports('publish_post');
  readonly supportsCarousel = true; // Multi-image posts (2-20 images)
  override readonly supportsDocuments = true; // One PDF as swipeable pages
  readonly supportsThreads = linkedInSupports('publish_post'); // Supports TEXT children as first comments

  private getLinkedInPublishId(result: unknown): string | null {
    if (
      result &&
      typeof result === 'object' &&
      'id' in result &&
      typeof result.id === 'string'
    ) {
      return result.id;
    }

    return null;
  }

  constructor(
    protected readonly configService: ConfigService,
    protected readonly logger: LoggerService,
    private readonly linkedInService: LinkedInService,
    private readonly postsService: PostsService,
  ) {
    super(configService, logger);
  }

  /**
   * LinkedIn takes several images in one post, or a single video.
   */
  override validatePost(
    context: PublishContext,
    mediaInfo: MediaInfo,
  ): PostValidationResult {
    const baseValidation = super.validatePost(context, mediaInfo);
    if (!baseValidation.valid) {
      return baseValidation;
    }

    if (mediaInfo.isDocumentPost) {
      return { valid: true };
    }

    if (mediaInfo.isCarousel && !mediaInfo.isImagePost) {
      return {
        error: 'LinkedIn posts take a single video',
        valid: false,
      };
    }

    if (mediaInfo.ingredientIds.length > LINKEDIN_MULTI_IMAGE_LIMITS.max) {
      return {
        error: `LinkedIn multi-image posts support at most ${LINKEDIN_MULTI_IMAGE_LIMITS.max} images`,
        valid: false,
      };
    }

    return { valid: true };
  }

  /**
   * Publish a post to LinkedIn
   */
  async verifyPublished(
    context: PublishContext,
    attemptStartedAt: Date,
  ): Promise<PublishResult | null> {
    const found = await verifyProviderPublish(
      context,
      attemptStartedAt,
      (cursor) =>
        this.linkedInService.listPublishVerificationPage(
          context.organizationId,
          context.brandId,
          context.credential.id,
          context.credential.externalId,
          cursor,
        ),
      {
        text: this.sanitizeDescription(context.post.description),
        visibility: resolveLinkedInVisibility(context.settings),
      },
    );
    const externalId = found?.id;
    return externalId
      ? {
          ...this.createSuccessResult(
            externalId,
            this.platform,
            this.buildPostUrl(externalId, context.credential),
          ),
          visibility: resolveLinkedInAppliedVisibility(context.settings),
        }
      : null;
  }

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
      let externalId: string | null = null;

      // Sanitize HTML to plain text - LinkedIn doesn't support HTML markup
      const caption = this.sanitizeDescription(post.description);

      if (post.category === PostCategory.TEXT && !mediaInfo.hasIngredients) {
        const result = await this.linkedInService.createTextPost(
          organizationId,
          brandId,
          caption,
          context.settings,
          credential.id,
        );
        externalId = this.getLinkedInPublishId(result);
      } else if (mediaInfo.isDocumentPost) {
        const result = await this.linkedInService.uploadDocument(
          organizationId,
          brandId,
          { caption, title: post.label, url: mediaInfo.mediaUrls[0] },
          context.settings,
          credential.id,
          'publisher',
        );
        externalId = this.getLinkedInPublishId(result);
      } else if (mediaInfo.isImagePost && mediaInfo.isCarousel) {
        // Several images go out as one post, in slide order.
        const result = await this.linkedInService.uploadImages(
          organizationId,
          brandId,
          mediaInfo.mediaUrls,
          caption,
          context.settings,
          credential.id,
          'publisher',
        );
        externalId = this.getLinkedInPublishId(result);
      } else if (mediaInfo.isImagePost) {
        const result = await this.linkedInService.uploadImage(
          organizationId,
          brandId,
          mediaInfo.mediaUrls[0],
          caption,
          context.settings,
          credential.id,
          'publisher',
        );
        externalId = this.getLinkedInPublishId(result);
      } else {
        const result = await this.linkedInService.uploadVideo(
          organizationId,
          brandId,
          mediaInfo.mediaUrls[0],
          caption,
          context.settings,
          credential.id,
          'publisher',
        );
        externalId = this.getLinkedInPublishId(result);
      }

      if (!externalId) {
        return withErrorKind(
          this.createFailedResult(this.platform, 'Failed to get external ID'),
          PublishErrorKind.OUTCOME_UNKNOWN,
        );
      }

      const postUrl = this.buildPostUrl(externalId, credential);
      return {
        ...this.createSuccessResult(externalId, this.platform, postUrl),
        visibility: resolveLinkedInAppliedVisibility(context.settings),
      };
    } catch (error: unknown) {
      this.logger.error(`${url} failed to publish`, {
        error: (error as Error)?.message,
        postId: context.postId,
      });
      throwAsPublishError(error);
    }
  }

  readonly followUpActions = [PostFollowUpAction.RESHARE] as const;

  /**
   * Reshare a live LinkedIn post with the commentary, as the connected
   * account. LinkedIn refuses it when the source's author turned resharing
   * off or when the account may not reshare; that comes back as a failure
   * with LinkedIn's own words, not as a retry.
   */
  async publishFollowUp(
    context: FollowUpPublishContext,
  ): Promise<PublishResult> {
    const url = `${this.constructorName} ${CallerUtil.getCallerName()}`;
    if (context.action !== PostFollowUpAction.RESHARE) {
      return this.createFailedResult(
        this.platform,
        `LinkedIn does not take a ${context.action} follow-up`,
        'follow_up_action_unsupported',
      );
    }

    try {
      const externalId = await this.linkedInService.createReshare({
        brandId: context.brandId,
        commentary: this.sanitizeDescription(context.commentary),
        credentialId: context.credential.id,
        organizationId: context.organizationId,
        parentUrn: context.source.externalId,
        visibility: resolveLinkedInVisibility(context.settings),
      });
      if (!externalId) {
        return withErrorKind(
          this.createFailedResult(this.platform, 'Failed to get external ID'),
          PublishErrorKind.OUTCOME_UNKNOWN,
        );
      }
      return {
        ...this.createSuccessResult(
          externalId,
          this.platform,
          this.buildPostUrl(externalId, context.credential),
        ),
        visibility: resolveLinkedInAppliedVisibility(context.settings),
      };
    } catch (error: unknown) {
      this.logger.error(`${url} reshare failed`, {
        error: (error as Error)?.message,
        followUpId: context.followUpId,
      });
      throwAsPublishError(error);
    }
  }

  /**
   * Build LinkedIn post URL
   */
  buildPostUrl(
    externalId: string,
    _credential: CredentialDocument,
    _externalShortcode?: string,
  ): string {
    // LinkedIn post URLs use activity URN format
    return `${
      LINKEDIN_PROVIDER?.endpoints.appBaseUrl ?? 'https://www.linkedin.com'
    }/feed/update/${externalId}`;
  }

  /**
   * Publish TEXT children as comments on the LinkedIn post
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
        this.linkedInService
          .postComment(
            organizationId,
            brandId,
            parentExternalId,
            text,
            // Comments go out as the account that posted the parent.
            context.credential.id,
            media ? { imageUrl: media.url } : {},
            'publisher',
          )
          .catch((error: unknown) =>
            throwAsPublishError(error, mapLinkedInCommentError),
          ),
      updateChild: (childId, update) =>
        this.postsService.patch(childId, update),
    });
  }
}
