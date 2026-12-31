import { normalizeProviderText } from '@api/helpers/utils/provider-text/provider-text.util';
import type {
  ApifyNormalizedTikTokComment,
  ApifySoundData,
  ApifyTikTokComment,
  ApifyTikTokVideo,
  ApifyVideoData,
  TikTokSearchDateFilter,
} from '@api/services/integrations/apify/interfaces/apify.interfaces';
import { ApifyBaseService } from '@api/services/integrations/apify/services/modules/apify-base.service';
import { ResearchCollectionRunner } from '@api/services/research-access/research-collection-runner.service';
import type { SocialSourceResearchContext } from '@api/services/source-collector/source-collector.types';
import { Traced } from '@libs/tracing/traced';
import { Injectable } from '@nestjs/common';

const LEADING_HASH_PATTERN = /^#/;
const VIDEO_ID_PATTERN = /\/(?:video|photo)\/(\d+)/;
/** Three tags at eight each: the 24 videos the sounds are read from. */
const TIKTOK_RESULTS_PER_TAG = 8;
/** Drop multi-year evergreen clips from global trending video refreshes. */
const TIKTOK_TRENDING_MAX_AGE_DAYS = 30;
const TIKTOK_TRENDING_MAX_AGE_MS =
  TIKTOK_TRENDING_MAX_AGE_DAYS * 24 * 60 * 60 * 1000;

/**
 * ApifyTikTokService
 *
 * Handles all TikTok-related Apify scraping operations:
 * trends, videos, sounds, comments, user videos, and hashtag search.
 */
@Traced()
@Injectable()
export class ApifyTikTokService {
  private readonly constructorName: string = String(this.constructor.name);

  constructor(
    private readonly baseService: ApifyBaseService,
    private readonly runner: ResearchCollectionRunner,
  ) {}

  /**
   * The videos behind both the videos dataset and the sounds dataset: one
   * billed run per refresh instead of one for each.
   */
  private pullTrendingVideos(): Promise<ApifyVideoData[]> {
    return this.baseService.shareRun('tiktok-trending-videos', async () => {
      const rawVideos = await this.baseService.runActor<ApifyTikTokVideo>(
        this.baseService.ACTORS.TIKTOK_SCRAPER,
        {
          hashtags: ['trending', 'fyp', 'viral'],
          oldestPostDateUnified: `${TIKTOK_TRENDING_MAX_AGE_DAYS} days`,
          resultsPerPage: TIKTOK_RESULTS_PER_TAG,
        },
      );
      const cutoffMs = Date.now() - TIKTOK_TRENDING_MAX_AGE_MS;
      return this.normalizeTikTokVideos(rawVideos).filter(
        (video) =>
          !video.publishedAt || video.publishedAt.getTime() >= cutoffMs,
      );
    });
  }

  /**
   * Get TikTok trending videos: the most viewed of the refresh's shared pull.
   */
  async getTikTokVideos(limit: number = 50): Promise<ApifyVideoData[]> {
    try {
      const videos = await this.pullTrendingVideos();
      return [...videos]
        .sort((a, b) => (b.viewCount ?? 0) - (a.viewCount ?? 0))
        .slice(0, limit);
    } catch (error: unknown) {
      this.baseService.logFailure(
        `${this.constructorName}.getTikTokVideos failed`,
        error,
      );
      throw error;
    }
  }

  /**
   * Get TikTok trending sounds
   */
  async getTikTokSounds(limit: number = 50): Promise<ApifySoundData[]> {
    try {
      // TikTok sounds are extracted from the same trending videos
      const videos = await this.pullTrendingVideos();

      // Extract unique sounds
      const soundMap = new Map<string, ApifySoundData>();

      const seenVideos = new Set<string>();
      for (const video of videos) {
        if (seenVideos.has(video.externalId)) continue;
        seenVideos.add(video.externalId);
        if (!video.soundId) {
          continue;
        }
        const existing = soundMap.get(video.soundId);
        if (existing) {
          existing.usageCount += 1;
          existing.viralityScore = Math.max(
            existing.viralityScore,
            video.viralScore,
          );
          if ((existing.examples?.length ?? 0) < 3)
            existing.examples?.push(video);
        } else {
          soundMap.set(video.soundId, {
            authorName: video.soundAuthorName,
            coverUrl: video.soundCoverUrl,
            duration: video.soundDuration,
            examples: [video],
            playUrl: video.soundPlayUrl,
            growthRate: 0,
            platform: 'tiktok',
            soundId: video.soundId,
            soundName: video.soundName || 'Unknown',
            usageCount: 1,
            usageCountScope: 'observed',
            viralityScore: Math.min(100, video.viralScore),
          });
        }
      }

      return Array.from(soundMap.values())
        .sort((a, b) => b.usageCount - a.usageCount)
        .slice(0, limit);
    } catch (error: unknown) {
      this.baseService.logFailure(
        `${this.constructorName}.getTikTokSounds failed`,
        error,
      );
      throw error;
    }
  }

