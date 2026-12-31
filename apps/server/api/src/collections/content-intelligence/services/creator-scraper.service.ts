import type { CreatorAnalysisDocument } from '@api/collections/content-intelligence/schemas/creator-analysis.schema';
import { ContentIntelligenceService } from '@api/collections/content-intelligence/services/content-intelligence.service';
import { ApifyService } from '@api/services/integrations/apify/services/apify.service';
import { runWithDefaultApifyCaller } from '@api/services/integrations/apify/utils/apify-caller.context';
import { TwitterService } from '@api/services/integrations/twitter/services/twitter.service';
import {
  ContentIntelligencePlatform,
  CreatorAnalysisStatus,
} from '@genfeedai/contracts';
import {
  extractBoolean,
  extractFirstString,
  extractHashtags,
  extractStringArray,
} from '@genfeedai/utils/data/extract.util';
import { LoggerService } from '@libs/logger/logger.service';
import { Traced } from '@libs/tracing/traced';
import { Injectable } from '@nestjs/common';

export interface ScrapedPost {
  id: string;
  text: string;
  url?: string;
  mediaUrl?: string;
  mediaType?: 'image' | 'video';
  publishedAt: Date;
  likes: number;
  comments: number;
  shares: number;
  views: number;
  engagementRate: number;
  hashtags: string[];
}

interface ScrapedCreatorProfile {
  handle: string;
  displayName: string;
  avatarUrl?: string;
  bio?: string;
  followerCount: number;
  followingCount: number;
}

export interface ScrapeResult {
  profile: ScrapedCreatorProfile;
  posts: ScrapedPost[];
}

/** Apify curious_coder/linkedin-profile-scraper profile result */
interface LinkedInProfileResult {
  fullName?: string;
  firstName?: string;
  headline?: string;
  profilePicture?: string;
  followersCount?: number;
  connectionsCount?: number;
  posts?: LinkedInPostData[];
}

/** Apify curious_coder/linkedin-profile-scraper post data */
interface LinkedInPostData {
  text?: string;
  postUrl?: string;
  postedAt?: string;
  reactionCount?: number;
  commentCount?: number;
  shareCount?: number;
  impressionCount?: number;
}

interface InstagramPostData {
  id: string;
  caption?: string;
  commentsCount?: number;
  hashtags?: string[];
  likesCount?: number;
  timestamp?: string;
  url?: string;
  videoPlayCount?: number;
}

interface InstagramProfileResult {
  biography?: string;
  followersCount?: number;
  followsCount?: number;
  fullName?: string;
  profilePicUrl?: string;
}

interface TikTokAuthorData {
  avatar?: string;
  fans?: number;
  following?: number;
  nickName?: string;
  signature?: string;
}

interface TikTokHashtagData {
  name?: string;
}

interface TikTokVideoData {
  authorMeta?: TikTokAuthorData;
  commentCount?: number;
  createTime?: number;
  diggCount?: number;
  hashtags?: TikTokHashtagData[];
  id: string;
  playCount?: number;
  shareCount?: number;
  text?: string;
  webVideoUrl?: string;
}

@Traced()
@Injectable()
export class CreatorScraperService {
  private readonly constructorName = this.constructor.name;

  constructor(
    private readonly apifyService: ApifyService,
    private readonly twitterService: TwitterService,
    private readonly contentIntelligenceService: ContentIntelligenceService,
    private readonly logger: LoggerService,
  ) {}

