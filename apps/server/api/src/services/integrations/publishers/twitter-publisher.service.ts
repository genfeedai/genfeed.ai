import { type CredentialDocument } from '@api/collections/credentials/schemas/credential.schema';
import { CredentialsService } from '@api/collections/credentials/services/credentials.service';
import { PostsService } from '@api/collections/posts/services/posts.service';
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
  logProviderPublishFailure,
  toPublishError,
  withErrorKind,
} from '@api/services/integrations/publishers/publish-error.util';
import {
  PROVIDER_VERIFICATION_PAGE_SIZE,
  PROVIDER_VERIFICATION_REQUEST_TIMEOUT_MS,
  verifyTextPublish,
} from '@api/services/integrations/publishers/publisher-verification.util';
import { parseTwitterVerificationPage } from '@api/services/integrations/publishers/publisher-verification-pages.util';
import { mapXFailure } from '@api/services/integrations/publishers/social-publish-error.mappers';
import {
  resolveTwitterReplySettings,
  TwitterArticleMediaScopeError,
  TwitterService,
} from '@api/services/integrations/twitter/services/twitter.service';
import { downloadTwitterMedia } from '@api/services/integrations/twitter/services/twitter-media-download.util';
import {
  describeTwitterPublishError,
  isTwitterCreditsDepletedError,
  isTwitterPostNotFound,
  isTwitterRateLimitResponse,
  isTwitterScopeOrTierError,
  readTwitterHttpStatus,
} from '@api/services/integrations/twitter/utils/twitter-api-error.util';
import {
  convertToXArticleDraft,
  extractArticleImageUrls,
  XArticleValidationError,
} from '@api/services/integrations/twitter/utils/x-article-content-state.util';
import { htmlToText } from '@api/shared/utils/html-to-text/html-to-text.util';
import {
  requireRelationId,
  resolveEntityId,
} from '@api/shared/utils/relation-id/relation-id.util';
import {
  CredentialPlatform,
  PostCategory,
  PublishErrorKind,
  TargetExecutionState,
} from '@genfeedai/contracts';
import {
  isXArticleTargetSettings,
  PostFollowUpAction,
  readChannelSettingBoolean,
  readChannelSettingString,
  X_ARTICLE_COVER_IMAGE_URL_SETTING_KEY,
  X_ARTICLE_INVALID_CONTENT_CODE,
  X_ARTICLE_MAX_LENGTH,
  X_ARTICLE_PREMIUM_REQUIRED_CODE,
  X_ARTICLE_SAVE_AS_DRAFT_SETTING_KEY,
  X_ARTICLE_SCOPE_MISSING_CODE,
} from '@genfeedai/contracts/api-types/contracts';
import {
  X_QUOTE_REFUSED_CODE,
  X_QUOTED_POST_UNAVAILABLE_CODE,
} from '@genfeedai/contracts/api-types/contracts/x-quote-post.contract';
import { DUPLICATE_CONTENT_PROVIDER_CODE } from '@genfeedai/contracts/interfaces';
import { ConfigService } from '@libs/config/config.service';
import { LoggerService } from '@libs/logger/logger.service';
import { Traced } from '@libs/tracing/traced';
import { CallerUtil } from '@libs/utils/caller/caller.util';
import { EncryptionUtil } from '@libs/utils/encryption/encryption.util';
import { HttpService } from '@nestjs/axios';
import { Injectable } from '@nestjs/common';
import { firstValueFrom } from 'rxjs';

type TwitterClient = {
  v2: {
    tweet: (
      text: string,
      options?: Record<string, unknown>,
    ) => Promise<{ data?: { id?: string } }>;
    singleTweet: (
      id: string,
    ) => Promise<{ data?: { id?: string }; errors?: unknown[] }>;
    uploadMedia: (
      media: Buffer,
      options: { media_type: string },
    ) => Promise<string>;
  };
};

