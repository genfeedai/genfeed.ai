import { CredentialRefreshTargetMissingException } from '@api/collections/credentials/credential-refresh-rejected.exception';
import type { ProviderVerificationPage } from '@api/services/integrations/publishers/interfaces/publish-verification.interface';
import { PROVIDER_VERIFICATION_REQUEST_TIMEOUT_MS } from '@api/services/integrations/publishers/publisher-verification.util';
import {
  parseYoutubeUploadsPlaylistPage,
  parseYoutubeVideoVerificationItems,
  YOUTUBE_VERIFICATION_PAGE_SIZE,
} from '@api/services/integrations/publishers/publisher-youtube-verification-pages.util';
import { asYoutubeRequestAuth } from '@api/services/integrations/youtube/services/modules/youtube-api-auth.util';
import { isYoutubePermissionDeniedError } from '@api/services/integrations/youtube/services/modules/youtube-api-failure.util';
import { YoutubeAuthService } from '@api/services/integrations/youtube/services/modules/youtube-auth.service';
import { lazyYoutubeClient } from '@api/services/integrations/youtube/utils/youtube-client.util';
import type { youtube_v3 } from '@googleapis/youtube';
import { ConfigService } from '@libs/config/config.service';
import { LoggerService } from '@libs/logger/logger.service';
import { Traced } from '@libs/tracing/traced';
import { CallerUtil } from '@libs/utils/caller/caller.util';
import { Injectable } from '@nestjs/common';

const ISO8601_DURATION_PATTERN = /PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?/;

export interface YoutubeVideoMetadata {
  id: string;
  channelId?: string;
  title?: string;
  description?: string;
  duration?: number;
  viewCount?: number;
  likeCount?: number;
  publishedAt?: Date;
  categoryId?: string;
  tags?: string[];
}

export interface YoutubeOwnedPlaylist {
  id: string;
  itemCount?: number;
  privacyStatus?: string;
  title: string;
}

/** `playlists.list` returns up to 50 a page; 200 covers any channel a creator picks from. */
const OWNED_PLAYLIST_PAGE_SIZE = 50;
const OWNED_PLAYLIST_MAX_PAGES = 4;

@Traced()
@Injectable()
export class YoutubeMetadataService {
  private readonly constructorName = this.constructor.name;
  private readonly youtubeAPI = lazyYoutubeClient({ version: 'v3' });
  private readonly youtubeDataAPI: () => Promise<youtube_v3.Youtube>;
  private readonly isApiKeySet: boolean;

  constructor(
    private readonly loggerService: LoggerService,
    private readonly youtubeAuthService: YoutubeAuthService,
    private readonly configService: ConfigService,
  ) {
    const apiKey = this.configService.get<string>('YOUTUBE_API_KEY');
    const auth =
      typeof apiKey === 'string' && apiKey.trim().length > 0
        ? apiKey
        : undefined;
    this.isApiKeySet = auth !== undefined;
    this.youtubeDataAPI = lazyYoutubeClient({
      auth,
      version: 'v3',
    });
  }

  async getVideoMetadata(
    videoId: string,
  ): Promise<YoutubeVideoMetadata | null> {
    const url = `${this.constructorName} ${CallerUtil.getCallerName()}`;

    try {
      const response = await (await this.youtubeDataAPI()).videos.list({
        id: [videoId],
        part: ['snippet', 'statistics', 'contentDetails'],
      });

      const video = response.data.items?.[0];
      if (!video) {
        this.loggerService.warn(`${url} video not found`, { videoId });
        return null;
      }

      return this.toVideoMetadata(videoId, video);
    } catch (error: unknown) {
      // A refused read is a video this key cannot see, not a fault in our
      // service. Callers fall back to the connected channel or tell the person
      // the video is not readable, so it is a warning.
      if (isYoutubePermissionDeniedError(error)) {
        this.loggerService.warn(`${url} skipped: YouTube denied access`, {
          videoId,
        });
      } else {
        this.loggerService.error(`${url} failed`, error, { videoId });
      }
      return null;
    }
  }

  /** Whether `YOUTUBE_API_KEY` is configured, so key-based reads can work. */
  isApiKeyConfigured(): boolean {
    return this.isApiKeySet;
  }

