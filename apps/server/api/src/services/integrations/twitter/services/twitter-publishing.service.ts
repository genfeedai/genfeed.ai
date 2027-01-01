import {
  downloadDetectedTwitterMedia,
  downloadTwitterImage,
  downloadTwitterMedia,
  type TwitterMediaSource,
} from '@api/services/integrations/twitter/services/twitter-media-download.util';
import {
  TwitterProviderError,
  toTwitterProviderError,
} from '@api/services/integrations/twitter/utils/twitter-api-error.util';
import {
  type ArticleCreateDraftRequest,
  validateXArticleDraftRequest,
} from '@api/services/integrations/twitter/utils/x-article-content-state.util';
import { htmlToText } from '@api/shared/utils/html-to-text/html-to-text.util';
import { CredentialPlatform } from '@genfeedai/contracts';
import {
  type ChannelTargetSettings,
  getChannelCapability,
  readChannelSettingString,
} from '@genfeedai/contracts/api-types/contracts';
import { validateMedia } from '@genfeedai/contracts/api-types/contracts/channel-media.contract';
import { cleanYouTubeLinksInText } from '@helpers/utm/youtube-url.helper';
import { LoggerService } from '@libs/logger/logger.service';
import { Traced } from '@libs/tracing/traced';
import { CallerUtil } from '@libs/utils/caller/caller.util';
import { EncryptionUtil } from '@libs/utils/encryption/encryption.util';
import { TwitterApi } from 'twitter-api-v2';

/** The library still types four ids at most; X accepts more and it sends them all. */
export type TwitterMediaIds =
  | [string]
  | [string, string]
  | [string, string, string]
  | [string, string, string, string];

interface TweetMediaOptions {
  media: {
    media_ids: TwitterMediaIds;
  };
  quote_tweet_id?: string;
  reply?: { in_reply_to_tweet_id: string };
  reply_settings?: string;
}

const TWITTER_REPLY_SETTINGS_BY_POLICY: Record<string, string> = {
  following: 'following',
  mentioned: 'mentionedUsers',
};

export function resolveTwitterReplySettings(
  settings: ChannelTargetSettings,
): string | undefined {
  const policy = readChannelSettingString(settings, 'replyPolicy');
  return policy === undefined
    ? undefined
    : TWITTER_REPLY_SETTINGS_BY_POLICY[policy];
}

type ResolveTwitterCredential = (
  organizationId: string,
  brandId: string,
  credentialId?: string,
) => Promise<{
  accessToken?: string | null;
  grantedScopes?: readonly string[] | null;
  grantedScopesCapturedAt?: Date | string | null;
}>;

export interface CreateXArticleDraftResult {
  id: string;
  title: string;
}

export interface PublishXArticleResult {
  postId: string;
}

interface XArticleDraftApiResponse {
  data?: {
    id?: string;
    title?: string;
  };
}

interface XArticlePublishApiResponse {
  data?: {
    post_id?: string;
  };
}

const X_ARTICLE_ID_PATTERN = /^[0-9]{1,19}$/;

/**
 * Thrown before calling X's media upload endpoint when a connected OAuth 2.0
 * account has captured scopes that do not include `media.write` (or `media`).
 */
export class TwitterArticleMediaScopeError extends Error {
  constructor(
    message = 'Reconnect this X account to grant media upload permission (media.write) for X Article cover and inline images.',
  ) {
    super(message);
    this.name = 'TwitterArticleMediaScopeError';
  }
}

function assertMediaUploadScope(credential: {
  grantedScopes?: readonly string[] | null;
  grantedScopesCapturedAt?: Date | string | null;
}): void {
  if (credential.grantedScopesCapturedAt == null) {
    return;
  }
  const scopes = credential.grantedScopes ?? [];
  if (!scopes.includes('media.write') && !scopes.includes('media')) {
    throw new TwitterArticleMediaScopeError();
  }
}

function requireAccessToken(value: string | null | undefined): string {
  if (!value) {
    throw new Error('Twitter credential is missing accessToken');
  }
  return value;
}