  /**
   * Get comments on a TikTok video
   * Used to find comments to reply to
   */
  async getTikTokVideoComments(
    videoUrl: string,
    options?: { limit?: number },
  ): Promise<ApifyNormalizedTikTokComment[]> {
    try {
      const input = {
        commentsPerPost: options?.limit || 50,
        postURLs: [videoUrl],
      };

      const rawComments = await this.baseService.runActor<ApifyTikTokComment>(
        this.baseService.ACTORS.TIKTOK_COMMENT_SCRAPER,
        input,
      );

      return this.normalizeTikTokComments(rawComments);
    } catch (error: unknown) {
      this.baseService.logFailure(
        `${this.constructorName}.getTikTokVideoComments failed`,
        error,
      );
      return [];
    }
  }

  /**
   * Get recent videos from a TikTok user
   * Used to monitor accounts
   */
  async getTikTokUserVideos(
    username: string,
    options?: { limit?: number },
    researchContext?: SocialSourceResearchContext,
  ): Promise<ApifyTikTokVideo[]> {
    // Hard-fail when Apify is not configured so Following sync cannot look
    // "successful" with zero posts after a silent skip.
    const token = researchContext ? undefined : this.baseService.getApiToken();
    if (!researchContext && !token) {
      throw new Error(
        'APIFY_API_TOKEN is not configured — cannot scrape TikTok timelines',
      );
    }

    try {
      const input = {
        profiles: [username],
        resultsPerPage: options?.limit || 20,
      };

      const rawVideos = await (researchContext
        ? this.runner.run<ApifyTikTokVideo>(
            researchContext.organizationId,
            this.baseService.ACTORS.TIKTOK_SCRAPER,
            input,
            { tokenMode: 'hosted-only', requestScope: 'social-source-hosted' },
          )
        : this.baseService.runActor<ApifyTikTokVideo>(
            this.baseService.ACTORS.TIKTOK_SCRAPER,
            input,
          ));

      return rawVideos;
    } catch (error: unknown) {
      this.baseService.logFailure(
        `${this.constructorName}.getTikTokUserVideos failed for @${username}`,
        error,
      );
      throw error;
    }
  }

  /**
   * Fetch one TikTok video/photo post by its canonical URL (single-post import).
   * Hard-fails without a token or when the post cannot be resolved so the
   * import flow never reports an empty success.
   */
  async getTikTokVideoByUrl(
    videoUrl: string,
    researchContext?: SocialSourceResearchContext,
  ): Promise<ApifyTikTokVideo> {
    const token = researchContext ? undefined : this.baseService.getApiToken();
    if (!researchContext && !token) {
      throw new Error(
        'APIFY_API_TOKEN is not configured — cannot scrape TikTok posts',
      );
    }

    const input = {
      postURLs: [videoUrl],
      resultsPerPage: 1,
    };

    const rawVideos = await (researchContext
      ? this.runner.run<ApifyTikTokVideo>(
          researchContext.organizationId,
          this.baseService.ACTORS.TIKTOK_SCRAPER,
          input,
          { tokenMode: 'hosted-only', requestScope: 'social-source-hosted' },
        )
      : this.baseService.runActor<ApifyTikTokVideo>(
          this.baseService.ACTORS.TIKTOK_SCRAPER,
          input,
        ));

    const video = rawVideos[0];
    if (!video?.id) {
      throw new Error(
        'TikTok post not found via Apify — it may be deleted or private',
      );
    }
    return video;
  }

  /**
   * Search TikTok videos by hashtag
   */
  async searchTikTokByHashtag(
    hashtag: string,
    options?: { limit?: number },
  ): Promise<ApifyTikTokVideo[]> {
    try {
      const input = {
        hashtags: [hashtag.replace(LEADING_HASH_PATTERN, '')],
        resultsPerPage: options?.limit || 50,
      };

      const rawVideos = await this.baseService.runActor<ApifyTikTokVideo>(
        this.baseService.ACTORS.TIKTOK_SCRAPER,
        input,
      );

      return rawVideos;
    } catch (error: unknown) {
      this.baseService.logFailure(
        `${this.constructorName}.searchTikTokByHashtag failed for #${hashtag}`,
        error,
      );
      return [];
    }
  }

