import { ApifyService } from '@api/services/integrations/apify/services/apify.service';
import { runWithDefaultApifyCaller } from '@api/services/integrations/apify/utils/apify-caller.context';
import type { SourceTimelineProvider } from '@api/services/source-collector/source-collector.interface';
import type {
  CollectedSourcePost,
  SocialSourceResearchContext,
  SourceCollectContext,
  SourceCollectResult,
} from '@api/services/source-collector/source-collector.types';
import { normalizeSourcePostFlags } from '@api/services/source-collector/source-post-flags';
import { isSaaS } from '@genfeedai/config';
import type { SocialPostUrlReference } from '@genfeedai/contracts';
import { SocialSourcePlatform } from '@genfeedai/contracts';
import { readNonEmptyString } from '@genfeedai/utils/data/extract.util';
import { Traced } from '@libs/tracing/traced';
import { Injectable } from '@nestjs/common';

/**
 * Build a LinkedIn profile URL for Apify's profile scraper from a bare
 * handle. LinkedIn source handles already collapse `/in/`, `/company/` and
 * `/school/` prefixes (see `social-source-handle.util.ts`), so — matching
 * that util's own `buildProfileUrl` — this assumes a personal profile
 * (`/in/`); a company/school page handle is not distinguishable at this
 * point and would need the original prefix threaded through.
 */
function toLinkedinProfileUrl(handle: string): string {
  return `https://www.linkedin.com/in/${handle}`;
}

function readCount(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0
    ? Math.floor(value)
    : undefined;
}

function readDate(value: unknown): Date | undefined {
  const raw =
    typeof value === 'number' && Number.isFinite(value)
      ? value
      : readNonEmptyString(value);
  if (raw === undefined) {
    return undefined;
  }
  const parsed = new Date(raw);
  return Number.isNaN(parsed.getTime()) ? undefined : parsed;
}

/**
 * Apify fallback for public timelines (IG / TikTok / LinkedIn). LinkedIn
 * throws when APIFY_API_TOKEN is missing (honest failure). X is read only
 * through the official X API providers. YouTube is never read through Apify:
 * its API policy bars scraped data, so a read the official API cannot serve
 * fails with the API provider's own error.
 */
@Traced()
@Injectable()
export class ApifySocialProvider implements SourceTimelineProvider {
  readonly name = 'apify' as const;
  readonly platforms = [
    SocialSourcePlatform.INSTAGRAM,
    SocialSourcePlatform.TIKTOK,
    SocialSourcePlatform.LINKEDIN,
  ] as const;

  constructor(private readonly apifyService: ApifyService) {}

  async canCollect(platform: SocialSourcePlatform): Promise<boolean> {
    return this.platforms.includes(platform as (typeof this.platforms)[number]);
  }

  private attributed<T>(run: () => Promise<T>): Promise<T> {
    return runWithDefaultApifyCaller('source-collector.social', run);
  }

