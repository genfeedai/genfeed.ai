import type { TwitterConversationReply } from '@api/services/integrations/twitter/services/twitter-tweet.types';
import { CredentialPlatform } from '@genfeedai/contracts';
import type {
  BreakoutExposureEvidence,
  BreakoutExposureMetric,
  ITwitterSearchResult,
} from '@genfeedai/contracts/interfaces';
import {
  captureLearningMetrics,
  type LearningMetrics,
} from '@genfeedai/contracts/interfaces/analytics/content-learning.interface';
import { Injectable } from '@nestjs/common';

interface TwitterTrendItem {
  trend_name: string;
  tweet_count?: number | null;
}

/** `GET /2/trends/by/woeid/:woeid`. */
export interface TwitterTrendResponse {
  data?: TwitterTrendItem[];
}

export interface TwitterTrendResult {
  brandId?: string;
  growthRate: number;
  mentions: number;
  organizationId?: string;
  platform: CredentialPlatform;
  topic: string;
  url: string;
}

export interface TwitterUserSummary {
  id: string;
  username: string;
  description?: string;
  name?: string;
  profile_image_url?: string;
  public_metrics?: {
    followers_count?: number;
    following_count?: number;
  };
}

export interface TwitterUserResponse {
  data?: TwitterUserSummary;
}

export interface TwitterUsersResponse {
  data?: TwitterUserSummary[];
}

export interface TwitterMappedUser {
  description?: string;
  followersCount?: number;
  followingCount?: number;
  id: string;
  name?: string;
  profileImageUrl?: string;
  username: string;
}

interface TwitterSearchAuthor {
  id: string;
  name: string;
  username: string;
}

interface TwitterSearchTweet {
  author_id?: string;
  created_at?: string;
  id: string;
  public_metrics?: {
    like_count?: number;
    quote_count?: number;
    reply_count?: number;
    retweet_count?: number;
  };
  text: string;
}

/** `GET /2/tweets/search/recent` for one `conversation_id`. */
export interface TwitterConversationResponse {
  data?: Array<{
    author_id?: string;
    created_at?: string;
    id: string;
    in_reply_to_user_id?: string;
    public_metrics?: {
      like_count?: number;
      reply_count?: number;
      retweet_count?: number;
    };
    referenced_tweets?: Array<{ id: string; type: string }>;
    text?: string;
  }>;
  includes?: {
    users?: Array<{
      id: string;
      name?: string;
      public_metrics?: { followers_count?: number };
      username?: string;
    }>;
  };
}

export interface TwitterSearchResponse {
  data?: {
    data?: TwitterSearchTweet[];
  };
  includes?: {
    users?: TwitterSearchAuthor[];
  };
}

interface TwitterMetrics {
  bookmark_count?: number;
  impression_count?: number;
  like_count?: number;
  quote_count?: number;
  reply_count?: number;
  retweet_count?: number;
  view_count?: number;
}

export interface TwitterMediaItem {
  media_key?: string;
  public_metrics?: {
    view_count?: number;
  };
  type: string;
}

interface TwitterAnalyticsTweet {
  attachments?: {
    media_keys?: string[];
  };
  id?: string;
  non_public_metrics?: TwitterMetrics;
  organic_metrics?: TwitterMetrics;
  promoted_metrics?: TwitterMetrics;
  public_metrics?: TwitterMetrics;
}

export interface TwitterAnalyticsResponse {
  data?: TwitterAnalyticsTweet[];
  /** Per-post problems X reports next to the posts it did return. */
  errors?: unknown[];
  /** Authenticated account follower count from `users/me`, when available. */
  followersCount?: number;
  includes?: {
    media?: TwitterMediaItem[];
  };
  /**
   * The authenticated account's pinned post. `undefined` means the lookup did
   * not run or failed; `null` means the account has no pinned post.
   */
  pinnedTweetId?: string | null;
  /** Posts X said do not exist, set only when it also confirmed the login. */
  missingTweetIds?: string[];
}

export interface TwitterAnalyticsResult {
  breakoutExposures?: Partial<
    Record<BreakoutExposureMetric, BreakoutExposureEvidence>
  >;
  followersCount?: number;
  learningMetrics?: LearningMetrics;
  bookmarks?: number;
  comments: number;
  engagementRate?: number;
  impressions?: number;
  likes: number;
  mediaType?: 'text' | 'image' | 'video' | 'mixed';
  quotes?: number;
  retweets?: number;
  views: number;
}