  async scrapeCreator(
    creatorId: string,
    organizationId: string,
  ): Promise<ScrapeResult | null> {
    const creator = await this.contentIntelligenceService.findOne({
      id: creatorId,
      organizationId,
    });

    if (!creator) {
      this.logger.error(`${this.constructorName}: Creator not found`, {
        creatorId,
      });
      return null;
    }

    const creatorHandle = this.readOptionalCreatorString(creator, 'handle');
    const creatorPlatform = this.readOptionalCreatorPlatform(creator);
    const creatorMaxPosts = this.readCreatorMaxPosts(creator);

    try {
      if (!creatorHandle) {
        throw new Error('Creator handle is missing');
      }

      if (!creatorPlatform) {
        throw new Error('Unsupported platform: unknown');
      }

      // Update status to scraping
      await this.contentIntelligenceService.updateStatus(
        creatorId,
        organizationId,
        CreatorAnalysisStatus.SCRAPING,
      );

      let result: ScrapeResult;

      switch (creatorPlatform) {
        case ContentIntelligencePlatform.TWITTER:
          result = await this.scrapeTwitter(creatorHandle, creatorMaxPosts);
          break;
        case ContentIntelligencePlatform.LINKEDIN:
          result = await this.scrapeLinkedIn(creatorHandle, creatorMaxPosts);
          break;
        case ContentIntelligencePlatform.INSTAGRAM:
          result = await this.scrapeInstagram(creatorHandle, creatorMaxPosts);
          break;
        case ContentIntelligencePlatform.TIKTOK:
          result = await this.scrapeTikTok(creatorHandle, creatorMaxPosts);
          break;
        default:
          throw new Error(`Unsupported platform: ${creatorPlatform}`);
      }

      // Update creator profile with scraped data
      await this.contentIntelligenceService.updateCreatorProfile(
        creatorId,
        organizationId,
        {
          avatarUrl: result.profile.avatarUrl,
          bio: result.profile.bio,
          displayName: result.profile.displayName,
          followerCount: result.profile.followerCount,
          followingCount: result.profile.followingCount,
        },
      );

      // Update status to analyzing
      await this.contentIntelligenceService.updateStatus(
        creatorId,
        organizationId,
        CreatorAnalysisStatus.ANALYZING,
      );

      return result;
    } catch (error: unknown) {
      const errorMessage =
        error instanceof Error ? error.message : 'Unknown error';
      this.logger.error(`${this.constructorName}: Scraping failed`, {
        creatorId,
        error: errorMessage,
        handle: creatorHandle,
        platform: creatorPlatform,
      });

      await this.contentIntelligenceService.updateStatus(
        creatorId,
        organizationId,
        CreatorAnalysisStatus.FAILED,
        errorMessage,
      );

      return null;
    }
  }

  private readObjectRecord(value: unknown): Record<string, unknown> | null {
    return value && typeof value === 'object'
      ? (value as Record<string, unknown>)
      : null;
  }

  private readCreatorField(
    creator: CreatorAnalysisDocument,
    field: string,
  ): unknown {
    const creatorRecord = creator as Record<string, unknown>;
    if (field in creatorRecord) {
      return creatorRecord[field];
    }

    const data = this.readObjectRecord(creatorRecord.data);
    return data?.[field];
  }

  private readOptionalCreatorPlatform(
    creator: CreatorAnalysisDocument,
  ): ContentIntelligencePlatform | undefined {
    const platform = this.readCreatorField(creator, 'platform');

    if (
      typeof platform === 'string' &&
      Object.values(ContentIntelligencePlatform).includes(
        platform as ContentIntelligencePlatform,
      )
    ) {
      return platform as ContentIntelligencePlatform;
    }

    return undefined;
  }

  private readOptionalCreatorString(
    creator: CreatorAnalysisDocument,
    field: string,
  ): string | undefined {
    const value = this.readCreatorField(creator, field);
    return typeof value === 'string' && value.trim().length > 0
      ? value
      : undefined;
  }

  private readCreatorMaxPosts(creator: CreatorAnalysisDocument): number {
    const scrapeConfig = this.readObjectRecord(
      this.readCreatorField(creator, 'scrapeConfig'),
    );
    const maxPosts = scrapeConfig?.maxPosts;

    return typeof maxPosts === 'number' && Number.isFinite(maxPosts)
      ? maxPosts
      : 100;
  }

  async scrapeByPlatform(
    platform: ContentIntelligencePlatform,
    handle: string,
    maxPosts: number,
  ): Promise<ScrapeResult> {
    switch (platform) {
      case ContentIntelligencePlatform.TWITTER:
        return this.scrapeTwitter(handle, maxPosts);
      case ContentIntelligencePlatform.LINKEDIN:
        return this.scrapeLinkedIn(handle, maxPosts);
      case ContentIntelligencePlatform.INSTAGRAM:
        return this.scrapeInstagram(handle, maxPosts);
      case ContentIntelligencePlatform.TIKTOK:
        return this.scrapeTikTok(handle, maxPosts);
      default:
        throw new Error(`Unsupported platform: ${platform}`);
    }
  }