type TwitterQuoteOptions = {
  quote_tweet_id?: string;
  reply_settings?: string;
};

const X_NUMERIC_ID_PATTERN = /^[0-9]{1,19}$/;
const X_ARTICLE_DRAFT_COMPOSER_URL = 'https://x.com/compose/articles';
const X_ARTICLE_SCOPE_ERROR_PATTERN =
  /scope|oauth|tweet\.write|media\.write|client-forbidden|not-authorized-for-resource|not permitted|missing permissions?/i;
const X_ARTICLE_PREMIUM_ERROR_PATTERN =
  /premium|subscription|blue|not eligible|eligibility|verified|upgrade|articles?.*(?:feature|plan|tier|access)/i;
const X_ARTICLE_ALREADY_PUBLISHED_PATTERN = /already published|duplicate/i;

function isXArticlePost(context: PublishContext): boolean {
  return (
    context.post.category === PostCategory.ARTICLE ||
    isXArticleTargetSettings(CredentialPlatform.TWITTER, context.settings)
  );
}

function readPersistedXArticleDraftId(
  post: PublishContext['post'],
): string | undefined {
  const value = post.externalShortcode?.trim();
  return value && X_NUMERIC_ID_PATTERN.test(value) ? value : undefined;
}

function isTwitterDraftNotFoundError(error: unknown): boolean {
  return readTwitterHttpStatus(error) === 404 || isTwitterPostNotFound(error);
}

function requireThreadChildId(child: ThreadChild): string | undefined {
  return typeof child.id === 'string' && child.id.length > 0
    ? child.id
    : undefined;
}

function requireIngredientId(
  ingredient: NonNullable<ThreadChild['ingredients']>[number],
): string | undefined {
  if (typeof ingredient === 'string' && ingredient.length > 0) {
    return ingredient;
  }

  if (ingredient && typeof ingredient === 'object') {
    return resolveEntityId(ingredient.id);
  }

  return undefined;
}

@Traced()
@Injectable()
export class TwitterPublisherService extends BasePublisherService {
  readonly platform = CredentialPlatform.TWITTER;
  readonly supportsTextOnly = true;
  readonly supportsImages = true;
  readonly supportsVideos = true;
  readonly supportsCarousel = true; // Up to 4 images
  readonly supportsThreads = true;

  constructor(
    protected readonly configService: ConfigService,
    protected readonly logger: LoggerService,
    private readonly httpService: HttpService,
    private readonly twitterService: TwitterService,
    private readonly credentialsService: CredentialsService,
    private readonly postsService: PostsService,
  ) {
    super(configService, logger);
  }

  /**
   * Publish a post to Twitter
   */
  override validatePost(
    context: PublishContext,
    mediaInfo: MediaInfo,
  ): PostValidationResult {
    if (!isXArticlePost(context)) {
      return super.validatePost(context, mediaInfo);
    }

    const title = context.post.label?.trim() ?? '';
    if (!title) {
      return {
        error: 'X Article requires a non-empty title.',
        errorCode: X_ARTICLE_INVALID_CONTENT_CODE,
        valid: false,
      };
    }

    const body = context.post.description?.trim() ?? '';
    if (!body) {
      return {
        error: 'X Article requires non-empty body content.',
        errorCode: X_ARTICLE_INVALID_CONTENT_CODE,
        valid: false,
      };
    }

    if (body.length > X_ARTICLE_MAX_LENGTH) {
      return {
        error: `X Article content is ${body.length} characters; the limit is ${X_ARTICLE_MAX_LENGTH} characters.`,
        errorCode: 'caption_too_long',
        valid: false,
      };
    }

    if (mediaInfo.hasIngredients && !mediaInfo.isImagePost) {
      return {
        error:
          'X Articles support image cover media only; video attachments are not supported.',
        errorCode: X_ARTICLE_INVALID_CONTENT_CODE,
        valid: false,
      };
    }

    return { valid: true };
  }