  /**
   * Reads one video as a connected channel, for deployments without
   * `YOUTUBE_API_KEY` and for the channel's own unlisted or private videos.
   * Returns null when the video is not visible to that channel. Throws when the
   * channel's credential is missing, revoked or cannot be refreshed, so the
   * caller can tell a reconnect problem from a missing video.
   */
  async getVideoMetadataAsChannel(
    organizationId: string,
    brandId: string,
    videoId: string,
    credentialId?: string,
  ): Promise<YoutubeVideoMetadata | null> {
    const auth = asYoutubeRequestAuth(
      await this.youtubeAuthService.refreshToken(
        organizationId,
        brandId,
        credentialId,
      ),
    );
    const response = await (await this.youtubeAPI()).videos.list({
      auth,
      id: [videoId],
      part: ['snippet', 'statistics', 'contentDetails'],
    });
    const video = response.data.items?.[0];
    return video ? this.toVideoMetadata(videoId, video) : null;
  }

  /**
   * Replaces the title and description of a video the connected channel owns.
   * `videos.update` clears every snippet field that is not sent and resets the
   * audio language, so the current snippet is read first and sent back with
   * only the title and description changed. Throws when the video is not
   * visible to the channel or YouTube refuses the update.
   */
  async updateVideoText(
    organizationId: string,
    brandId: string,
    videoId: string,
    changes: { description: string; title: string },
    credentialId?: string,
  ): Promise<void> {
    const url = `${this.constructorName} ${CallerUtil.getCallerName()}`;
    const auth = asYoutubeRequestAuth(
      await this.youtubeAuthService.refreshToken(
        organizationId,
        brandId,
        credentialId,
      ),
    );
    const current = await (await this.youtubeAPI()).videos.list({
      auth,
      id: [videoId],
      part: ['snippet'],
    });
    const snippet = current.data.items?.[0]?.snippet;
    if (!snippet?.categoryId) {
      throw new Error('YouTube video not found for the connected channel');
    }
    await (await this.youtubeAPI()).videos.update({
      auth,
      part: ['snippet'],
      requestBody: {
        id: videoId,
        snippet: {
          categoryId: snippet.categoryId,
          defaultAudioLanguage: snippet.defaultAudioLanguage ?? undefined,
          defaultLanguage: snippet.defaultLanguage ?? undefined,
          description: changes.description,
          tags: snippet.tags ?? undefined,
          title: changes.title,
        },
      },
    });
    this.loggerService.log(`${url} succeeded`, { videoId });
  }

  async getVideoStatus(
    organizationId: string,
    brandId: string,
    videoId: string,
    credentialId?: string,
  ): Promise<{
    privacyStatus: 'public' | 'private' | 'unlisted';
    publishAt?: string;
    uploadStatus?: string;
  }> {
    const url = `${this.constructorName} ${CallerUtil.getCallerName()}`;

    try {
      this.loggerService.log(`${url} started`);

      const auth = asYoutubeRequestAuth(
        await this.youtubeAuthService.refreshToken(
          organizationId,
          brandId,
          credentialId,
        ),
      );

      const response = await (await this.youtubeAPI()).videos.list({
        auth,
        id: [videoId],
        part: ['status'],
      });

      const video = response.data.items?.[0];

      if (!video?.status) {
        throw new Error('Video not found or status not available');
      }

      const result = {
        privacyStatus: video.status.privacyStatus as
          | 'public'
          | 'private'
          | 'unlisted',
        publishAt: video.status.publishAt ?? undefined,
        uploadStatus: video.status.uploadStatus ?? undefined,
      };

      this.loggerService.log(`${url} completed`, result);

      return result;
    } catch (error: unknown) {
      if (error instanceof CredentialRefreshTargetMissingException) {
        // The channel was disconnected or removed: an expected account state
        // the scheduled status check handles by skipping the post, not a fault.
        this.loggerService.warn(`${url} has no connected credential`, {
          brandId,
          organizationId,
        });
        throw error;
      }
      this.loggerService.error(`${url} failed`, error);
      throw error;
    }
  }