  private async scrapeTwitter(
    handle: string,
    maxPosts: number,
  ): Promise<ScrapeResult> {
    this.logger.log(`${this.constructorName}: Scraping Twitter`, {
      handle,
      maxPosts,
    });

    try {
      // The official X API returns at most 100 posts per request.
      const [user, tweets] = await Promise.all([
        this.twitterService.getUserByUsername(handle),
        this.twitterService.getUserTimelineByUsername(handle, {
          maxResults: Math.min(maxPosts, 100),
        }),
      ]);

      const profile: ScrapedCreatorProfile = {
        avatarUrl: user?.profileImageUrl,
        bio: user?.description,
        displayName: user?.name || handle,
        followerCount: user?.followersCount || 0,
        followingCount: user?.followingCount ?? 0,
        handle,
      };

      // X enforces a 5-post minimum per request, so trim to the configured cap.
      const posts: ScrapedPost[] = tweets.slice(0, maxPosts).map((tweet) => {
        const likes = tweet.metrics?.likes || 0;
        const comments = tweet.metrics?.comments || 0;
        const shares = tweet.metrics?.shares || 0;
        // The timeline carries no view counts, so views are estimated from likes.
        const views = likes * 10;
        const engagementRate =
          views > 0 ? ((likes + comments + shares) / views) * 100 : 0;

        return {
          comments,
          engagementRate: Math.round(engagementRate * 100) / 100,
          hashtags: extractHashtags(tweet.text),
          id: tweet.id,
          likes,
          publishedAt: tweet.createdAt ?? new Date(),
          shares,
          text: tweet.text,
          url: `https://twitter.com/${handle}/status/${tweet.id}`,
          views,
        };
      });

      return { posts, profile };
    } catch (error) {
      this.logger.error(`${this.constructorName}: Twitter scrape failed`, {
        error,
        handle,
      });
      throw error;
    }
  }

  private async scrapeLinkedIn(
    handle: string,
    maxPosts: number,
  ): Promise<ScrapeResult> {
    this.logger.log(`${this.constructorName}: Scraping LinkedIn`, {
      handle,
      maxPosts,
    });

    try {
      const results = await runWithDefaultApifyCaller(
        'content-intelligence.creator-scraper',
        () =>
          this.apifyService.runActor<LinkedInProfileResult>(
            'curious_coder/linkedin-profile-scraper',
            {
              maxPosts,
              profileUrls: [`https://linkedin.com/in/${handle}`],
              proxyConfiguration: { useApifyProxy: true },
            },
          ),
      );

      const profileData = results[0];
      const profile: ScrapedCreatorProfile = {
        avatarUrl: profileData?.profilePicture,
        bio: profileData?.headline,
        displayName: profileData?.fullName || handle,
        followerCount: profileData?.followersCount || 0,
        followingCount: profileData?.connectionsCount || 0,
        handle,
      };

      const scrapedPosts: ScrapedPost[] = (profileData?.posts || []).map(
        (post: LinkedInPostData) => {
          const likes = post.reactionCount || 0;
          const comments = post.commentCount || 0;
          const shares = post.shareCount || 0;
          const views = post.impressionCount || likes * 20;
          const engagementRate =
            views > 0 ? ((likes + comments + shares) / views) * 100 : 0;

          return {
            comments,
            engagementRate: Math.round(engagementRate * 100) / 100,
            hashtags: extractHashtags(post.text || ''),
            id: post.postUrl || String(Date.now()),
            likes,
            publishedAt: new Date(post.postedAt || Date.now()),
            shares,
            text: post.text || '',
            url: post.postUrl,
            views,
          };
        },
      );

      return { posts: scrapedPosts, profile };
    } catch (error) {
      this.logger.error(`${this.constructorName}: LinkedIn scrape failed`, {
        error,
        handle,
      });
      throw error;
    }
  }

