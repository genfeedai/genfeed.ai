import {
  classifyTrendProviderError,
  recordTrendProviderOutcome,
} from '@api/collections/trends/utils/trend-refresh-evidence.util';
import type {
  TwitterTimelinePost,
  TwitterTimelineResponse,
} from '@api/services/integrations/twitter/services/twitter-native-timeline.types';
import { mapTwitterTimeline } from '@api/services/integrations/twitter/services/twitter-native-timeline.util';
import type { ITwitterSearchResult } from '@genfeedai/contracts/interfaces';
import { LoggerService } from '@libs/logger/logger.service';
import { Traced } from '@libs/tracing/traced';
import { CallerUtil } from '@libs/utils/caller/caller.util';
import { TwitterApi } from 'twitter-api-v2';
import {
  TwitterResponseMapper,
  type TwitterSearchResponse,
  type TwitterTrendResponse,
  type TwitterTrendResult,
  type TwitterUserResponse,
  type TwitterUsersResponse,
} from './twitter-response.mapper';

const LEADING_AT_SIGN_PATTERN = /^@/;

interface TwitterApiErrorShape {
  code?: number;
  message?: string;
  status?: number;
}

export interface TwitterResolvedUser {
  description?: string;
  followersCount?: number;
  followingCount?: number;
  id: string;
  name?: string;
  profileImageUrl?: string;
  username: string;
}

export interface TwitterUserTimelineOptions {
  captureBreakoutEvidence?: boolean;
  maxResults?: number;
  excludeReplies?: boolean;
  excludeRetweets?: boolean;
  sinceId?: string;
  /** Decrypted OAuth2 user access token (brand credential). */
  accessToken?: string;
}

export class TwitterReadService {
  constructor(
    private readonly loggerService: LoggerService,
    private readonly responseMapper: TwitterResponseMapper,
    private readonly resolveClient: () => TwitterApi,
  ) {}

  @Traced()
  async searchRecentTweets(
    query: string,
    options: {
      accessToken?: string;
      maxResults?: number;
      /** Only tweets newer than this id (X `since_id`). */
      sinceId?: string;
      sortOrder?: 'relevancy' | 'recency';
    } = {},
  ): Promise<ITwitterSearchResult[]> {
    const url = `TwitterService ${CallerUtil.getCallerName()}`;
    const {
      accessToken,
      maxResults = 10,
      sinceId,
      sortOrder = 'relevancy',
    } = options;
    const client = accessToken
      ? new TwitterApi(accessToken)
      : this.resolveClient();

    try {
      const result = await client.v2.search(query, {
        expansions: 'author_id',
        max_results: maxResults,
        sort_order: sortOrder,
        ...(sinceId ? { since_id: sinceId } : {}),
        'tweet.fields': 'author_id,created_at,public_metrics,entities',
        'user.fields': 'username,name',
      });
      const tweets = this.responseMapper.mapSearchResults(
        result as unknown as TwitterSearchResponse,
      );
      this.loggerService.log(
        `${url} found ${tweets.length} tweets for query "${query}"`,
      );
      return tweets;
    } catch (error: unknown) {
      this.loggerService.error(`${url} failed`, error);
      throw error;
    }
  }

  @Traced()
  async getUserByUsername(
    username: string,
  ): Promise<TwitterResolvedUser | null> {
    const caller = `TwitterService ${CallerUtil.getCallerName()}`;

    try {
      const result = (await this.resolveClient().v2.get(
        `users/by/username/${encodeURIComponent(username.replace(LEADING_AT_SIGN_PATTERN, ''))}`,
        { 'user.fields': 'public_metrics,profile_image_url,description' },
      )) as TwitterUserResponse;
      return this.responseMapper.mapUser(result);
    } catch (error: unknown) {
      this.loggerService.error(`${caller} failed`, error);
      throw error;
    }
  }