  async verifyPublished(
    context: PublishContext,
    attemptStartedAt: Date,
  ): Promise<PublishResult | null> {
    if (isXArticlePost(context)) {
      throw new Error(
        'Provider verification is not supported for X Articles via timeline text matching',
      );
    }
    const externalId = await verifyTextPublish(
      context,
      attemptStartedAt,
      async (cursor) => {
        const credential = await this.credentialsService.findOneSelect(
          {
            id: context.credential.id,
            isDeleted: false,
            organizationId: context.organizationId,
          },
          { accessToken: true, externalId: true },
        );
        if (
          !credential?.accessToken ||
          !credential.externalId ||
          credential.externalId !== context.credential.externalId
        ) {
          throw new Error('X verification account unavailable or changed');
        }
        const response = await firstValueFrom(
          this.httpService.get<unknown>(
            `https://api.x.com/2/users/${encodeURIComponent(credential.externalId)}/tweets`,
            {
              headers: {
                Authorization: `Bearer ${EncryptionUtil.decrypt(credential.accessToken)}`,
              },
              params: {
                max_results: PROVIDER_VERIFICATION_PAGE_SIZE,
                ...(cursor ? { pagination_token: cursor } : {}),
                start_time: new Date(
                  Math.floor(attemptStartedAt.getTime() / 1000) * 1000,
                ).toISOString(),
                'tweet.fields':
                  'author_id,created_at,attachments,referenced_tweets,note_tweet',
              },
              timeout: PROVIDER_VERIFICATION_REQUEST_TIMEOUT_MS,
              maxRedirects: 0,
            },
          ),
        );
        return parseTwitterVerificationPage(
          response.data,
          credential.externalId,
        );
      },
    );
    return externalId
      ? this.createSuccessResult(
          externalId,
          this.platform,
          this.buildPostUrl(externalId, context.credential),
        )
      : null;
  }

  async publish(context: PublishContext): Promise<PublishResult> {
    const url = `${this.constructorName} ${CallerUtil.getCallerName()}`;
    const { post, credential } = context;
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
      if (isXArticlePost(context)) {
        return await this.publishArticle(context, mediaInfo);
      }

      let externalId: string | null = null;

      // Handle TEXT-only posts
      if (post.category === PostCategory.TEXT && !mediaInfo.hasIngredients) {
        externalId = await this.publishTextOnly(context);
      } else {
        // Handle media posts (image/video)
        externalId = await this.publishWithMedia(context, mediaInfo);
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
      if (isXArticlePost(context)) {
        const articleFailure = this.explainArticleFailure(error);
        if (articleFailure) {
          this.logger.error(`${url} X Article was not published`, {
            code: articleFailure.code,
            errorKind: articleFailure.errorKind,
            postId: context.postId,
          });
          return this.createFailedResult(
            this.platform,
            articleFailure.message,
            articleFailure.code,
            articleFailure.errorKind,
          );
        }
      }
      const quoteFailure = await this.explainQuoteFailure(context, error);
      if (quoteFailure) {
        this.logger.error(`${url} quote post was not published`, {
          code: quoteFailure.code,
          postId: context.postId,
        });
        return this.createFailedResult(
          this.platform,
          quoteFailure.message,
          quoteFailure.code,
        );
      }
      const failure = toPublishError(error, mapXFailure);
      logProviderPublishFailure(this.logger, `${url} failed to publish`, {
        error: describeTwitterPublishError(error),
        failure,
        postId: context.postId,
      });
      throw failure ?? error;
    }
  }

  readonly followUpActions = [
    PostFollowUpAction.REPOST,
    PostFollowUpAction.QUOTE,
  ] as const;

