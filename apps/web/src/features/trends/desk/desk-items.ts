import { areDerivedMetricsPermitted } from '@genfeedai/contracts/analytics';
import {
  type AdsResearchItem,
  type ISourcePost,
  type ITrendVideo,
  isProvenAd,
} from '@genfeedai/contracts/interfaces';
import type { TrendContentItem } from '@props/trends/trends-page.props';
import type {
  DiscoveryDeskItem,
  DiscoveryDeskItemMetrics,
} from '@/features/trends/props/discovery-desk.props';
import {
  getSourcePostRemixAvailability,
  getTrendRemixAvailability,
} from '@/features/trends/shared/remix-availability';
import { getSafeExternalUrl } from '@/features/trends/shared/safe-external-url';

const FALLBACK_SUFFIX_PATTERN = /-fallback-[1-9]\d*$/;

/**
 * The Discovery Desk always renders inside `DiscoveryRemixProvider`
 * (`discovery/layout.tsx`), so the pure adapters below assume a remix
 * surface is present and gate purely on platform + durable reference id —
 * the same inputs `getTrendRemixAvailability`/`getSourcePostRemixAvailability`
 * use everywhere else.
 */
const HAS_REMIX_SURFACE = true;

/**
 * A signal is something the brand did not post itself: sample content and
 * the brand's own posts (`owned_brand_reference`) are not signals.
 */
export function isObservedTrendContent(item: TrendContentItem): boolean {
  return (
    item.sourcePreviewState !== 'fallback' &&
    item.sourceClassification?.sourceKind !== 'owned_brand_reference' &&
    !FALLBACK_SUFFIX_PATTERN.test(item.id)
  );
}

function sumMetrics(metrics: DiscoveryDeskItemMetrics): number {
  return (
    (metrics.views ?? 0) +
    (metrics.likes ?? 0) +
    (metrics.comments ?? 0) +
    (metrics.shares ?? 0)
  );
}

function computeVelocity(
  platform: string,
  engagement: number,
  publishedAt?: string,
): number {
  if (!publishedAt || !areDerivedMetricsPermitted(platform)) {
    return 0;
  }

  const publishedAtMs = new Date(publishedAt).getTime();
  if (Number.isNaN(publishedAtMs)) {
    return 0;
  }

  const hoursSincePublished = (Date.now() - publishedAtMs) / (1000 * 60 * 60);
  if (hoursSincePublished <= 0) {
    return engagement;
  }

  return engagement / Math.max(hoursSincePublished, 1);
}

function normalizeSourcePostContentType(
  contentType: string,
): DiscoveryDeskItem['contentType'] {
  if (
    contentType === 'image' ||
    contentType === 'post' ||
    contentType === 'tweet' ||
    contentType === 'video'
  ) {
    return contentType;
  }
  return contentType === 'reel' ? 'video' : 'post';
}

export function toDeskItemFromTrend(item: TrendContentItem): DiscoveryDeskItem {
  const metrics: DiscoveryDeskItemMetrics = {
    comments: item.metrics?.comments,
    likes: item.metrics?.likes,
    shares: item.metrics?.shares,
    views: item.metrics?.views,
  };
  const engagement = sumMetrics(metrics);
  const hasDurableSourceReference = Boolean(item.sourceReferenceId);
  const { opensPrefilledRemix } = getTrendRemixAvailability(
    item.platform,
    hasDurableSourceReference,
    HAS_REMIX_SURFACE,
  );

  return {
    authorHandle: item.authorHandle,
    contentType: item.contentType,
    engagement,
    id: item.id,
    key: `trend:${item.id}`,
    kind: 'trend',
    matchedTrends: item.matchedTrends,
    mediaUrl: item.mediaUrl,
    metrics,
    platform: item.platform,
    publishedAt: item.publishedAt,
    observedAt: item.sourceClassification?.capturedAt,
    raw: { item, kind: 'trend' },
    remixSelector:
      opensPrefilledRemix && item.sourceReferenceId
        ? {
            kind: 'trend_reference',
            sourceReferenceId: item.sourceReferenceId,
            trendId: item.trendId,
          }
        : null,
    source: 'trends',
    sourceUrl: item.sourceUrl,
    text: item.text,
    thumbnailUrl: item.thumbnailUrl,
    title: item.title,
    trendTopic: item.trendTopic,
    velocity: computeVelocity(item.platform, engagement, item.publishedAt),
    virality: item.trendViralityScore,
  };
}