/** The same limit the composer checks, for callers that skip that check. */
function assertMediaCount(count: number, isImagePost: boolean): void {
  const capability = getChannelCapability(CredentialPlatform.TWITTER);
  const issue =
    capability &&
    validateMedia(
      Array.from({ length: count }, () => ({
        kind: isImagePost ? 'image' : 'video',
      })),
      capability,
    )[0];
  if (issue) throw new Error(issue.message);
}

export class TwitterPublishingService {
  constructor(
    private readonly configuredMediaUrl: string,
    private readonly loggerService: LoggerService,
    private readonly resolveCredential: ResolveTwitterCredential,
  ) {}

  private logAndNormalizeError(url: string, error: unknown): Error {
    const providerError = toTwitterProviderError(error);
    if (
      providerError instanceof TwitterProviderError &&
      providerError.reason === 'reply_restricted'
    ) {
      this.loggerService.warn(`${url} rejected by X reply/quote policy`, {
        message: providerError.message,
        reason: providerError.reason,
        statusCode: providerError.statusCode,
      });
      return providerError;
    }
    this.loggerService.error(`${url} failed`, providerError);
    return providerError;
  }

  @Traced()
  async uploadMedia(
    organizationId: string,
    brandId: string,
    mediaUrls: string[],
    caption: string,
    mediaType: 'image/jpeg' | 'video/mp4' | 'detect' = 'video/mp4',
    quoteTweetId?: string,
    settings: ChannelTargetSettings = {},
    credentialId?: string,
    mediaSource: TwitterMediaSource = 'external',
    inReplyToTweetId?: string,
  ): Promise<string> {
    const url = `TwitterService ${CallerUtil.getCallerName()}`;

    try {
      const credential = await this.resolveCredential(
        organizationId,
        brandId,
        credentialId,
      );
      const accessToken = EncryptionUtil.decrypt(
        requireAccessToken(credential.accessToken),
      );
      const userClient = new TwitterApi(accessToken);
      assertMediaCount(mediaUrls.length, mediaType === 'image/jpeg');

      const mediaIds: string[] = [];
      for (const mediaUrl of mediaUrls) {
        const media =
          mediaType === 'detect'
            ? await downloadDetectedTwitterMedia(
                mediaUrl,
                this.configuredMediaUrl,
                mediaSource,
              )
            : {
                buffer: await downloadTwitterMedia(
                  mediaUrl,
                  mediaType,
                  this.configuredMediaUrl,
                  mediaSource,
                ),
                mediaType,
              };
        mediaIds.push(
          await userClient.v2.uploadMedia(media.buffer, {
            media_type: media.mediaType,
          }),
        );
      }

      const tweetOptions: TweetMediaOptions = {
        media: {
          media_ids: mediaIds as TwitterMediaIds,
        },
      };
      if (quoteTweetId) {
        tweetOptions.quote_tweet_id = quoteTweetId;
      }
      if (inReplyToTweetId) {
        tweetOptions.reply = { in_reply_to_tweet_id: inReplyToTweetId };
      }
      const replySettings = inReplyToTweetId
        ? undefined
        : resolveTwitterReplySettings(settings);
      if (replySettings) {
        tweetOptions.reply_settings = replySettings;
      }

      const tweetResponse = await userClient.v2.tweet(
        cleanYouTubeLinksInText(htmlToText(caption)),
        tweetOptions,
      );
      const tweetId = tweetResponse?.data?.id;
      this.loggerService.log(`${url} success`, {
        mediaCount: mediaIds.length,
        tweetId,
      });
      return tweetId;
    } catch (error: unknown) {
      throw this.logAndNormalizeError(url, error);
    }
  }

