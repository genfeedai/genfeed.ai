import { areDerivedMetricsPermitted } from '@genfeedai/contracts/analytics';
import type { PostAnalytics, Prisma } from '@genfeedai/prisma';

type AnalyticsSummaryRow = Pick<
  PostAnalytics,
  | 'engagementRate'
  | 'impressions'
  | 'totalComments'
  | 'totalLikes'
  | 'totalSaves'
  | 'totalShares'
  | 'totalViews'
> &
  Partial<
    Pick<PostAnalytics, 'linkedInMemberStatistics' | 'redditUpvoteRatio'>
  > & { platform: string };

export interface PostAnalyticsSummary {
  redditUpvoteRatio?: number;
  linkedInMemberStatistics?: Prisma.JsonValue;
  /** What X shows as "views". Null when no platform reported it. */
  totalImpressions: number | null;
  totalViews: number;
  totalLikes: number;
  totalComments: number;
  totalShares: number;
  totalSaves: number;
  avgEngagementRate: number;
  platforms: Record<
    string,
    {
      totalImpressions: number | null;
      totalViews: number;
      totalLikes: number;
      totalComments: number;
      totalShares: number;
      totalSaves: number;
      engagementRate: number;
    }
  >;
}

/** One total per platform and over all of them, from daily rows, newest first. */
export function summarizePostAnalytics(
  rows: AnalyticsSummaryRow[],
): PostAnalyticsSummary {
  const platformMap = new Map<
    string,
    {
      comments: number;
      engagementRate: number;
      impressions: number | null;
      likes: number;
      saves: number;
      shares: number;
      views: number;
    }
  >();

  for (const doc of rows) {
    const existing = platformMap.get(doc.platform);
    if (existing) {
      // Take max values for totals
      existing.views = Math.max(existing.views, doc.totalViews);
      existing.likes = Math.max(existing.likes, doc.totalLikes);
      existing.comments = Math.max(existing.comments, doc.totalComments);
      existing.shares = Math.max(existing.shares, doc.totalShares);
      existing.saves = Math.max(existing.saves, doc.totalSaves);
      if (doc.impressions != null) {
        existing.impressions = Math.max(
          existing.impressions ?? 0,
          doc.impressions,
        );
      }
    } else {
      platformMap.set(doc.platform, {
        comments: doc.totalComments,
        // Snapshots are cumulative and sorted newest first: the first one
        // carries the current rate, and averaging in older days skews it.
        engagementRate: areDerivedMetricsPermitted(doc.platform)
          ? doc.engagementRate
          : 0,
        impressions: doc.impressions ?? null,
        likes: doc.totalLikes,
        saves: doc.totalSaves,
        shares: doc.totalShares,
        views: doc.totalViews,
      });
    }
  }

  const platforms: Record<
    string,
    {
      totalImpressions: number | null;
      totalViews: number;
      totalLikes: number;
      totalComments: number;
      totalShares: number;
      totalSaves: number;
      engagementRate: number;
    }
  > = {};

  let totalImpressions: number | null = null;
  let totalViews = 0;
  let totalLikes = 0;
  let totalComments = 0;
  let totalShares = 0;
  let totalSaves = 0;
  let totalEngagement = 0;

  for (const [platform, data] of platformMap.entries()) {
    platforms[platform] = {
      engagementRate: data.engagementRate,
      totalComments: data.comments,
      totalImpressions: data.impressions,
      totalLikes: data.likes,
      totalSaves: data.saves,
      totalShares: data.shares,
      totalViews: data.views,
    };

    if (data.impressions !== null) {
      totalImpressions = (totalImpressions ?? 0) + data.impressions;
    }
    totalViews += data.views;
    totalLikes += data.likes;
    totalComments += data.comments;
    totalShares += data.shares;
    totalSaves += data.saves;
    totalEngagement += data.engagementRate;
  }

  // A platform without a rate must not pull the average down as a zero.
  const ratedCount = [...platformMap.keys()].filter(
    areDerivedMetricsPermitted,
  ).length;
  const redditUpvoteRatio = rows.find(
    (row) => row.platform === 'REDDIT',
  )?.redditUpvoteRatio;
  const linkedInMemberStatistics = rows.find(
    (row) => row.platform === 'LINKEDIN',
  )?.linkedInMemberStatistics;

  return {
    ...(redditUpvoteRatio != null ? { redditUpvoteRatio } : {}),
    ...(linkedInMemberStatistics ? { linkedInMemberStatistics } : {}),
    avgEngagementRate: ratedCount > 0 ? totalEngagement / ratedCount : 0,
    platforms,
    totalComments,
    totalImpressions,
    totalLikes,
    totalSaves,
    totalShares,
    totalViews,
  };
}