  /**
   * A native repost or a quote post of a live X post. The source's id comes
   * from the follow-up delivery, never from the person. A quote X refuses
   * comes back as a failed result with `x_quote_refused`, so the delivery
   * can hand it over as a manual task instead of retrying it.
   */
  async publishFollowUp(
    context: FollowUpPublishContext,
  ): Promise<PublishResult> {
    const url = `${this.constructorName} ${CallerUtil.getCallerName()}`;
    const { action, brandId, commentary, credential, organizationId, source } =
      context;

    try {
      if (action === PostFollowUpAction.REPOST) {
        await this.twitterService.repostTweet(
          organizationId,
          brandId,
          source.externalId,
          credential.id,
        );
        // A repost has no post of its own: the receipt is the reposted post.
        return this.createSuccessResult(
          source.externalId,
          this.platform,
          source.url ?? this.buildPostUrl(source.externalId, credential),
        );
      }
      if (action === PostFollowUpAction.QUOTE) {
        const tweetId = await this.twitterService.quoteTweet(
          organizationId,
          brandId,
          commentary,
          source.externalId,
          context.settings,
          credential.id,
        );
        if (!tweetId) {
          return withErrorKind(
            this.createFailedResult(this.platform, 'Failed to get external ID'),
            PublishErrorKind.OUTCOME_UNKNOWN,
          );
        }
        return this.createSuccessResult(
          tweetId,
          this.platform,
          this.buildPostUrl(tweetId, credential),
        );
      }
      return this.createFailedResult(
        this.platform,
        `X does not take a ${action} follow-up`,
        'follow_up_action_unsupported',
      );
    } catch (error: unknown) {
      if (
        action === PostFollowUpAction.QUOTE &&
        isTwitterScopeOrTierError(error)
      ) {
        this.logger.error(`${url} quote follow-up refused`, {
          followUpId: context.followUpId,
        });
        return this.createFailedResult(
          this.platform,
          `X refused this quote post. X documents quote posts as available only on Enterprise API plans. X said: ${describeTwitterPublishError(error)}`,
          X_QUOTE_REFUSED_CODE,
        );
      }
      if (isTwitterPostNotFound(error)) {
        return this.createFailedResult(
          this.platform,
          `The X post ${source.externalId} no longer exists (it may have been deleted), so the ${action} was not published.`,
          X_QUOTED_POST_UNAVAILABLE_CODE,
        );
      }
      const failure = toPublishError(error, mapXFailure);
      logProviderPublishFailure(this.logger, `${url} follow-up failed`, {
        error: describeTwitterPublishError(error),
        failure,
        postId: context.followUpId,
      });
      throw failure ?? error;
    }
  }

  /**
   * Why a quote post failed, when the reason is the quote itself.
   *
   * Only a failed quote publish is looked into, so a successful one costs no
   * extra X read. A quoted post that X answers resource-not-found for is named
   * as gone and not retried. A 403 on a quote is reported as X refusing the
   * quote, with X's own wording kept, because X documents quote posts as an
   * Enterprise-plan feature. Rate limits, depleted credits and a duplicate-content refusal are left to the
   * normal retry path.
   */
  private async explainQuoteFailure(
    context: PublishContext,
    error: unknown,
  ): Promise<{ code: string; message: string } | null> {
    const quotedId = context.post.quoteTweetId;
    if (
      !quotedId ||
      isTwitterRateLimitResponse(error) ||
      isTwitterCreditsDepletedError(error) ||
      toPublishError(error, mapXFailure)?.providerCode ===
        DUPLICATE_CONTENT_PROVIDER_CODE
    ) {
      return null;
    }

    let lookup: unknown;
    try {
      const client = await this.getTwitterClient(context);
      lookup = await client.v2.singleTweet(quotedId);
    } catch (lookupError: unknown) {
      lookup = lookupError;
    }

    if (isTwitterPostNotFound(lookup)) {
      return {
        code: X_QUOTED_POST_UNAVAILABLE_CODE,
        message: `The quoted X post ${quotedId} no longer exists (it may have been deleted), so this quote post was not published.`,
      };
    }

    if (isTwitterScopeOrTierError(error)) {
      return {
        code: X_QUOTE_REFUSED_CODE,
        message: `X refused this quote post. X documents quote posts as available only on Enterprise API plans. X said: ${describeTwitterPublishError(error)}`,
      };
    }

    return null;
  }

