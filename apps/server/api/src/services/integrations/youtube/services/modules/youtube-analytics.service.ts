import { AnalyticsBatch } from '@api/analytics/analytics-batch';
import {
  asYoutubeRequestAuth,
  type YoutubeRequestAuth,
} from '@api/services/integrations/youtube/services/modules/youtube-api-auth.util';
import { YoutubeAuthService } from '@api/services/integrations/youtube/services/modules/youtube-auth.service';
import { lazyYoutubeClient } from '@api/services/integrations/youtube/utils/youtube-client.util';
import {
  getYoutubeErrorCode,
  readSafeYoutubeProviderReason,
} from '@api/services/integrations/youtube/utils/youtube-error.util';
import { YoutubeChannelMissingError } from '@api/services/integrations/youtube/utils/youtube-oauth-verify.util';
import type { IYouTubeVideoStats } from '@genfeedai/contracts/interfaces';
import {
  captureLearningMetrics,
  type LearningMetrics,
} from '@genfeedai/contracts/interfaces/analytics/content-learning.interface';
import { readRecordOrNull } from '@genfeedai/utils/data/extract.util';
import { LoggerService } from '@libs/logger/logger.service';
import { Traced } from '@libs/tracing/traced';
import { CallerUtil } from '@libs/utils/caller/caller.util';
import { Injectable } from '@nestjs/common';
import type { OAuth2Client } from 'google-auth-library';

const ISO8601_DURATION_PATTERN = /PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?/;

@Traced()
@Injectable()
export class YoutubeAnalyticsService {
  private readonly constructorName = this.constructor.name;
  private readonly youtubeAPI = lazyYoutubeClient({ version: 'v3' });

  constructor(
    private readonly authService: YoutubeAuthService,
    private readonly loggerService: LoggerService,
  ) {}

  async getChannelDetails(
    organizationId: string,
    brandId: string,
    authOrSkipRefresh?: OAuth2Client | boolean | unknown,
    credentialId?: string,
  ): Promise<unknown> {
    const url = `${this.constructorName} ${CallerUtil.getCallerName()}`;

    try {
      let auth: YoutubeRequestAuth;
      if (typeof authOrSkipRefresh === 'boolean') {
        this.loggerService.log(
          `${url} started (skipRefresh ignored for safety)`,
          { organizationId },
        );
        auth = asYoutubeRequestAuth(
          await this.authService.refreshToken(
            organizationId,
            brandId,
            credentialId,
          ),
        );
      } else if (authOrSkipRefresh) {
        this.loggerService.log(`${url} started with per-request auth`, {
          organizationId,
        });
        auth = authOrSkipRefresh as YoutubeRequestAuth;
      } else {
        this.loggerService.log(`${url} started`, { organizationId });
        auth = asYoutubeRequestAuth(
          await this.authService.refreshToken(
            organizationId,
            brandId,
            credentialId,
          ),
        );
      }

      const response = await (await this.youtubeAPI()).channels.list({
        auth,
        maxResults: 50,
        mine: true,
        part: ['snippet', 'statistics', 'brandingSettings'],
      });

      if (!response.data.items || response.data.items.length === 0) {
        throw new YoutubeChannelMissingError();
      }

      if (response.data.items.length > 1) {
        // The Credential model has no JSON metadata/settings column to persist
        // the full channel list against, so we log the ambiguity and fall back
        // to the first channel returned by the API.
        this.loggerService.warn(`${url} multiple channels found for account`, {
          channelCount: response.data.items.length,
          channels: response.data.items.map((item) => ({
            id: item.id,
            title: item.snippet?.title,
          })),
          organizationId,
        });
      }

      const channel = response.data.items[0];
      const snippet = channel.snippet;
      const statistics = channel.statistics;
      const branding = channel.brandingSettings;

      if (!snippet || !statistics || !branding) {
        throw new Error('Failed to get channel details');
      }

      const channelDetails = {
        branding: {
          channel: branding?.channel,
          image: branding?.image,
        },
        country: snippet.country,
        customUrl: snippet.customUrl,
        defaultLanguage: snippet.defaultLanguage,
        description: snippet.description,
        id: channel.id,
        publishedAt: snippet.publishedAt,
        statistics: {
          hiddenSubscriberCount: statistics.hiddenSubscriberCount,
          subscriberCount: parseInt(statistics.subscriberCount || '0', 10),
          videoCount: parseInt(statistics.videoCount || '0', 10),
          viewCount: parseInt(statistics.viewCount || '0', 10),
        },
        thumbnails: snippet.thumbnails,
        title: snippet.title,
      };

      this.loggerService.log(`${url} completed`, { channelId: channel.id });

      return channelDetails;
    } catch (error: unknown) {
      if (error instanceof YoutubeChannelMissingError) {
        // The account simply has no channel: a state the user resolves on
        // YouTube, not a provider fault to open an error group for.
        this.loggerService.warn(`${url} found no channel`, { organizationId });
        throw error;
      }
      const httpStatus = getYoutubeErrorCode(error);
      const providerReason = readSafeYoutubeProviderReason(error);
      this.loggerService.error(`${url} failed`, {
        ...(httpStatus !== undefined ? { httpStatus } : {}),
        ...(providerReason ? { providerReason } : {}),
      });
      throw error;
    }
  }