  /**
   * One page of the channel's uploads since the attempt began, with the title,
   * description and processing state of each, read as the channel the publish
   * ran as. Quota is 2-3 units a page. `channels.list` is read every time so a
   * channel that is no longer the credential's stays unknown.
   */
  async listPublishVerificationPage(
    organizationId: string,
    brandId: string,
    credentialId: string,
    expectedChannelId: string,
    attemptStartedAt: Date,
    cursor?: string,
  ): Promise<ProviderVerificationPage> {
    const auth = asYoutubeRequestAuth(
      await this.youtubeAuthService.refreshToken(
        organizationId,
        brandId,
        credentialId,
      ),
    );
    const options = {
      maxRedirects: 0,
      timeout: PROVIDER_VERIFICATION_REQUEST_TIMEOUT_MS,
    };

    const channels = await (await this.youtubeAPI()).channels.list(
      { auth, mine: true, part: ['contentDetails'] },
      options,
    );
    const channel = channels.data.items?.find(
      (item) => item.id === expectedChannelId,
    );
    const uploadsPlaylistId =
      channel?.contentDetails?.relatedPlaylists?.uploads;
    if (!uploadsPlaylistId) {
      throw new Error('YouTube verification channel unavailable or changed');
    }

    const playlist = await (await this.youtubeAPI()).playlistItems.list(
      {
        auth,
        maxResults: YOUTUBE_VERIFICATION_PAGE_SIZE,
        pageToken: cursor,
        part: ['snippet', 'contentDetails'],
        playlistId: uploadsPlaylistId,
      },
      options,
    );
    const page = parseYoutubeUploadsPlaylistPage(
      playlist.data,
      attemptStartedAt,
    );
    if (page.entries.length === 0) {
      return { items: [], nextCursor: page.nextCursor };
    }

    const videos = await (await this.youtubeAPI()).videos.list(
      {
        auth,
        id: page.entries.map((entry) => entry.videoId),
        maxResults: YOUTUBE_VERIFICATION_PAGE_SIZE,
        part: ['snippet', 'status'],
      },
      options,
    );
    return {
      items: parseYoutubeVideoVerificationItems(page.entries, videos.data),
      nextCursor: page.nextCursor,
    };
  }

  /**
   * The playlists owned by the connected channel, for the post's playlist
   * picker. Reads as the channel (`mine`), so another channel's playlists are
   * never offered, and a failure is thrown rather than turned into an empty
   * list: the caller shows the real state and keeps the draft.
   */
  async listOwnedPlaylists(
    organizationId: string,
    brandId: string,
    credentialId?: string,
  ): Promise<YoutubeOwnedPlaylist[]> {
    const auth = asYoutubeRequestAuth(
      await this.youtubeAuthService.refreshToken(
        organizationId,
        brandId,
        credentialId,
      ),
    );
    const playlists: YoutubeOwnedPlaylist[] = [];
    let pageToken: string | undefined;
    for (let page = 0; page < OWNED_PLAYLIST_MAX_PAGES; page += 1) {
      const response = await (await this.youtubeAPI()).playlists.list({
        auth,
        maxResults: OWNED_PLAYLIST_PAGE_SIZE,
        mine: true,
        pageToken,
        part: ['snippet', 'status', 'contentDetails'],
      });
      for (const item of response.data.items ?? []) {
        if (!item.id) continue;
        playlists.push({
          id: item.id,
          itemCount: item.contentDetails?.itemCount ?? undefined,
          privacyStatus: item.status?.privacyStatus ?? undefined,
          title: item.snippet?.title?.trim() || item.id,
        });
      }
      pageToken = response.data.nextPageToken ?? undefined;
      if (!pageToken) break;
    }
    return playlists;
  }

  private toVideoMetadata(
    videoId: string,
    video: youtube_v3.Schema$Video,
  ): YoutubeVideoMetadata {
    return {
      channelId: video.snippet?.channelId || undefined,
      categoryId: video.snippet?.categoryId || undefined,
      description: video.snippet?.description || undefined,
      duration: this.parseDuration(video.contentDetails?.duration || ''),
      id: videoId,
      likeCount: video.statistics?.likeCount
        ? Number(video.statistics.likeCount)
        : undefined,
      publishedAt: video.snippet?.publishedAt
        ? new Date(video.snippet.publishedAt)
        : undefined,
      tags: video.snippet?.tags || undefined,
      title: video.snippet?.title || undefined,
      viewCount: video.statistics?.viewCount
        ? Number(video.statistics.viewCount)
        : undefined,
    };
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