  private async scrapeInstagram(
    handle: string,
    maxPosts: number,
  ): Promise<ScrapeResult> {
    this.logger.log(`${this.constructorName}: Scraping Instagram`, {
      handle,
      maxPosts,
    });

    try {
      const directUrls = [`https://www.instagram.com/${handle}/`];
      // Posts carry no follower count or bio: those are a read of their own.
      const [[userInfo], rows] = await runWithDefaultApifyCaller(
        'content-intelligence.creator-scraper',
        () =>
          Promise.all([
            this.apifyService.runActor<InstagramProfileResult>(
              'apify/instagram-scraper',
              { directUrls, resultsLimit: 1, resultsType: 'details' },
            ),
            this.apifyService.runActor<InstagramPostData>(
              'apify/instagram-scraper',
              { directUrls, resultsLimit: maxPosts, resultsType: 'posts' },
            ),
          ]),
      );

      const profile: ScrapedCreatorProfile = {
        avatarUrl: userInfo?.profilePicUrl,
        bio: userInfo?.biography,
        displayName: userInfo?.fullName || handle,
        followerCount: userInfo?.followersCount || 0,
        followingCount: userInfo?.followsCount || 0,
        handle,
      };

      const posts: ScrapedPost[] = rows
        .filter((post) => Boolean(post.id))
        .map((post) => {
          const likes = Math.max(0, post.likesCount || 0);
          const comments = post.commentsCount || 0;
          const shares = 0;
          const views = post.videoPlayCount || likes * 15;
          const engagementRate =
            views > 0 ? ((likes + comments) / views) * 100 : 0;

          return {
            comments,
            engagementRate: Math.round(engagementRate * 100) / 100,
            hashtags: post.hashtags || [],
            id: post.id,
            likes,
            mediaType: this.extractMediaType(post),
            mediaUrl: this.extractMediaUrl(post),
            publishedAt: new Date(post.timestamp || Date.now()),
            shares,
            text: post.caption || '',
            url: post.url,
            views,
          };
        });

      return { posts, profile };
    } catch (error) {
      this.logger.error(`${this.constructorName}: Instagram scrape failed`, {
        error,
        handle,
      });
      throw error;
    }
  }

  private async scrapeTikTok(
    handle: string,
    maxPosts: number,
  ): Promise<ScrapeResult> {
    this.logger.log(`${this.constructorName}: Scraping TikTok`, {
      handle,
      maxPosts,
    });

    try {
      const videos = await runWithDefaultApifyCaller(
        'content-intelligence.creator-scraper',
        () =>
          this.apifyService.runActor<TikTokVideoData>(
            'clockworks/tiktok-profile-scraper',
            {
              profiles: [handle],
              resultsPerPage: maxPosts,
            },
          ),
      );

      const userInfo = videos[0]?.authorMeta;
      const profile: ScrapedCreatorProfile = {
        avatarUrl: userInfo?.avatar,
        bio: userInfo?.signature,
        displayName: userInfo?.nickName || handle,
        followerCount: userInfo?.fans || 0,
        followingCount: userInfo?.following || 0,
        handle,
      };

      const posts: ScrapedPost[] = videos.map((video) => {
        const likes = video.diggCount || 0;
        const comments = video.commentCount || 0;
        const shares = video.shareCount || 0;
        const views = video.playCount || 0;
        const engagementRate =
          views > 0 ? ((likes + comments + shares) / views) * 100 : 0;

        return {
          comments,
          engagementRate: Math.round(engagementRate * 100) / 100,
          hashtags:
            video.hashtags?.flatMap((hashtag) =>
              hashtag.name ? [hashtag.name] : [],
            ) || [],
          id: video.id,
          likes,
          mediaType: this.extractMediaType(video),
          mediaUrl: this.extractMediaUrl(video),
          publishedAt: new Date((video.createTime || 0) * 1000),
          shares,
          text: video.text || '',
          url: video.webVideoUrl,
          views,
        };
      });

      return { posts, profile };
    } catch (error) {
      this.logger.error(`${this.constructorName}: TikTok scrape failed`, {
        error,
        handle,
      });
      throw error;
    }
  }

  private extractMediaUrl(record: unknown): string | undefined {
    const candidate = extractFirstString(
      record,
      'displayUrl',
      'displayUrlHD',
      'imageUrl',
      'image_url',
      'thumbnailUrl',
      'thumbnailUrlHD',
      'videoUrl',
      'video_url',
      'videoPlayUrl',
      'downloadUrl',
      'downloadAddr',
    );

    if (candidate) {
      return candidate;
    }

    const imageCandidates = extractStringArray(record, 'images', 'imageUrls');
    if (imageCandidates.length > 0) {
      return imageCandidates[0];
    }

    const videoCandidates = extractStringArray(record, 'videoUrls');
    if (videoCandidates.length > 0) {
      return videoCandidates[0];
    }

    return undefined;
  }