  /**
   * Whether the login still opens the channel it was connected to. An owner can
   * list their own private videos, so a video missing for them is gone.
   */
  async isAccountReadable(
    organizationId: string,
    brandId: string,
    credentialId: string,
  ): Promise<boolean> {
    try {
      const [connectedId, channel] = await Promise.all([
        this.authService.getConnectedChannelId(
          organizationId,
          brandId,
          credentialId,
        ),
        this.getChannelDetails(
          organizationId,
          brandId,
          undefined,
          credentialId,
        ),
      ]);
      return (
        connectedId !== undefined &&
        readRecordOrNull(channel)?.id === connectedId
      );
    } catch {
      // getChannelDetails logged the reason. A channel that cannot be read
      // proves nothing about its videos.
      return false;
    }
  }

  async getMediaAnalytics(
    organizationId: string,
    brandId: string,
    videoId: string,
    credentialId: string,
  ) {
    const results = await this.getMediaAnalyticsBatch(
      organizationId,
      brandId,
      [videoId],
      credentialId,
    );

    const result = results.get(videoId);
    if (!result) {
      throw new Error('Statistics not found');
    }

    return result;
  }

  async getMediaAnalyticsBatch(
    organizationId: string,
    brandId: string,
    videoIds: string[],
    credentialId: string,
  ): Promise<
    AnalyticsBatch<IYouTubeVideoStats & { learningMetrics?: LearningMetrics }>
  > {
    const url = `${this.constructorName} ${CallerUtil.getCallerName()}`;

    if (videoIds.length === 0) {
      return new AnalyticsBatch();
    }

    if (videoIds.length > 50) {
      throw new Error('YouTube API supports maximum 50 video IDs per request');
    }

    try {
      const auth = asYoutubeRequestAuth(
        await this.authService.refreshToken(
          organizationId,
          brandId,
          credentialId,
        ),
      );

      const videoData = await (await this.youtubeAPI()).videos.list({
        auth,
        id: videoIds,
        part: ['id', 'statistics', 'contentDetails', 'snippet'],
      });

      const results = new AnalyticsBatch<
        IYouTubeVideoStats & { learningMetrics?: LearningMetrics }
      >();
      // YouTube leaves a video out of the list when it does not exist or this
      // login may not see it.
      const listedIds = new Set(videoData.data.items?.map((item) => item.id));
      for (const id of videoIds) {
        if (!listedIds.has(id)) results.missingIds.add(id);
      }

      for (const item of videoData.data.items || []) {
        if (!item?.id || !item?.statistics) {
          continue;
        }

        const duration = this.parseDuration(
          item.contentDetails?.duration || '',
        );
        const mediaType = duration <= 60 ? 'short' : 'video';

        const views = Number(item.statistics.viewCount || 0);
        const totalEngagements =
          Number(item.statistics.likeCount || 0) +
          Number(item.statistics.commentCount || 0) +
          Number(item.statistics.favoriteCount || 0);
        const engagementRate = views > 0 ? (totalEngagements / views) * 100 : 0;

        const observed = Object.fromEntries(
          Object.entries(item.statistics).map(([key, value]) => [
            key,
            value == null ? undefined : Number(value),
          ]),
        );
        results.set(item.id, {
          learningMetrics: captureLearningMetrics(observed, {
            videoViews: 'viewCount',
            likes: 'likeCount',
            comments: 'commentCount',
          }),
          comments: Number(item.statistics.commentCount || 0),
          dislikes: item.statistics.dislikeCount
            ? Number(item.statistics.dislikeCount)
            : undefined,
          duration,
          engagementRate:
            engagementRate > 0 ? Number(engagementRate.toFixed(2)) : undefined,
          favorites: item.statistics.favoriteCount
            ? Number(item.statistics.favoriteCount)
            : undefined,
          likes: Number(item.statistics.likeCount || 0),
          mediaType,
          views,
        });
      }

      this.loggerService.log(
        `${url} success - fetched analytics for ${results.size} videos`,
      );

      return results;
    } catch (error: unknown) {
      const httpStatus = getYoutubeErrorCode(error);
      const providerReason = readSafeYoutubeProviderReason(error);
      this.loggerService.error(`${url} failed`, {
        ...(httpStatus !== undefined ? { httpStatus } : {}),
        ...(providerReason ? { providerReason } : {}),
      });
      throw error;
    }
  }

  private parseDuration(duration: string): number {
    const match = duration.match(ISO8601_DURATION_PATTERN);
    if (!match) {
      return 0;
    }

    const hours = parseInt(match[1] || '0', 10);
    const minutes = parseInt(match[2] || '0', 10);
    const seconds = parseInt(match[3] || '0', 10);

    return hours * 3600 + minutes * 60 + seconds;
  }
}
