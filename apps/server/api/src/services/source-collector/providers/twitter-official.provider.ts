import { TwitterService } from '@api/services/integrations/twitter/services/twitter.service';
import type { SourceTimelineProvider } from '@api/services/source-collector/source-collector.interface';
import type {
  CollectedSourcePost,
  SourceCollectContext,
  SourceCollectResult,
} from '@api/services/source-collector/source-collector.types';
import { normalizeSourcePostFlags } from '@api/services/source-collector/source-post-flags';
import type { SocialPostUrlReference } from '@genfeedai/contracts';
import { SocialSourcePlatform } from '@genfeedai/contracts';
import type {
  BreakoutExposureEvidence,
  BreakoutExposureMetric,
} from '@genfeedai/contracts/interfaces';
import type { LearningFormat } from '@genfeedai/contracts/interfaces/analytics/content-learning.interface';
import { Traced } from '@libs/tracing/traced';
import { Injectable } from '@nestjs/common';

/**
 * Official X API provider. Tries brand OAuth2 user token first, then app bearer.
 * Implemented as two logical providers via {@link mode}.
 */
@Traced()
@Injectable()
export class TwitterBrandOAuthProvider implements SourceTimelineProvider {
  readonly name = 'brand-oauth' as const;
  readonly platforms = [SocialSourcePlatform.TWITTER] as const;

  constructor(private readonly twitterService: TwitterService) {}

  async canCollect(
    platform: SocialSourcePlatform,
    context: SourceCollectContext,
  ): Promise<boolean> {
    if (platform !== SocialSourcePlatform.TWITTER) {
      return false;
    }
    if (!context.organizationId || !context.brandId) {
      return false;
    }
    const token = await this.twitterService.resolveBrandUserAccessToken(
      context.organizationId,
      context.brandId,
      context.credentialId,
    );
    return Boolean(token);
  }

  async collectTimeline(
    platform: SocialSourcePlatform,
    handle: string,
    context: SourceCollectContext,
  ): Promise<SourceCollectResult> {
    if (!context.organizationId || !context.brandId) {
      throw new Error(
        'Brand OAuth provider requires organizationId and brandId',
      );
    }
    const accessToken = await this.twitterService.resolveBrandUserAccessToken(
      context.organizationId,
      context.brandId,
      context.credentialId,
    );
    if (!accessToken) {
      throw new Error('No brand X OAuth token available');
    }

    const posts = await this.twitterService.getUserTimelineByUsername(handle, {
      accessToken,
      ...(context.captureBreakoutEvidence
        ? { captureBreakoutEvidence: true }
        : {}),
      excludeReplies: !context.includeReplies,
      excludeRetweets: !context.includeReposts,
      maxResults: context.limit ?? 25,
      sinceId: context.sinceId,
    });

    return {
      handle,
      platform,
      posts: posts.map(mapOfficialTweet),
      provider: 'brand-oauth',
    };
  }

  async collectPost(
    reference: SocialPostUrlReference,
    context: SourceCollectContext,
  ): Promise<SourceCollectResult> {
    if (!context.organizationId || !context.brandId) {
      throw new Error(
        'Brand OAuth provider requires organizationId and brandId',
      );
    }
    const tweet = await this.twitterService.getTweetById(reference.postId, {
      brandId: context.brandId,
      credentialId: context.credentialId,
      organizationId: context.organizationId,
    });

    return {
      handle: tweet.authorUsername ?? reference.authorHandle ?? '',
      platform: SocialSourcePlatform.TWITTER,
      posts: [mapSingleTweet(tweet)],
      provider: 'brand-oauth',
    };
  }
}

@Traced()
@Injectable()
export class TwitterAppBearerProvider implements SourceTimelineProvider {
  readonly name = 'app-bearer' as const;
  readonly platforms = [SocialSourcePlatform.TWITTER] as const;

  constructor(private readonly twitterService: TwitterService) {}

  async canCollect(platform: SocialSourcePlatform): Promise<boolean> {
    return (
      platform === SocialSourcePlatform.TWITTER &&
      this.twitterService.hasAppBearer()
    );
  }

  async collectTimeline(
    platform: SocialSourcePlatform,
    handle: string,
    context: SourceCollectContext,
  ): Promise<SourceCollectResult> {
    const posts = await this.twitterService.getUserTimelineByUsername(handle, {
      excludeReplies: !context.includeReplies,
      excludeRetweets: !context.includeReposts,
      maxResults: context.limit ?? 25,
      sinceId: context.sinceId,
    });

    return {
      handle,
      platform,
      posts: posts.map(mapOfficialTweet),
      provider: 'app-bearer',
    };
  }