const VIDEO_FILE_PATTERN = /\.(?:m3u8|mov|mp4|webm)(?:[?#]|$)/i;

/** The slides of a multi-image post; a video or a single image has none. */
function getSlideUrls(post: ISourcePost): string[] | undefined {
  if (normalizeSourcePostContentType(post.contentType) === 'video') {
    return undefined;
  }
  const urls = [
    ...new Set(
      (post.mediaUrls ?? [])
        .filter((url) => !VIDEO_FILE_PATTERN.test(url))
        .flatMap((url) => getSafeExternalUrl(url) ?? []),
    ),
  ];
  return urls.length > 1 ? urls : undefined;
}

/**
 * URL and extension imports surface under `imported`. Followed creators stay
 * under `following`. Neither is a generated output.
 */
export function toDeskItemFromSourcePost(
  post: ISourcePost,
  options: { isImportedPost?: boolean } = {},
): DiscoveryDeskItem {
  const metrics: DiscoveryDeskItemMetrics = {
    comments: post.metrics?.comments,
    likes: post.metrics?.likes,
    shares: post.metrics?.shares,
    views: post.metrics?.views,
  };
  const engagement = sumMetrics(metrics);
  const { opensPrefilledRemix } = getSourcePostRemixAvailability(
    post.platform,
    HAS_REMIX_SURFACE,
  );

  return {
    authorAvatarUrl: post.authorAvatarUrl ?? undefined,
    authorHandle: post.authorHandle ?? undefined,
    authorName: post.authorDisplayName ?? undefined,
    contentType: normalizeSourcePostContentType(post.contentType),
    engagement,
    id: post.id,
    key: `source_post:${post.id}`,
    kind: 'source_post',
    matchedTrends: [],
    mediaUrl: post.mediaUrls?.[0],
    mediaUrls: getSlideUrls(post),
    metrics,
    platform: post.platform,
    publishedAt: post.publishedAt ?? undefined,
    observedAt: post.collectedAt ?? undefined,
    raw: { kind: 'source_post', post },
    remixSelector: opensPrefilledRemix
      ? { kind: 'source_post', sourcePostId: post.id }
      : null,
    source: options.isImportedPost ? 'imported' : 'following',
    sourceUrl: post.sourceUrl ?? undefined,
    text: post.text ?? undefined,
    thumbnailUrl: post.thumbnailUrl ?? undefined,
    title: undefined,
    velocity: computeVelocity(
      post.platform,
      engagement,
      post.publishedAt ?? undefined,
    ),
    virality: 0,
  };
}

export function toDeskItemFromViralVideo(
  video: ITrendVideo,
): DiscoveryDeskItem {
  const id =
    video.id || `${video.platform}:${video.externalId || video.videoUrl}`;
  const metrics: DiscoveryDeskItemMetrics = {
    comments: video.comments ?? video.commentCount,
    likes: video.likes ?? video.likeCount,
    shares: video.shares ?? video.shareCount,
    views: video.views ?? video.viewCount,
  };
  const engagement = sumMetrics(metrics);

  return {
    authorHandle: video.creatorHandle,
    contentType: 'video',
    engagement,
    id,
    key: `viral_video:${id}`,
    kind: 'viral_video',
    matchedTrends: video.topic ? [video.topic] : [],
    mediaUrl: video.playbackUrl || video.playUrl || video.videoUrl,
    metrics,
    observedAt: video.lastSeenAt,
    platform: video.platform,
    playbackUrl: video.playbackUrl,
    publishedAt: video.publishedAt,
    raw: { kind: 'viral_video', video },
    // Viral videos have no durable brand-remix source reference — they
    // surface as research context, not a remixable source, in trends-list
    // today (`ViralVideoCard` only offers "Use as context").
    remixSelector: null,
    source: 'trends',
    sourceUrl: video.videoUrl,
    text: video.description,
    thumbnailUrl: video.thumbnailUrl,
    title: video.title,
    trendTopic: video.topic,
    velocity: computeVelocity(video.platform, engagement, video.publishedAt),
    virality: video.viralScore ?? 0,
  };
}

export function toDeskItemFromAd(ad: AdsResearchItem): DiscoveryDeskItem {
  const isDisclosureOnly = ad.usagePolicy === 'disclosure_only';
  const hasVideo = Boolean(ad.videoUrls?.length);
  const previewUrl = ad.previewUrl || ad.imageUrls?.[0];
  const hasImage = Boolean(previewUrl || ad.imageUrls?.length);
  const copy = [ad.headline, ad.body, ad.explanation].find(
    (value) => Boolean(value) && value !== ad.title,
  );
  const metrics: DiscoveryDeskItemMetrics =
    ad.metrics.impressions !== undefined
      ? { views: ad.metrics.impressions }
      : {};

  return {
    authorName: ad.accountName || ad.sourceLabel || ad.platform,
    contentType: hasVideo ? 'video' : hasImage ? 'image' : 'post',
    daysRunning: ad.longevity?.daysLive,
    engagement: ad.metrics.impressions ?? ad.metrics.clicks ?? 0,
    id: ad.id,
    isProven: isProvenAd(ad),
    key: `ad:${ad.source}:${ad.id}`,
    kind: 'ad',
    matchedTrends: ad.industry ? [ad.industry] : [],
    mediaUrl: ad.videoUrls?.[0] || ad.imageUrls?.[0] || ad.previewUrl,
    metrics,
    observedAt: ad.observedAt,
    platform: ad.platform,
    publishedAt: ad.firstSeenAt,
    raw: { ad, kind: 'ad' },
    remixSelector: isDisclosureOnly
      ? null
      : ad.savedAdId
        ? { kind: 'saved_ad', savedAdId: ad.savedAdId }
        : ad.source === 'public'
          ? { adPerformanceId: ad.id, kind: 'public_ad' }
          : null,
    source: 'ads',
    sourceUrl: ad.landingPageUrl,
    text: copy,
    thumbnailUrl: previewUrl,
    title: ad.title,
    velocity: 0,
    versionCount: ad.versionCount,
    virality: 0,
  };
}

/** Collapse exact durable references only; similar titles or artwork are not identity. */
export function deduplicateDeskItems(
  items: DiscoveryDeskItem[],
): DiscoveryDeskItem[] {
  const seen = new Set<string>();
  // Keep the saved/followed version so source facets and remix references survive.
  const priority = { ads: 1, following: 1, imported: 2, trends: 0 };
  return [...items]
    .sort(
      (left, right) =>
        (priority[right.source] ?? 0) - (priority[left.source] ?? 0),
    )
    .filter((item) => {
      const reference =
        item.raw.kind === 'trend' ? item.raw.item.sourceReferenceId : undefined;
      const identities = [
        item.key,
        ...(reference ? [`reference:${reference}`] : []),
        ...(item.sourceUrl ? [`url:${item.platform}:${item.sourceUrl}`] : []),
      ];
      if (identities.some((identity) => seen.has(identity))) return false;
      identities.forEach((identity) => {
        seen.add(identity);
      });
      return true;
    });
}