  /**
   * Publish a native X Article via X API v2 (`POST /2/articles/draft` followed
   * by `POST /2/articles/{article_id}/publish`).
   *
   * Retry safety: the created `article_id` is persisted on
   * `Post.externalShortcode` (a non-material provider field) before invoking
   * `/publish`. If `/publish` fails transiently and the scheduler retries, the
   * stored `article_id` is reused directly instead of creating a duplicate
   * draft.
   */
  private async publishArticle(
    context: PublishContext,
    mediaInfo: MediaInfo,
  ): Promise<PublishResult> {
    const url = `${this.constructorName} ${CallerUtil.getCallerName()}`;
    const { organizationId, brandId, credential, post } = context;
    const isSaveAsDraft =
      context.isDraft === true ||
      readChannelSettingBoolean(
        context.settings,
        X_ARTICLE_SAVE_AS_DRAFT_SETTING_KEY,
      ) === true;

    const existingDraftId = readPersistedXArticleDraftId(post);
    let draftId = existingDraftId;

    if (!draftId) {
      draftId = await this.createAndPersistArticleDraft(context, mediaInfo);
    } else {
      this.logger.log(`${url} reusing persisted X Article draft on retry`, {
        articleId: draftId,
        postId: context.postId,
      });
    }

    if (isSaveAsDraft) {
      return {
        ...this.createSuccessResult(
          draftId,
          this.platform,
          X_ARTICLE_DRAFT_COMPOSER_URL,
          draftId,
        ),
        isProviderDraft: true,
      };
    }

    let published: { postId: string };
    try {
      published = await this.twitterService.publishArticle(
        organizationId,
        brandId,
        draftId,
        credential.id,
      );
    } catch (error: unknown) {
      // If a reused draft ID no longer exists on X (expired/deleted), create a
      // fresh draft once and publish it.
      if (existingDraftId && isTwitterDraftNotFoundError(error)) {
        this.logger.warn(
          `${url} persisted X Article draft not found on X; creating a fresh draft`,
          {
            articleId: existingDraftId,
            postId: context.postId,
          },
        );
        draftId = await this.createAndPersistArticleDraft(context, mediaInfo);
        published = await this.twitterService.publishArticle(
          organizationId,
          brandId,
          draftId,
          credential.id,
        );
      } else {
        throw error;
      }
    }

    if (!published.postId) {
      return withErrorKind(
        this.createFailedResult(
          this.platform,
          'Failed to get published X post ID for article',
        ),
        PublishErrorKind.OUTCOME_UNKNOWN,
      );
    }

    const postUrl = this.buildPostUrl(published.postId, credential);
    return this.createSuccessResult(
      published.postId,
      this.platform,
      postUrl,
      draftId,
    );
  }

