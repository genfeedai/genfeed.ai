import type { PostAnalyticsService } from '@api/collections/posts/services/post-analytics.service';
import { toPostTitle } from '@api/collections/posts/services/what-worked.service';
import { readOptionalString } from '@api/services/agent-orchestrator/tools/agent-tool-parameter-readers';
import { formatPlatformLabel } from '@genfeedai/contracts';
import { areDerivedMetricsPermitted } from '@genfeedai/contracts/analytics';
import { APP_ROUTES } from '@genfeedai/contracts/constants';
import type {
  AgentPostListCardAction,
  AgentWhatWorkedItem,
} from '@genfeedai/contracts/interfaces';
import { formatCompactNumber } from '@genfeedai/helpers/formatting/format/format.helper';
import { stripHtmlToPlainText } from '@genfeedai/helpers/security/strip-html.helper';

export type PostAnalyticsSummary = Awaited<
  ReturnType<PostAnalyticsService['getPostAnalyticsSummary']>
>;

/** Counts that mean the same on every channel, so they may be added up. */
const COUNT_KEYS = [
  'views',
  'impressions',
  'likes',
  'comments',
  'shares',
  'saves',
] as const;

/** The most rows a post list card shows. */
const CARD_ROWS_MAX = 10;

type ContentCountKey = (typeof COUNT_KEYS)[number];

/** One published post of a content item, with the numbers of its channel. */
export type ContentChannel = {
  /** Absent when nothing is reported yet or the platform allows no rate. */
  engagementRate?: number;
  note?: string;
  platform: string | null;
  postId: string;
  publishedAt: string | null;
  title: string;
  url: string | null;
} & Partial<Record<ContentCountKey, number | null>> &
  Pick<PostAnalyticsSummary, 'linkedInMemberStatistics' | 'redditUpvoteRatio'>;

export type ContentChannelAnalytics = {
  channels: ContentChannel[];
  message?: string;
  metricsAvailable: boolean;
  /** Only the counts every channel reported. Null when a channel is missing. */
  total: Partial<Record<ContentCountKey, number>> | null;
};

function readPublishedAt(value: unknown): string | null {
  if (value instanceof Date) return value.toISOString();
  // A cached post carries its date as text.
  return readOptionalString(value) ?? null;
}

export function toContentChannels(
  post: Record<string, unknown>,
  summary: PostAnalyticsSummary,
): ContentChannel[] {
  const base = {
    postId: String(post.id),
    publishedAt: readPublishedAt(post.publicationDate),
    title:
      toPostTitle(
        stripHtmlToPlainText(readOptionalString(post.description) ?? ''),
      ) || 'Untitled',
    url: readOptionalString(post.url) ?? null,
  };
  const reported = Object.entries(summary.platforms);
  if (reported.length === 0) {
    return [
      {
        ...base,
        note: 'No numbers yet',
        platform: readOptionalString(post.platform)?.toLowerCase() ?? null,
      },
    ];
  }
  return reported.map(([platform, counts]) => ({
    ...base,
    ...(platform === 'LINKEDIN' && summary.linkedInMemberStatistics
      ? { linkedInMemberStatistics: summary.linkedInMemberStatistics }
      : {}),
    ...(platform === 'REDDIT' && summary.redditUpvoteRatio !== undefined
      ? { redditUpvoteRatio: summary.redditUpvoteRatio }
      : {}),
    comments: counts.totalComments,
    ...(areDerivedMetricsPermitted(platform)
      ? { engagementRate: counts.engagementRate }
      : {}),
    impressions: counts.totalImpressions,
    likes: counts.totalLikes,
    saves: counts.totalSaves,
    shares: counts.totalShares,
    // X counts views only for video. Beside impressions, zero views means
    // the platform did not count them.
    views:
      counts.totalImpressions !== null && counts.totalViews === 0
        ? null
        : counts.totalViews,
    platform: platform.toLowerCase(),
  }));
}

function isMeasuredChannel(channel: ContentChannel): boolean {
  return channel.comments !== undefined;
}

/**
 * A total is right only when no channel is missing from it. Rates are never
 * added or averaged: each one is relative to its own audience.
 */
export function summarizeContentChannels(
  channels: ContentChannel[],
  hasMorePosts: boolean,
): ContentChannelAnalytics {
  const measured = channels.filter(isMeasuredChannel);
  if (measured.length === 0) {
    return {
      channels,
      message:
        'No numbers have been collected for this content yet, so its analytics are unavailable.',
      metricsAvailable: false,
      total: null,
    };
  }
  if (hasMorePosts || measured.length < channels.length) {
    return {
      channels,
      message: hasMorePosts
        ? 'Only the newest posts are listed, so there is no total.'
        : 'Some channels have not reported numbers yet, so there is no total.',
      metricsAvailable: true,
      total: null,
    };
  }
  const total: ContentChannelAnalytics['total'] = {};
  for (const key of COUNT_KEYS) {
    const counts = measured.flatMap((channel) => channel[key] ?? []);
    if (counts.length === measured.length) {
      total[key] = counts.reduce((sum, count) => sum + count, 0);
    }
  }
  return { channels, metricsAvailable: true, total };
}

/** One row per channel. A number the platform did not report is left out. */
function channelRow(channel: ContentChannel): AgentWhatWorkedItem {
  const platform = channel.platform ?? 'other';
  return {
    ...Object.fromEntries(
      COUNT_KEYS.flatMap((key) =>
        typeof channel[key] === 'number' ? [[key, channel[key]]] : [],
      ),
    ),
    id: `${channel.postId}-${platform}`,
    platform,
    ...(channel.publishedAt ? { postedAt: channel.publishedAt } : {}),
    source: 'own',
    title: channel.title,
    ...(channel.url ? { url: channel.url } : {}),
  };
}

function describeChannels({
  channels,
  message,
  total,
}: ContentChannelAnalytics): string {
  const missing = channels
    .filter((channel) => !isMeasuredChannel(channel))
    .map(({ platform }) => formatPlatformLabel(platform) ?? 'One channel');
  if (missing.length > 0) {
    return `No numbers yet from ${[...new Set(missing)].join(', ')}, so there is no total.`;
  }
  const totals = COUNT_KEYS.flatMap((key) => {
    const value = total?.[key];
    return value === undefined || value === 0
      ? []
      : [`${formatCompactNumber(value)} ${key}`];
  });
  return (
    message ??
    (totals.length > 0
      ? `Across all channels: ${totals.join(', ')}.`
      : 'Latest numbers from each channel.')
  );
}

/** The card for content posted more than once: each channel with its numbers. */
export function contentChannelListCard(
  analytics: ContentChannelAnalytics,
  contentId: string,
  title: string,
): AgentPostListCardAction {
  return {
    description: [
      describeChannels(analytics),
      analytics.channels.length > CARD_ROWS_MAX
        ? `Showing the ${CARD_ROWS_MAX} newest of ${analytics.channels.length} posts.`
        : '',
    ]
      .filter(Boolean)
      .join(' '),
    id: `content-analytics-${contentId}`,
    posts: analytics.channels.slice(0, CARD_ROWS_MAX).map(channelRow),
    primaryCta: { href: APP_ROUTES.ANALYTICS.POSTS, label: 'Open analytics' },
    title,
    type: 'post_list_card',
  };
}