  private extractMediaType(record: unknown): 'image' | 'video' | undefined {
    const explicitType = extractFirstString(record, 'type', 'mediaType');
    if (explicitType?.toLowerCase().includes('video')) {
      return 'video';
    }
    if (explicitType?.toLowerCase().includes('image')) {
      return 'image';
    }

    const hasVideoUrl =
      extractFirstString(
        record,
        'videoUrl',
        'video_url',
        'videoPlayUrl',
        'downloadUrl',
        'downloadAddr',
      ) !== undefined;

    if (hasVideoUrl || extractBoolean(record, 'isVideo')) {
      return 'video';
    }

    const hasImageUrl =
      extractFirstString(
        record,
        'displayUrl',
        'displayUrlHD',
        'imageUrl',
        'image_url',
        'thumbnailUrl',
        'thumbnailUrlHD',
      ) !== undefined;

    if (
      hasImageUrl ||
      extractStringArray(record, 'images', 'imageUrls').length > 0
    ) {
      return 'image';
    }

    return undefined;
  }

  calculateAggregateMetrics(posts: ScrapedPost[]): {
    avgEngagementRate: number;
    avgViralScore: number;
    postFrequency: number;
    bestPostingTimes: string[];
    topHashtags: string[];
    avgLikes: number;
    avgComments: number;
    avgShares: number;
  } {
    if (posts.length === 0) {
      return {
        avgComments: 0,
        avgEngagementRate: 0,
        avgLikes: 0,
        avgShares: 0,
        avgViralScore: 0,
        bestPostingTimes: [],
        postFrequency: 0,
        topHashtags: [],
      };
    }

    const totals = posts.reduce(
      (acc, post) => {
        acc.likes += post.likes;
        acc.comments += post.comments;
        acc.shares += post.shares;
        acc.engagementRate += post.engagementRate;
        return acc;
      },
      { comments: 0, engagementRate: 0, likes: 0, shares: 0 },
    );

    const count = posts.length;

    // Calculate posting frequency (posts per week)
    const dates = posts.map((p) => p.publishedAt.getTime()).sort();
    const dateRange =
      (dates[dates.length - 1] - dates[0]) / (1000 * 60 * 60 * 24 * 7);
    const postFrequency = dateRange > 0 ? count / dateRange : count;

    // Find best posting times
    const hourCounts: Record<number, number> = {};
    for (const post of posts) {
      const hour = post.publishedAt.getHours();
      hourCounts[hour] = (hourCounts[hour] || 0) + 1;
    }
    const sortedHours = Object.entries(hourCounts)
      .sort(([, a], [, b]) => b - a)
      .slice(0, 3)
      .map(([hour]) => `${hour.padStart(2, '0')}:00`);

    // Find top hashtags
    const hashtagCounts: Record<string, number> = {};
    for (const post of posts) {
      for (const tag of post.hashtags) {
        hashtagCounts[tag] = (hashtagCounts[tag] || 0) + 1;
      }
    }
    const topHashtags = Object.entries(hashtagCounts)
      .sort(([, a], [, b]) => b - a)
      .slice(0, 10)
      .map(([tag]) => tag);

    // Calculate viral score based on engagement rate distribution
    const sortedEngagement = posts
      .map((p) => p.engagementRate)
      .sort((a, b) => b - a);
    const topPerformers = sortedEngagement.slice(0, Math.ceil(count * 0.1));
    const avgViralScore =
      topPerformers.reduce((a, b) => a + b, 0) / topPerformers.length || 0;

    return {
      avgComments: Math.round(totals.comments / count),
      avgEngagementRate:
        Math.round((totals.engagementRate / count) * 100) / 100,
      avgLikes: Math.round(totals.likes / count),
      avgShares: Math.round(totals.shares / count),
      avgViralScore: Math.round(avgViralScore * 100) / 100,
      bestPostingTimes: sortedHours,
      postFrequency: Math.round(postFrequency * 10) / 10,
      topHashtags,
    };
  }
}