  private async createAndPersistArticleDraft(
    context: PublishContext,
    mediaInfo: MediaInfo,
  ): Promise<string> {
    const url = `${this.constructorName} ${CallerUtil.getCallerName()}`;
    const { organizationId, brandId, credential, post } = context;

    const explicitCoverUrl = readChannelSettingString(
      context.settings,
      X_ARTICLE_COVER_IMAGE_URL_SETTING_KEY,
    )?.trim();
    const ingredientCoverUrl =
      mediaInfo.hasIngredients && mediaInfo.isImagePost
        ? mediaInfo.mediaUrls[0]
        : undefined;
    const coverImageUrl = explicitCoverUrl || ingredientCoverUrl;

    let coverMediaId: string | undefined;
    if (coverImageUrl) {
      coverMediaId = await this.twitterService.uploadArticleImage(
        organizationId,
        brandId,
        coverImageUrl,
        credential.id,
        explicitCoverUrl ? 'external' : 'publisher',
      );
    }

    const inlineUrls = extractArticleImageUrls(post.description);
    const inlineMediaIds = new Map<string, string>();
    for (const imageUrl of inlineUrls) {
      const mediaId = await this.twitterService.uploadArticleImage(
        organizationId,
        brandId,
        imageUrl,
        credential.id,
        'external',
      );
      inlineMediaIds.set(imageUrl, mediaId);
    }

    const draftRequest = convertToXArticleDraft({
      content: post.description,
      coverMediaId,
      inlineMediaIds,
      title: post.label?.trim() || 'Untitled',
    });

    const draft = await this.twitterService.createArticleDraft(
      organizationId,
      brandId,
      draftRequest,
      credential.id,
    );

    try {
      await this.postsService.patch(context.postId, {
        externalShortcode: draft.id,
      });
    } catch (patchError: unknown) {
      this.logger.warn(
        `${url} failed to persist X Article draft ID before publish`,
        {
          articleId: draft.id,
          error: (patchError as Error)?.message,
          postId: context.postId,
        },
      );
    }

    return draft.id;
  }

  /**
   * Map deterministic X Article failures (invalid schema, missing OAuth scope,
   * X Premium requirement, duplicate publish) to actionable machine codes.
   * Transient, rate-limit, credits-depleted, and 401 errors return `null` so
   * `toPublishError(error, mapXFailure)` handles them on the standard path.
   */
  private explainArticleFailure(error: unknown): {
    code: string;
    errorKind: PublishErrorKind;
    message: string;
  } | null {
    if (error instanceof XArticleValidationError) {
      return {
        code: X_ARTICLE_INVALID_CONTENT_CODE,
        errorKind: PublishErrorKind.CONTENT_REJECTED,
        message: error.message,
      };
    }

    if (error instanceof TwitterArticleMediaScopeError) {
      return {
        code: X_ARTICLE_SCOPE_MISSING_CODE,
        errorKind: PublishErrorKind.CHANNEL_DISCONNECTED,
        message: error.message,
      };
    }

    if (
      isTwitterRateLimitResponse(error) ||
      isTwitterCreditsDepletedError(error)
    ) {
      return null;
    }

    const status = readTwitterHttpStatus(error);
    const described = describeTwitterPublishError(error);

    if (status === 400) {
      return {
        code: X_ARTICLE_INVALID_CONTENT_CODE,
        errorKind: PublishErrorKind.CONTENT_REJECTED,
        message: `X rejected this article payload. X said: ${described}`,
      };
    }

    if (status === 403 || isTwitterScopeOrTierError(error)) {
      if (X_ARTICLE_ALREADY_PUBLISHED_PATTERN.test(described)) {
        return {
          code: DUPLICATE_CONTENT_PROVIDER_CODE,
          errorKind: PublishErrorKind.CONTENT_REJECTED,
          message: described,
        };
      }

      if (X_ARTICLE_PREMIUM_ERROR_PATTERN.test(described)) {
        return {
          code: X_ARTICLE_PREMIUM_REQUIRED_CODE,
          errorKind: PublishErrorKind.CONTENT_REJECTED,
          message: `Publishing native X Articles requires an X Premium subscription on the connected X account. X said: ${described}`,
        };
      }

      if (X_ARTICLE_SCOPE_ERROR_PATTERN.test(described)) {
        return {
          code: X_ARTICLE_SCOPE_MISSING_CODE,
          errorKind: PublishErrorKind.CHANNEL_DISCONNECTED,
          message: `Reconnect this X account with full publishing and media permissions (tweet.write, media.write) to publish X Articles. X said: ${described}`,
        };
      }

      return {
        code: X_ARTICLE_PREMIUM_REQUIRED_CODE,
        errorKind: PublishErrorKind.CONTENT_REJECTED,
        message: `X refused to publish this X Article. Verify the connected account has X Premium and reconnect X if permissions changed. X said: ${described}`,
      };
    }

    return null;
  }