  /**
   * Search TikTok for the given queries (the "Top" results a person sees when
   * searching the app) and return normalized videos. Without a date filter the
   * actor searches all time, so the same long-lived videos come back every run.
   * Billed to the organization through the hosted research runner when a
   * context is given.
   */
  async searchTikTokByQueries(
    queries: string[],
    options?: { dateFilter?: TikTokSearchDateFilter; limit?: number },
    researchContext?: SocialSourceResearchContext,
  ): Promise<ApifyVideoData[]> {
    const searchQueries = queries.map((query) => query.trim()).filter(Boolean);
    if (searchQueries.length === 0) {
      return [];
    }

    try {
      const input = {
        resultsPerPage: Math.max(
          1,
          Math.ceil((options?.limit || 30) / searchQueries.length),
        ),
        searchQueries,
        searchSection: '',
        ...(options?.dateFilter
          ? { videoSearchDateFilter: options.dateFilter }
          : {}),
      };

      const rawVideos = await (researchContext?.organizationId
        ? this.runner.run<ApifyTikTokVideo>(
            researchContext.organizationId,
            this.baseService.ACTORS.TIKTOK_SCRAPER,
            input,
            { tokenMode: 'hosted-only', requestScope: 'social-source-hosted' },
          )
        : this.baseService.runActor<ApifyTikTokVideo>(
            this.baseService.ACTORS.TIKTOK_SCRAPER,
            input,
          ));

      return this.normalizeTikTokVideos(rawVideos).map((video, index) => ({
        ...video,
        nicheQuery: rawVideos[index]?.searchQuery || searchQueries[0],
      }));
    } catch (error: unknown) {
      this.baseService.logFailure(
        `${this.constructorName}.searchTikTokByQueries failed`,
        error,
      );
      throw error;
    }
  }

  private normalizeTikTokVideos(videos: ApifyTikTokVideo[]): ApifyVideoData[] {
    return videos.map((video) => {
      const viewCount = video.playCount || 0;
      const likeCount = video.diggCount || 0;
      const commentCount = video.commentCount || 0;
      const shareCount = video.shareCount || 0;
      const publishedAt = video.createTime
        ? new Date(video.createTime * 1000)
        : undefined;

      const metrics = this.baseService.calculateEngagementMetrics(
        viewCount,
        likeCount,
        commentCount,
        shareCount,
        publishedAt,
      );

      return {
        commentCount,
        creatorHandle:
          video.authorMeta?.name || video.authorMeta?.nickName || 'unknown',
        creatorId: video.authorMeta?.id,
        description: normalizeProviderText(video.text),
        duration: video.videoMeta?.duration,
        engagementRate: metrics.engagementRate,
        externalId: video.id,
        hashtags:
          video.hashtags?.map((h: { name?: string }) => h.name || '') || [],
        hook: normalizeProviderText(video.text, 50),
        likeCount,
        platform: 'tiktok',
        publishedAt,
        shareCount,
        soundId: video.musicMeta?.musicId,
        soundName: video.musicMeta?.musicName,
        soundPlayUrl: video.musicMeta?.playUrl,
        soundCoverUrl:
          video.musicMeta?.coverMediumUrl || video.musicMeta?.coverUrl,
        soundAuthorName: video.musicMeta?.musicAuthor,
        soundDuration: video.musicMeta?.duration,
        thumbnailUrl:
          video.videoMeta?.coverUrl || video.videoMeta?.originalCoverUrl,
        title: normalizeProviderText(video.text, 100),
        velocity: metrics.velocity,
        videoUrl: video.webVideoUrl,
        viewCount,
        viralScore: metrics.viralScore,
      };
    });
  }

  private normalizeTikTokComments(
    comments: ApifyTikTokComment[],
  ): ApifyNormalizedTikTokComment[] {
    return comments
      .filter((comment) => Boolean(comment.cid))
      .map((comment) => ({
        authorAvatarUrl: comment.avatarThumbnail,
        authorId: comment.uid || '',
        authorUsername: comment.uniqueId || '',
        createdAt: comment.createTimeISO
          ? new Date(comment.createTimeISO)
          : new Date(),
        id: comment.cid,
        metrics: {
          likes: comment.diggCount || 0,
          replies: comment.replyCommentTotal || 0,
        },
        text: comment.text,
        videoId: comment.videoWebUrl?.match(VIDEO_ID_PATTERN)?.[1],
      }));
  }
}