  @Traced()
  async postTweet(
    organizationId: string,
    brandId: string,
    text: string,
    inReplyToTweetId?: string,
    settings: ChannelTargetSettings = {},
    credentialId?: string,
  ): Promise<string> {
    const url = `TwitterService ${CallerUtil.getCallerName()}`;

    try {
      const credential = await this.resolveCredential(
        organizationId,
        brandId,
        credentialId,
      );
      const accessToken = EncryptionUtil.decrypt(
        requireAccessToken(credential.accessToken),
      );
      const userClient = new TwitterApi(accessToken);
      const tweetOptions: Record<string, unknown> = {};
      if (inReplyToTweetId) {
        tweetOptions.reply = { in_reply_to_tweet_id: inReplyToTweetId };
      }
      const replySettings = inReplyToTweetId
        ? undefined
        : resolveTwitterReplySettings(settings);
      if (replySettings) {
        tweetOptions.reply_settings = replySettings;
      }

      const tweetResponse = await userClient.v2.tweet(
        cleanYouTubeLinksInText(htmlToText(text)),
        tweetOptions,
      );
      const tweetId = tweetResponse?.data?.id;
      this.loggerService.log(`${url} success`, { tweetId });
      return tweetId;
    } catch (error: unknown) {
      throw this.logAndNormalizeError(url, error);
    }
  }

  /**
   * A text quote post: the text plus the quoted post, with no media. The X
   * API accepts `quote_tweet_id` only on some plans; a refusal is thrown for
   * the caller to read.
   */
  @Traced()
  async quoteTweet(
    organizationId: string,
    brandId: string,
    text: string,
    quoteTweetId: string,
    settings: ChannelTargetSettings = {},
    credentialId?: string,
  ): Promise<string> {
    const url = `TwitterService ${CallerUtil.getCallerName()}`;

    try {
      const credential = await this.resolveCredential(
        organizationId,
        brandId,
        credentialId,
      );
      const accessToken = EncryptionUtil.decrypt(
        requireAccessToken(credential.accessToken),
      );
      const userClient = new TwitterApi(accessToken);
      const tweetOptions: Record<string, unknown> = {
        quote_tweet_id: quoteTweetId,
      };
      const replySettings = resolveTwitterReplySettings(settings);
      if (replySettings) {
        tweetOptions.reply_settings = replySettings;
      }
      const tweetResponse = await userClient.v2.tweet(
        cleanYouTubeLinksInText(htmlToText(text)),
        tweetOptions,
      );
      const tweetId = tweetResponse?.data?.id;
      this.loggerService.log(`${url} success`, { quoteTweetId, tweetId });
      return tweetId;
    } catch (error: unknown) {
      throw this.logAndNormalizeError(url, error);
    }
  }

  @Traced()
  async repostTweet(
    organizationId: string,
    brandId: string,
    tweetId: string,
    credentialId?: string,
  ): Promise<{ reposted: boolean; tweetId: string }> {
    const url = `TwitterService ${CallerUtil.getCallerName()}`;

    try {
      const credential = await this.resolveCredential(
        organizationId,
        brandId,
        credentialId,
      );
      const accessToken = EncryptionUtil.decrypt(
        requireAccessToken(credential.accessToken),
      );
      const userClient = new TwitterApi(accessToken);
      const userId = (await userClient.v2.me()).data.id;
      await userClient.v2.retweet(userId, tweetId);
      this.loggerService.log(`${url} success`, { tweetId, userId });
      return { reposted: true, tweetId };
    } catch (error: unknown) {
      throw this.logAndNormalizeError(url, error);
    }
  }

  /**
   * Delete one of the account's own posts on X (DELETE /2/tweets/:id).
   * X answers `deleted: false` when the post was already gone or is not the
   * account's, so the caller reads the flag instead of assuming success.
   */
  @Traced()
  async deleteTweet(
    organizationId: string,
    brandId: string,
    tweetId: string,
    credentialId?: string,
  ): Promise<{ deleted: boolean; tweetId: string }> {
    const url = `TwitterService ${CallerUtil.getCallerName()}`;

    try {
      const credential = await this.resolveCredential(
        organizationId,
        brandId,
        credentialId,
      );
      const accessToken = EncryptionUtil.decrypt(
        requireAccessToken(credential.accessToken),
      );
      const result = await new TwitterApi(accessToken).v2.deleteTweet(tweetId);
      this.loggerService.log(`${url} success`, {
        deleted: result.data.deleted,
        tweetId,
      });
      return { deleted: result.data.deleted === true, tweetId };
    } catch (error: unknown) {
      throw this.logAndNormalizeError(url, error);
    }
  }