  /**
   * Publish a text-only tweet
   */
  private async publishTextOnly(
    context: PublishContext,
  ): Promise<string | null> {
    const { post } = context;
    const userClient = await this.getTwitterClient(context);

    // Convert HTML description to plain text
    const plainTextDescription = htmlToText(post.description);

    // Build tweet options (quote tweet support)
    const tweetOptions: TwitterQuoteOptions = {};
    if (post.quoteTweetId) {
      tweetOptions.quote_tweet_id = post.quoteTweetId;
    }

    const replySettings = resolveTwitterReplySettings(context.settings);
    if (replySettings) {
      tweetOptions.reply_settings = replySettings;
    }

    const tweetRes =
      Object.keys(tweetOptions).length > 0
        ? await userClient.v2.tweet(plainTextDescription, tweetOptions)
        : await userClient.v2.tweet(plainTextDescription);

    return tweetRes?.data?.id || null;
  }

  /**
   * Publish a tweet with media (images or video)
   */
  private async publishWithMedia(
    context: PublishContext,
    mediaInfo: MediaInfo,
  ): Promise<string | null> {
    const { organizationId, brandId, post } = context;

    // Use TwitterService.uploadMedia which handles multi-image
    const externalId = await this.twitterService.uploadMedia(
      organizationId,
      brandId,
      mediaInfo.isCarousel ? mediaInfo.mediaUrls : [mediaInfo.mediaUrls[0]],
      post.description, // Will be converted to plain text in uploadMedia
      mediaInfo.isImagePost ? 'image/jpeg' : 'video/mp4',
      post.quoteTweetId, // Quote tweet support
      context.settings,
      // Publish as the account this post was dispatched for, not whichever
      // account the brand happens to list first.
      context.credential.id,
      'publisher',
    );

    return externalId;
  }

  /**
   * Publish thread children as replies
   */
  async publishThreadChildren(
    context: PublishContext,
    children: ThreadChild[],
    parentExternalId: string,
  ): Promise<void> {
    const url = `${this.constructorName} ${CallerUtil.getCallerName()}`;
    const { credential } = context;

    // Sort children by order to ensure correct thread sequence
    const sortedChildren = [...children].sort(
      (a, b) => (a.order || 0) - (b.order || 0),
    );

    this.logger.log(
      `${url} publishing ${sortedChildren.length} thread children`,
      {
        childrenCount: sortedChildren.length,
        parentExternalId,
        parentPostId: context.postId,
      },
    );

    let replyToId = parentExternalId; // First child replies to parent

    // Publish each child as a reply
    for (const child of sortedChildren) {
      const childId = requireThreadChildId(child);
      if (!childId) {
        this.logger.error(`${url} skipped thread child without a scalar id`, {
          order: child.order,
        });
        continue;
      }

      try {
        const childExternalId = await this.publishChildTweet(
          child,
          replyToId,
          credential,
        );

        if (childExternalId) {
          // Update child post with externalId and status
          await this.postsService.patch(childId, {
            externalId: childExternalId,
            publicationDate: new Date(),
            targetExecutionState: TargetExecutionState.PUBLISHED,
          });

          this.logger.log(`${url} published thread child`, {
            childExternalId,
            childPostId: childId,
            order: child.order,
            replyToId,
          });

          // Set this child's ID as the reply target for the next child
          replyToId = childExternalId;
        } else {
          this.logger.error(`${url} failed to publish thread child`, {
            childPostId: childId,
            order: child.order,
          });

          // Mark child as failed but continue with other children
          await this.postsService.patch(childId, {
            targetExecutionState: TargetExecutionState.FAILED,
          });
        }
      } catch (error: unknown) {
        this.logger.error(`${url} error publishing thread child`, {
          childPostId: childId,
          error: (error as Error)?.message,
          order: child.order,
        });

        // Mark child as failed but continue with other children
        await this.postsService.patch(childId, {
          targetExecutionState: TargetExecutionState.FAILED,
        });
      }
    }

    this.logger.log(`${url} completed publishing thread children`, {
      childrenCount: sortedChildren.length,
      parentPostId: context.postId,
    });
  }

