import {
  OUTLIER_READ_POST_LIMIT,
  OUTLIER_WEEKLY_READ_APIFY_CALLER,
} from '@api/collections/outlier-library/outlier-library-weekly-read.constants';
import type { ClaimedOutlierCreator } from '@api/collections/outlier-library/services/outlier-read-claim.service';
import { PlatformSettingsService } from '@api/collections/platform-settings/services/platform-settings.service';
import { runWithApifyCaller } from '@api/services/integrations/apify/utils/apify-caller.context';
import { InstagramBusinessDiscoveryProvider } from '@api/services/source-collector/providers/instagram-business-discovery.provider';
import { TwitterAppBearerProvider } from '@api/services/source-collector/providers/twitter-official.provider';
import { SourceCollectorService } from '@api/services/source-collector/source-collector.service';
import type { CollectedSourcePost } from '@api/services/source-collector/source-collector.types';
import { readPostCoverUrl } from '@api/services/source-collector/source-post-cover';
import { Platform, SocialSourcePlatform } from '@genfeedai/contracts';
import type {
  OutlierLibraryPlatform,
  OutlierLibraryPostInput,
} from '@genfeedai/contracts/interfaces';
import { extractHashtags } from '@genfeedai/utils/data/extract.util';
import { Traced } from '@libs/tracing/traced';
import { Injectable } from '@nestjs/common';

/** An X post is a `video` when it carries one and a `post` otherwise. */
function toPostFormat(post: CollectedSourcePost): string | null {
  if (post.platform === SocialSourcePlatform.TWITTER) {
    return post.contentType === 'video' ? 'video' : 'post';
  }
  return post.contentType ?? null;
}

/**
 * The video's file, where the platform's official read returned one. A TikTok
 * read only knows the post's page, so it never has one.
 */
function readVideoUrl(post: CollectedSourcePost): string | null {
  if (post.platform === SocialSourcePlatform.TWITTER) {
    return post.compactVideoUrl ?? null;
  }
  return post.platform === SocialSourcePlatform.INSTAGRAM &&
    post.contentType !== 'post'
    ? (post.mediaUrls?.[0] ?? null)
    : null;
}

function toPostInput(
  post: CollectedSourcePost,
): OutlierLibraryPostInput | null {
  if (!post.id || !post.contentUrl || !post.createdAt) {
    return null;
  }
  return {
    authorAvatarUrl: post.authorAvatarUrl ?? null,
    authorFollowersCount: post.authorFollowersCount ?? null,
    caption: post.text,
    comments: post.metrics?.comments ?? null,
    coverUrl: readPostCoverUrl(post),
    externalId: post.id,
    format: toPostFormat(post),
    // The TikTok, Instagram and X reads return the caption only.
    hashtags: post.hashtags ?? extractHashtags(post.text),
    isPinned: post.isPinned ?? null,
    isPromoted: post.isPromoted ?? null,
    likes: post.metrics?.likes ?? null,
    publishedAt: post.createdAt,
    saves: post.metrics?.saves ?? null,
    shares: post.metrics?.shares ?? null,
    url: post.contentUrl,
    videoUrl: readVideoUrl(post),
    views: post.metrics?.views ?? null,
  };
}

/**
 * Reads one creator's recent posts, one platform at a time (#11642).
 *
 * - TikTok: the profile scraper already in the allowlist, through the source
 *   collector, with every run named after the weekly read.
 * - Instagram: Business Discovery on the Genfeed-owned professional account
 *   named in the platform settings. No scraper fallback, so it costs nothing.
 * - X: the official API on the app's own bearer, named here directly so a
 *   failed read never falls through to the paid scraper. Replies and reposts
 *   are left out: neither is a post the creator made for their audience.
 * - YouTube: not read until the Analytics & Reporting amendment (#11639).
 */
@Traced()
@Injectable()
export class OutlierCreatorReaderService {
  constructor(
    private readonly sourceCollector: SourceCollectorService,
    private readonly instagramDiscovery: InstagramBusinessDiscoveryProvider,
    private readonly platformSettings: PlatformSettingsService,
    private readonly twitterAppBearer: TwitterAppBearerProvider,
  ) {}

  /** False while the platform has no way to read, so its creators just wait. */
  async canRead(platform: OutlierLibraryPlatform): Promise<boolean> {
    if (platform === Platform.TIKTOK) {
      return true;
    }
    if (platform === Platform.INSTAGRAM) {
      return (await this.instagramAccount()) !== null;
    }
    if (platform === Platform.TWITTER) {
      return this.twitterAppBearer.canCollect(SocialSourcePlatform.TWITTER);
    }
    return false;
  }

  async read(
    creator: Pick<ClaimedOutlierCreator, 'handle' | 'platform'>,
  ): Promise<OutlierLibraryPostInput[]> {
    const collected = await this.collect(creator);
    return collected.posts
      .map(toPostInput)
      .filter((post): post is OutlierLibraryPostInput => post !== null);
  }

  private async collect(
    creator: Pick<ClaimedOutlierCreator, 'handle' | 'platform'>,
  ) {
    if (creator.platform === Platform.TIKTOK) {
      // The weekly read belongs to the platform, not to an organization: it
      // collects on the platform scraper token with no org plan or credit gate
      // (Vincent, 2026-12-01, #11763).
      return runWithApifyCaller(OUTLIER_WEEKLY_READ_APIFY_CALLER, () =>
        this.sourceCollector.collectTimeline(
          SocialSourcePlatform.TIKTOK,
          creator.handle,
          { limit: OUTLIER_READ_POST_LIMIT, platformSystemRead: true },
        ),
      );
    }
    if (creator.platform === Platform.INSTAGRAM) {
      const account = await this.instagramAccount();
      if (!account) {
        throw new Error('No Instagram reader account is configured');
      }
      return this.instagramDiscovery.collectTimeline(
        SocialSourcePlatform.INSTAGRAM,
        creator.handle,
        { ...account, limit: OUTLIER_READ_POST_LIMIT },
      );
    }
    if (creator.platform === Platform.TWITTER) {
      return this.twitterAppBearer.collectTimeline(
        SocialSourcePlatform.TWITTER,
        creator.handle,
        { limit: OUTLIER_READ_POST_LIMIT },
      );
    }
    throw new Error(`${creator.platform} creators are not read yet`);
  }

  private async instagramAccount(): Promise<{
    brandId: string;
    credentialId: string;
    organizationId: string;
  } | null> {
    const settings = await this.platformSettings.getSingleton();
    const {
      outlierLibraryInstagramBrandId: brandId,
      outlierLibraryInstagramCredentialId: credentialId,
      outlierLibraryInstagramOrganizationId: organizationId,
    } = settings;
    return brandId && credentialId && organizationId
      ? { brandId, credentialId, organizationId }
      : null;
  }
}