  /**
   * Upload an image to X with `media_category: 'tweet_image'` for use as an X
   * Article cover image or inline image entity.
   */
  @Traced()
  async uploadArticleImage(
    organizationId: string,
    brandId: string,
    imageUrl: string,
    credentialId?: string,
    mediaSource: TwitterMediaSource = 'external',
  ): Promise<string> {
    const url = `TwitterService ${CallerUtil.getCallerName()}`;

    try {
      const credential = await this.resolveCredential(
        organizationId,
        brandId,
        credentialId,
      );
      assertMediaUploadScope(credential);
      const accessToken = EncryptionUtil.decrypt(
        requireAccessToken(credential.accessToken),
      );
      const userClient = new TwitterApi(accessToken);
      const { buffer, mediaType } = await downloadTwitterImage(
        imageUrl,
        this.configuredMediaUrl,
        mediaSource,
      );
      const mediaId = await userClient.v2.uploadMedia(buffer, {
        media_category: 'tweet_image',
        media_type: mediaType,
      });
      this.loggerService.log(`${url} success`, { mediaId, mediaType });
      return mediaId;
    } catch (error: unknown) {
      throw this.logAndNormalizeError(url, error);
    }
  }

  /**
   * Create a native X Article draft (`POST /2/articles/draft`). Validates the
   * DraftJS `content_state` against X's OpenAPI schema before sending.
   */
  @Traced()
  async createArticleDraft(
    organizationId: string,
    brandId: string,
    payload: ArticleCreateDraftRequest,
    credentialId?: string,
  ): Promise<CreateXArticleDraftResult> {
    const url = `TwitterService ${CallerUtil.getCallerName()}`;

    try {
      const validated = validateXArticleDraftRequest(payload);
      const credential = await this.resolveCredential(
        organizationId,
        brandId,
        credentialId,
      );
      const accessToken = EncryptionUtil.decrypt(
        requireAccessToken(credential.accessToken),
      );
      const userClient = new TwitterApi(accessToken);
      const response = await userClient.v2.post<XArticleDraftApiResponse>(
        'articles/draft',
        validated,
      );
      const id = response?.data?.id;
      const title = response?.data?.title ?? validated.title;
      if (!id) {
        throw new Error('X API did not return a draft article ID');
      }
      this.loggerService.log(`${url} success`, { articleId: id });
      return { id, title };
    } catch (error: unknown) {
      throw this.logAndNormalizeError(url, error);
    }
  }

  /**
   * Publish an existing X Article draft (`POST /2/articles/{article_id}/publish`).
   * Returns the published seed post ID (`post_id`).
   */
  @Traced()
  async publishArticle(
    organizationId: string,
    brandId: string,
    articleId: string,
    credentialId?: string,
  ): Promise<PublishXArticleResult> {
    const url = `TwitterService ${CallerUtil.getCallerName()}`;

    try {
      const trimmedId = articleId.trim();
      if (!X_ARTICLE_ID_PATTERN.test(trimmedId)) {
        throw new Error(`Invalid X article ID: ${articleId}`);
      }
      const credential = await this.resolveCredential(
        organizationId,
        brandId,
        credentialId,
      );
      const accessToken = EncryptionUtil.decrypt(
        requireAccessToken(credential.accessToken),
      );
      const userClient = new TwitterApi(accessToken);
      const response = await userClient.v2.post<XArticlePublishApiResponse>(
        `articles/${encodeURIComponent(trimmedId)}/publish`,
      );
      const postId = response?.data?.post_id;
      if (!postId) {
        throw new Error('X API did not return a published post ID for article');
      }
      this.loggerService.log(`${url} success`, {
        articleId: trimmedId,
        postId,
      });
      return { postId };
    } catch (error: unknown) {
      throw this.logAndNormalizeError(url, error);
    }
  }
}