  /**
   * Publish a single child tweet as a reply
   */
  private async publishChildTweet(
    child: ThreadChild,
    replyToId: string,
    credential: CredentialDocument,
  ): Promise<string | null> {
    const childIngredientIds = (child.ingredients || [])
      .map((ingredient) => requireIngredientId(ingredient))
      .filter((id): id is string => Boolean(id));

    // TEXT posts with ingredients are treated as IMAGE posts
    const childIsImagePost =
      child.category === PostCategory.IMAGE ||
      (child.category === PostCategory.TEXT && childIngredientIds.length > 0);

    // Prepare media URLs for child
    const childMediaUrls = (child.ingredients || []).map((ingredient) =>
      this.requireAuthorizedMediaUrl(ingredient, !childIsImagePost),
    );

    // Convert HTML description to plain text
    const plainTextDescription = htmlToText(child.description);

    // Get Twitter client for posting reply
    const userClient = await this.getTwitterClientFromCredential(credential);

    if (childIngredientIds.length > 0) {
      // Child has media - upload media and post as reply
      const mediaIds: string[] = [];
      for (const mediaUrl of childMediaUrls) {
        const mediaType = childIsImagePost ? 'image/jpeg' : 'video/mp4';
        const media = await downloadTwitterMedia(
          mediaUrl,
          mediaType,
          this.configService.ingredientsEndpoint,
          'publisher',
        );
        const mediaId = await userClient.v2.uploadMedia(media, {
          media_type: mediaType,
        });

        mediaIds.push(mediaId);
      }

      // Post reply tweet with media
      const tweetRes = await userClient.v2.tweet(plainTextDescription, {
        media: {
          media_ids: mediaIds as
            | [string]
            | [string, string]
            | [string, string, string]
            | [string, string, string, string],
        },
        reply: { in_reply_to_tweet_id: replyToId },
      });

      return tweetRes?.data?.id || null;
    } else {
      // Child is text-only - post as reply without media
      const tweetRes = await userClient.v2.tweet(plainTextDescription, {
        reply: { in_reply_to_tweet_id: replyToId },
      });

      return tweetRes?.data?.id || null;
    }
  }

  /**
   * Build Twitter post URL
   */
  buildPostUrl(
    externalId: string,
    credential: CredentialDocument,
    _externalShortcode?: string,
  ): string {
    if (!credential.externalHandle) {
      return this.twitterService.buildTweetUrl(externalId, 'i');
    }

    return this.twitterService.buildTweetUrl(
      externalId,
      credential.externalHandle,
    );
  }

  /**
   * Get Twitter API client for a context
   */
  private async getTwitterClient(
    context: PublishContext,
  ): Promise<TwitterClient> {
    const credentialId = requireRelationId(
      context.credential.id,
      'id',
      'Twitter credential',
    );
    const organizationId = requireRelationId(
      context.organizationId,
      'organization',
      'Twitter publish',
    );
    const credential = await this.credentialsService.findOne({
      id: credentialId,
      organizationId,
    });

    if (!credential?.accessToken) {
      throw new Error('Twitter credential not found or invalid');
    }

    return this.getTwitterClientFromCredential(credential);
  }

  /**
   * Get Twitter API client from credential (OAuth 2.0 bearer token)
   */
  private async getTwitterClientFromCredential(
    credential: CredentialDocument,
  ): Promise<TwitterClient> {
    if (!credential.accessToken) {
      throw new Error('Twitter credential is missing an access token');
    }

    const decryptedAccessToken = EncryptionUtil.decrypt(credential.accessToken);

    const { TwitterApi } = await import('twitter-api-v2');
    return new TwitterApi(decryptedAccessToken) as unknown as TwitterClient;
  }
}