@Injectable()
export class TwitterResponseMapper {
  mapSearchResults(result: TwitterSearchResponse): ITwitterSearchResult[] {
    const authors = new Map(
      (result.includes?.users ?? []).map((user) => [
        user.id,
        { name: user.name, username: user.username },
      ]),
    );

    return (result.data?.data ?? [])
      .map((tweet) => {
        const author = authors.get(tweet.author_id ?? '');
        const metrics = tweet.public_metrics ?? {};
        const likes = metrics.like_count ?? 0;
        const retweets = metrics.retweet_count ?? 0;

        return {
          ...(tweet.author_id ? { authorId: tweet.author_id } : {}),
          authorName: author?.name ?? 'Unknown',
          authorUsername: author?.username ?? 'unknown',
          createdAt: tweet.created_at ?? new Date().toISOString(),
          engagement: likes + retweets,
          id: tweet.id,
          likes,
          quotes: metrics.quote_count ?? 0,
          replies: metrics.reply_count ?? 0,
          retweets,
          text: tweet.text,
        };
      })
      .sort((left, right) => right.engagement - left.engagement);
  }

  /** The replies of a conversation, without its root post. */
  mapConversationReplies(
    result: TwitterConversationResponse,
    rootTweetId: string,
  ): TwitterConversationReply[] {
    const usersById = new Map(
      (result.includes?.users ?? []).map((user) => [user.id, user]),
    );

    return (result.data ?? [])
      .filter((tweet) => tweet.id !== rootTweetId)
      .map((tweet) => {
        const author = usersById.get(tweet.author_id ?? '');
        const repliedTo = tweet.referenced_tweets?.find(
          (ref) => ref.type === 'replied_to',
        );
        return {
          authorFollowersCount: author?.public_metrics?.followers_count,
          authorId: tweet.author_id,
          authorName: author?.name,
          authorUsername: author?.username,
          createdAt: tweet.created_at ? new Date(tweet.created_at) : undefined,
          id: tweet.id,
          inReplyToId: repliedTo?.id ?? rootTweetId,
          inReplyToUserId: tweet.in_reply_to_user_id,
          metrics: tweet.public_metrics
            ? {
                comments: tweet.public_metrics.reply_count ?? 0,
                likes: tweet.public_metrics.like_count ?? 0,
                shares: tweet.public_metrics.retweet_count ?? 0,
              }
            : undefined,
          text: tweet.text ?? '',
        };
      });
  }

  mapUser(result: TwitterUserResponse): TwitterMappedUser | null {
    return result.data ? this.mapUserSummary(result.data) : null;
  }

  mapUsers(result: TwitterUsersResponse): TwitterMappedUser[] {
    return (result.data ?? []).map((user) => this.mapUserSummary(user));
  }

  mapTrends(
    result: TwitterTrendResponse | null | undefined,
    organizationId?: string,
    brandId?: string,
  ): TwitterTrendResult[] {
    return (result?.data ?? []).slice(0, 10).map((trend) => {
      const mentions = trend.tweet_count || 0;

      return {
        brandId,
        growthRate: this.calculateGrowthRate(mentions),
        mentions,
        organizationId,
        platform: CredentialPlatform.TWITTER,
        topic: trend.trend_name,
        url: `https://x.com/search?q=${encodeURIComponent(trend.trend_name)}`,
      };
    });
  }

  mapAnalytics(result: TwitterAnalyticsResponse): TwitterAnalyticsResult {
    return this.mapTweetAnalytics(
      result.data?.[0],
      result.includes?.media ?? [],
      result.pinnedTweetId,
      result.followersCount,
    );
  }

  mapAnalyticsBatch(
    result: TwitterAnalyticsResponse,
  ): Map<string, TwitterAnalyticsResult> {
    const mediaByKey = new Map<string, TwitterMediaItem>();
    for (const media of result.includes?.media ?? []) {
      if (media.media_key) {
        mediaByKey.set(media.media_key, media);
      }
    }

    const analyticsByTweet = new Map<string, TwitterAnalyticsResult>();
    for (const tweet of result.data ?? []) {
      if (!tweet.id) {
        continue;
      }

      const media = (tweet.attachments?.media_keys ?? []).flatMap((key) => {
        const item = mediaByKey.get(key);
        return item ? [item] : [];
      });

      analyticsByTweet.set(
        tweet.id,
        this.mapTweetAnalytics(
          tweet,
          media,
          result.pinnedTweetId,
          result.followersCount,
        ),
      );
    }

    return analyticsByTweet;
  }

  private calculateGrowthRate(tweetVolume: number): number {
    if (tweetVolume === 0) {
      return 0;
    }

    return Math.round(Math.min((tweetVolume / 1_000_000) * 100, 100));
  }