  async collectTimeline(
    platform: SocialSourcePlatform,
    handle: string,
    context: SourceCollectContext,
  ): Promise<SourceCollectResult> {
    const researchContext = this.researchContext(context);
    const limit = context.limit ?? 25;
    const apify = this.apifyService;

    if (platform === SocialSourcePlatform.INSTAGRAM) {
      const posts = await this.attributed(() =>
        apify.getInstagramUserPosts(handle, { limit }, researchContext),
      );
      return {
        handle,
        platform,
        posts: posts.map(
          (post): CollectedSourcePost => ({
            ...normalizeSourcePostFlags(post),
            authorUsername: post.ownerUsername || handle,
            contentType: post.videoUrl ? 'reel' : 'post',
            contentUrl: post.shortCode
              ? `https://www.instagram.com/p/${post.shortCode}/`
              : undefined,
            createdAt: readDate(post.timestamp),
            id: post.id,
            mediaUrls: [post.videoUrl, post.displayUrl].filter(
              (url): url is string => Boolean(url),
            ),
            metrics: {
              comments: post.commentsCount,
              likes: post.likesCount,
              views: post.videoPlayCount,
            },
            platform: SocialSourcePlatform.INSTAGRAM,
            text: post.caption ?? '',
            thumbnailUrl: post.displayUrl,
          }),
        ),
        provider: 'apify',
      };
    }

    if (platform === SocialSourcePlatform.TIKTOK) {
      const videos = await this.attributed(() =>
        apify.getTikTokUserVideos(handle, { limit }, researchContext),
      );
      return {
        handle,
        platform,
        posts: videos.map(
          (video): CollectedSourcePost => ({
            ...normalizeSourcePostFlags(video),
            authorAvatarUrl: video.authorMeta?.avatar,
            authorFollowersCount: video.authorMeta?.fans,
            authorUsername: video.authorMeta?.name || handle,
            contentType: 'video',
            contentUrl: video.webVideoUrl,
            createdAt: video.createTime
              ? readDate(video.createTime * 1000)
              : undefined,
            id: video.id,
            mediaUrls: video.webVideoUrl ? [video.webVideoUrl] : [],
            metrics: {
              comments: video.commentCount,
              likes: video.diggCount,
              shares: video.shareCount,
              views: video.playCount,
            },
            platform: SocialSourcePlatform.TIKTOK,
            text: video.text ?? '',
            thumbnailUrl:
              video.videoMeta?.coverUrl || video.videoMeta?.originalCoverUrl,
          }),
        ),
        provider: 'apify',
      };
    }

    if (platform === SocialSourcePlatform.LINKEDIN) {
      const posts = await this.attributed(() =>
        apify.getLinkedInProfilePosts(
          toLinkedinProfileUrl(handle),
          { limit },
          researchContext,
        ),
      );
      return {
        handle,
        platform,
        posts: posts
          .map((post): CollectedSourcePost | undefined => {
            const id =
              readNonEmptyString(post.id) ?? readNonEmptyString(post.urn);
            if (!id) {
              return undefined;
            }
            const imageUrl =
              readNonEmptyString(post.imageUrl) ??
              readNonEmptyString(post.images?.[0]);
            const videoUrl = readNonEmptyString(post.videoUrl);
            return {
              ...normalizeSourcePostFlags(post),
              authorDisplayName:
                readNonEmptyString(post.authorName) ??
                readNonEmptyString(post.authorFullName),
              authorUsername: handle,
              contentType: videoUrl ? 'video' : 'post',
              contentUrl:
                readNonEmptyString(post.postUrl) ??
                readNonEmptyString(post.url) ??
                readNonEmptyString(post.authorUrl),
              createdAt:
                readDate(post.postedAt) ??
                readDate(post.date) ??
                readDate(post.publishedAt),
              id,
              mediaUrls: [videoUrl, imageUrl].filter((value): value is string =>
                Boolean(value),
              ),
              metrics: {
                comments: readCount(post.commentsCount ?? post.numComments),
                likes: readCount(post.likesCount ?? post.numLikes),
                shares: readCount(post.sharesCount ?? post.numShares),
              },
              platform: SocialSourcePlatform.LINKEDIN,
              text:
                readNonEmptyString(post.text) ??
                readNonEmptyString(post.commentary) ??
                '',
              thumbnailUrl: imageUrl,
            };
          })
          .filter((post): post is CollectedSourcePost => Boolean(post)),
        provider: 'apify',
      };
    }

    throw new Error(`Apify provider does not support platform: ${platform}`);
  }

  async collectPost(
    reference: SocialPostUrlReference,
    context: SourceCollectContext,
  ): Promise<SourceCollectResult> {
    const researchContext = this.researchContext(context);
    if (reference.platform === SocialSourcePlatform.INSTAGRAM) {
      const post = await this.attributed(() =>
        this.apifyService.getInstagramPostByUrl(reference.url, researchContext),
      );
      return {
        handle: post.ownerUsername || (reference.authorHandle ?? ''),
        platform: reference.platform,
        posts: [
          {
            authorUsername: post.ownerUsername || reference.authorHandle || '',
            contentType: post.videoUrl ? 'reel' : 'post',
            contentUrl: post.shortCode
              ? `https://www.instagram.com/p/${post.shortCode}/`
              : reference.url,
            createdAt: readDate(post.timestamp),
            id: post.id,
            mediaUrls: [post.videoUrl, post.displayUrl].filter(
              (url): url is string => Boolean(url),
            ),
            metrics: {
              comments: post.commentsCount,
              likes: post.likesCount,
              views: post.videoPlayCount,
            },
            platform: SocialSourcePlatform.INSTAGRAM,
            text: post.caption ?? '',
            thumbnailUrl: post.displayUrl,
          },
        ],
        provider: 'apify',
      };
    }

    if (reference.platform === SocialSourcePlatform.TIKTOK) {
      const video = await this.attributed(() =>
        this.apifyService.getTikTokVideoByUrl(reference.url, researchContext),
      );
      return {
        handle: video.authorMeta?.name || (reference.authorHandle ?? ''),
        platform: reference.platform,
        posts: [
          {
            authorUsername:
              video.authorMeta?.name || reference.authorHandle || '',
            contentType: 'video',
            contentUrl: video.webVideoUrl || reference.url,
            createdAt: video.createTime
              ? readDate(video.createTime * 1000)
              : undefined,
            id: video.id,
            mediaUrls: video.webVideoUrl ? [video.webVideoUrl] : [],
            metrics: {
              comments: video.commentCount,
              likes: video.diggCount,
              shares: video.shareCount,
              views: video.playCount,
            },
            platform: SocialSourcePlatform.TIKTOK,
            text: video.text ?? '',
            thumbnailUrl:
              video.videoMeta?.coverUrl || video.videoMeta?.originalCoverUrl,
          },
        ],
        provider: 'apify',
      };
    }

    throw new Error(
      `Apify provider does not support platform: ${reference.platform}`,
    );
  }

  private researchContext(
    context: SourceCollectContext,
  ): SocialSourceResearchContext | undefined {
    // A platform system read runs on the platform token without an org gate.
    if (context.platformSystemRead) return undefined;
    return isSaaS()
      ? { organizationId: context.organizationId, origin: 'social-source' }
      : undefined;
  }
}