  @Traced()
  async getUserTimelineByUsername(
    username: string,
    options: TwitterUserTimelineOptions = {},
  ): Promise<TwitterTimelinePost[]> {
    const caller = `TwitterService ${CallerUtil.getCallerName()}`;
    const cleanUsername = username.replace(LEADING_AT_SIGN_PATTERN, '');
    const maxResults = Math.min(Math.max(options.maxResults ?? 25, 5), 100);
    const client = options.accessToken
      ? new TwitterApi(options.accessToken)
      : this.resolveClient();

    try {
      const userResult = (await client.v2.get(
        `users/by/username/${encodeURIComponent(cleanUsername)}`,
        { 'user.fields': 'public_metrics,profile_image_url' },
      )) as TwitterUserResponse;
      const user = this.responseMapper.mapUser(userResult);
      if (!user) {
        return [];
      }

      const exclude: string[] = [];
      if (options.excludeReplies) {
        exclude.push('replies');
      }
      if (options.excludeRetweets) {
        exclude.push('retweets');
      }

      const params: Record<string, string | number | string[]> = {
        expansions: 'author_id,attachments.media_keys',
        max_results: maxResults,
        'media.fields': 'type,url,preview_image_url,variants',
        'tweet.fields':
          options.captureBreakoutEvidence && options.accessToken
            ? 'created_at,public_metrics,organic_metrics,author_id,referenced_tweets,in_reply_to_user_id,attachments'
            : 'created_at,public_metrics,author_id,referenced_tweets,in_reply_to_user_id,attachments',
        'user.fields': 'username,name,public_metrics,profile_image_url',
      };
      if (exclude.length > 0) {
        params.exclude = exclude;
      }
      if (options.sinceId) {
        params.since_id = options.sinceId;
      }

      const result = (await client.v2.get(
        `users/${user.id}/tweets`,
        params,
      )) as TwitterTimelineResponse;

      return mapTwitterTimeline(
        result,
        user,
        this.responseMapper,
        Boolean(options.captureBreakoutEvidence),
      );
    } catch (error: unknown) {
      this.loggerService.error(`${caller} failed for @${cleanUsername}`, error);
      throw error;
    }
  }

  @Traced()
  async getUsers(
    path: string,
    maxResults = 10,
  ): Promise<TwitterResolvedUser[]> {
    const caller = `TwitterService ${CallerUtil.getCallerName()}`;

    try {
      const result = (await this.resolveClient().v2.get(path, {
        max_results: Math.min(maxResults, 100),
        'user.fields': 'public_metrics',
      })) as TwitterUsersResponse;
      return this.responseMapper.mapUsers(result);
    } catch (error: unknown) {
      this.loggerService.error(`${caller} failed`, error);
      throw error;
    }
  }

  @Traced()
  async getTrends(
    organizationId?: string,
    brandId?: string,
    woeid = 23424977,
  ): Promise<TwitterTrendResult[]> {
    const url = `TwitterService ${CallerUtil.getCallerName()}`;

    try {
      const response = (await this.resolveClient().v2.get(
        `trends/by/woeid/${woeid}`,
        { max_trends: 10, 'trend.fields': 'trend_name,tweet_count' },
      )) as TwitterTrendResponse;
      return this.responseMapper.mapTrends(response, organizationId, brandId);
    } catch (error: unknown) {
      recordTrendProviderOutcome(
        'native_failed',
        classifyTrendProviderError(error),
      );
      const errorObject = error as TwitterApiErrorShape;
      const isAccessLevelError =
        errorObject?.code === 453 ||
        errorObject?.status === 403 ||
        Boolean(
          errorObject?.message &&
            (errorObject.message.includes('access level') ||
              errorObject.message.includes('453') ||
              errorObject.message.includes('different access level')),
        );

      if (isAccessLevelError) {
        // An empty result here makes trends look healthy, so the failure is
        // logged as an error (and reaches Sentry) rather than a warning.
        this.loggerService.error(
          `${url} requires X API credits (PAYG). Returning empty results.`,
          error,
          {
            code: errorObject?.code,
            solution:
              'Add X API credits to your Developer Console: https://docs.x.com/x-api/getting-started/pricing',
            status: errorObject?.status,
          },
        );
      } else {
        this.loggerService.error(`${url} failed`, error);
      }
      return [];
    }
  }
}