  private mapTweetAnalytics(
    tweet: TwitterAnalyticsTweet | undefined,
    media: TwitterMediaItem[],
    pinnedTweetId?: string | null,
    followersCount?: number,
  ): TwitterAnalyticsResult {
    const metrics = tweet?.public_metrics ?? {};
    const nonPublicMetrics = tweet?.non_public_metrics ?? {};
    const organicMetrics = tweet?.organic_metrics ?? {};
    const mediaType = this.resolveMediaType(media);
    const videoViews =
      mediaType === 'video'
        ? media.find((item) => item.type === 'video')?.public_metrics
            ?.view_count
        : undefined;
    const learningMetrics = captureLearningMetrics(
      {
        ...metrics,
        ...nonPublicMetrics,
        ...organicMetrics,
        view_count: videoViews ?? metrics.view_count,
        ...this.learningProvenance(tweet, pinnedTweetId),
      },
      {
        views: 'view_count',
        impressions: 'impression_count',
        likes: 'like_count',
        comments: 'reply_count',
        shares: 'retweet_count',
        saves: 'bookmark_count',
      },
    );
    const impressions = learningMetrics.metrics.impressions?.value;
    const totalEngagements =
      (metrics.like_count || 0) +
      (metrics.retweet_count || 0) +
      (metrics.reply_count || 0) +
      (metrics.quote_count || 0);
    const engagementRate =
      impressions !== undefined && impressions > 0
        ? (totalEngagements / impressions) * 100
        : 0;

    return {
      breakoutExposures: {
        impressions: this.postExposureEvidence(tweet, 'impression_count'),
        // Read actual post fields. Media views measure asset reuse across
        // posts and remain separate from this post's exposure evidence.
        views: this.postExposureEvidence(tweet, 'view_count'),
      },
      learningMetrics,
      bookmarks: metrics.bookmark_count || 0,
      comments: metrics.reply_count || 0,
      engagementRate:
        engagementRate > 0 ? Number(engagementRate.toFixed(2)) : undefined,
      ...(followersCount === undefined ? {} : { followersCount }),
      impressions,
      likes: metrics.like_count || 0,
      mediaType,
      quotes: metrics.quote_count || 0,
      retweets: metrics.retweet_count || 0,
      views: learningMetrics.metrics.views?.value ?? 0,
    };
  }

  /**
   * Learning rewards only count organic, unpinned posts, and treat an
   * unproven flag as ineligible, so each flag is set only when X proved it.
   * Promoted metrics exist only for promoted posts, and private metrics are
   * served only to the author's own user token, so a post that returned
   * private metrics without promoted ones was organic. A post served without
   * private metrics leaves `isPaid` unknown.
   */
  private learningProvenance(
    tweet: TwitterAnalyticsTweet | undefined,
    pinnedTweetId: string | null | undefined,
  ): { isPaid?: boolean; isPinned?: boolean } {
    if (!tweet?.id) {
      return {};
    }

    const hasPrivateMetrics =
      tweet.non_public_metrics != null || tweet.organic_metrics != null;
    let isPaid: boolean | undefined;
    if (tweet.promoted_metrics != null) {
      isPaid = true;
    } else if (hasPrivateMetrics) {
      isPaid = false;
    }

    return {
      ...(isPaid === undefined ? {} : { isPaid }),
      ...(pinnedTweetId === undefined
        ? {}
        : { isPinned: tweet.id === pinnedTweetId }),
    };
  }

  private postExposureEvidence(
    tweet: TwitterAnalyticsTweet | undefined,
    metric: 'impression_count' | 'view_count',
  ): BreakoutExposureEvidence {
    const groups = [
      ['organic_metrics', 'organic', tweet?.organic_metrics],
      ['non_public_metrics', 'aggregate', tweet?.non_public_metrics],
      ['public_metrics', 'aggregate', tweet?.public_metrics],
    ] as const;
    for (const [group, scope, metrics] of groups) {
      if (metrics?.[metric] === undefined) continue;
      const value = metrics[metric];
      return Number.isSafeInteger(value) && value >= 0
        ? {
            availability: 'observed',
            value,
            source: `twitter:post:${group}.${metric}`,
            scope,
          }
        : {
            availability: 'unavailable',
            value: null,
            source: `twitter:post:${group}.${metric}`,
            scope,
          };
    }
    return {
      availability: 'unavailable',
      value: null,
      source: `twitter:post:${metric}`,
      scope: 'unknown',
    };
  }

  private mapUserSummary(user: TwitterUserSummary): TwitterMappedUser {
    return {
      ...(user.description ? { description: user.description } : {}),
      followersCount: user.public_metrics?.followers_count,
      ...(user.public_metrics?.following_count !== undefined
        ? { followingCount: user.public_metrics.following_count }
        : {}),
      id: user.id,
      name: user.name,
      ...(user.profile_image_url
        ? { profileImageUrl: user.profile_image_url }
        : {}),
      username: user.username,
    };
  }

  private resolveMediaType(
    media: TwitterMediaItem[],
  ): TwitterAnalyticsResult['mediaType'] {
    if (media.length === 0) {
      return 'text';
    }

    const mediaTypes = new Set(media.map((item) => item.type));
    if (mediaTypes.size > 1) {
      return 'mixed';
    }
    if (mediaTypes.has('video') || mediaTypes.has('animated_gif')) {
      return 'video';
    }
    if (mediaTypes.has('photo')) {
      return 'image';
    }

    return 'text';
  }
}