  /** Public lists only: the app's own bearer cannot open a private list. */
  async collectList(
    listId: string,
    context: SourceCollectContext,
  ): Promise<SourceCollectResult> {
    const posts = await this.twitterService.getListTimeline(listId, {
      excludeRetweets: !context.includeReposts,
      maxResults: context.limit ?? 25,
      sinceId: context.sinceId,
    });

    return {
      handle: listId,
      platform: SocialSourcePlatform.TWITTER,
      posts: posts.map(mapOfficialTweet),
      provider: 'app-bearer',
    };
  }

  async resolveListName(listId: string): Promise<string | null> {
    return this.twitterService.getListName(listId);
  }

  async collectPost(
    reference: SocialPostUrlReference,
  ): Promise<SourceCollectResult> {
    const tweet = await this.twitterService.getTweetById(reference.postId);

    return {
      handle: tweet.authorUsername ?? reference.authorHandle ?? '',
      platform: SocialSourcePlatform.TWITTER,
      posts: [mapSingleTweet(tweet)],
      provider: 'app-bearer',
    };
  }
}

function mapSingleTweet(tweet: {
  authorId?: string;
  authorUsername?: string;
  createdAt?: string;
  id: string;
  likeCount?: number;
  replyCount?: number;
  retweetCount?: number;
  text: string;
  url: string;
}): CollectedSourcePost {
  return {
    ...normalizeSourcePostFlags(tweet),
    authorId: tweet.authorId,
    authorUsername: tweet.authorUsername,
    contentType: 'tweet',
    contentUrl: tweet.url,
    createdAt: tweet.createdAt ? new Date(tweet.createdAt) : undefined,
    id: tweet.id,
    metrics: {
      comments: tweet.replyCount,
      likes: tweet.likeCount,
      shares: tweet.retweetCount,
    },
    platform: SocialSourcePlatform.TWITTER,
    text: tweet.text,
  };
}

function mapOfficialTweet(tweet: {
  nativeAuthorVerified?: boolean;
  nativeFormat?: LearningFormat;
  attachmentMediaKeys?: string[];
  breakoutExposures?: Partial<
    Record<BreakoutExposureMetric, BreakoutExposureEvidence>
  >;
  contentType?: 'image' | 'tweet' | 'video';
  mediaUrls?: string[];
  compactVideoUrl?: string;
  thumbnailUrl?: string;
  id: string;
  text: string;
  createdAt?: Date;
  authorId?: string;
  authorUsername?: string;
  authorName?: string;
  authorAvatarUrl?: string;
  authorFollowersCount?: number;
  isRetweet: boolean;
  inReplyToId: string | null;
  conversationId?: string;
  inReplyToPostId?: string;
  quotedPostId?: string;
  language?: string;
  metrics?: {
    likes?: number;
    comments?: number;
    shares?: number;
    views?: number;
  };
}): CollectedSourcePost {
  return {
    authorAvatarUrl: tweet.authorAvatarUrl,
    authorDisplayName: tweet.authorName,
    authorFollowersCount: tweet.authorFollowersCount,
    ...normalizeSourcePostFlags(tweet),
    authorId: tweet.authorId,
    authorUsername: tweet.authorUsername,
    contentType: tweet.contentType ?? 'tweet',
    ...(tweet.breakoutExposures
      ? {
          breakoutExposures: tweet.breakoutExposures,
          nativeFormat: tweet.nativeFormat,
          nativeAuthorVerified: tweet.nativeAuthorVerified,
          attachmentMediaKeys: tweet.attachmentMediaKeys,
        }
      : {}),
    contentUrl: tweet.authorUsername
      ? `https://x.com/${tweet.authorUsername}/status/${tweet.id}`
      : undefined,
    createdAt: tweet.createdAt,
    id: tweet.id,
    inReplyToId: tweet.inReplyToId,
    ...(tweet.conversationId ? { conversationId: tweet.conversationId } : {}),
    ...(tweet.inReplyToPostId
      ? { inReplyToPostId: tweet.inReplyToPostId }
      : {}),
    ...(tweet.quotedPostId ? { quotedPostId: tweet.quotedPostId } : {}),
    isRepost: tweet.isRetweet,
    ...(tweet.language ? { language: tweet.language } : {}),
    ...(tweet.compactVideoUrl
      ? { compactVideoUrl: tweet.compactVideoUrl }
      : {}),
    mediaUrls: tweet.mediaUrls,
    metrics: tweet.metrics,
    platform: SocialSourcePlatform.TWITTER,
    text: tweet.text,
    thumbnailUrl: tweet.thumbnailUrl,
  };
}
