import type { TrendDirection } from '../..';

export interface IAnalyticsPeriodOverview {
  totalPosts: number;
  totalViews: number;
  totalImpressions: number | null;
  totalEngagement: number;
  avgEngagementRate: number;
  coveredDestinations: number;
  eligibleDestinations: number;
  viewDestinations: number;
  publishedDestinations: number;
  measurementTimezone: string;
  growth: { engagement: number; posts: number; views: number };
}

export interface IAnalytics {
  totalImpressions?: number | null;
  coveredDestinations?: number;
  eligibleDestinations?: number;
  viewDestinations?: number;
  publishedDestinations?: number;
  measurementTimezone?: string;
  totalPosts: number;
  totalViews: number;
  totalLikes?: number;
  totalComments?: number;
  totalShares?: number;
  totalSaves?: number;
  totalCredentialsConnected: number;
  avgEngagementRate?: number;
  totalEngagement?: number;
  monthlyGrowth: number;
  viewsGrowth: number;
  engagementGrowth?: number;
  activePlatforms?: string[];
  bestPerformingPlatform?: string;
  totalSubscriptions?: number;
  totalUsers?: number;
  totalBrands?: number;
  totalVideos?: number;
  totalImages?: number;

  // Admin dashboard stats
  totalOrganizations?: number;
  totalCredits?: number;
  activeWorkflows?: number;
  activeBots?: number;
  totalModels?: number;
  pendingPosts?: number;
  recentActivities?: number;
}

export interface IAnalyticsCSVRecord {
  video: string;
  views: number;
  comments: number;
  likes: number;
  platform: string;
}

export interface IPostAnalytics {
  id: string;
  post: string;
  platform: string;
  date: string;
  totalViews: number;
  totalLikes: number;
  totalComments: number;
  totalShares: number;
  engagementRate: number;
  totalViewsIncrement: number;
  totalLikesIncrement: number;
  totalCommentsIncrement: number;
  totalSharesIncrement: number;
}

export interface IPostAnalyticsSummary {
  redditUpvoteRatio?: number;
  linkedInMemberStatistics?:
    | { isAvailable: false; reason: string }
    | {
        isAvailable: true;
        impressions?: number;
        reach?: number;
        reactions?: number;
        comments?: number;
        reshares?: number;
        saves?: number;
        sends?: number;
        clicks?: number;
        followersGained?: number;
        profileViews?: number;
      };
  totalViews: number;
  totalLikes: number;
  totalComments: number;
  totalShares: number;
  totalSaves: number;
  avgEngagementRate: number;
  platforms: Record<string, IPlatformStats>;
}

/** Raw per-post totals returned by a platform's analytics fetcher. */
export interface IPlatformAnalyticsTotals {
  totalViews: number;
  totalLikes: number;
  totalComments: number;
  totalShares: number;
  totalSaves: number;
}

export interface IPlatformStats {
  totalViews: number;
  totalLikes: number;
  totalComments: number;
  totalShares: number;
  totalSaves: number;
  engagementRate: number;
}

export interface IAnalyticsRefreshResponse {
  totalPosts: number;
  successCount: number;
  errorCount: number;
  lastRefreshed: string;
}

export interface IPostWithAnalytics {
  id: string;
  label: string;
  platform: string;
  status: string;
  totalViews: number;
  totalLikes: number;
  totalComments: number;
  engagementRate: number;
}

export interface IOrganizationAnalyticsTotals {
  totalPosts: number;
  totalViews: number;
  totalLikes: number;
  totalComments: number;
  totalShares: number;
  avgEngagementRate: number;
}

export interface ITimeSeriesDataPoint {
  date: string;
  views: number;
  likes: number;
  comments: number;
  shares: number;
  saves: number;
  engagementRate: number;
  totalEngagement: number;
}

/**
 * One row of `GET /analytics/platforms` and
 * `GET /organizations/:id/analytics/platforms`. `platform` is the domain id
 * (`instagram`), `postCount` counts distinct posts, and `totalEngagement` is
 * likes + comments + shares + saves.
 */
export interface IPlatformComparison {
  platform: string;
  views: number;
  likes: number;
  comments: number;
  shares: number;
  saves: number;
  totalEngagement: number;
  engagementRate: number;
  postCount: number;
  avgViewsPerPost: number;
}

export interface IGrowthTrends {
  views: {
    current: number;
    previous: number;
    growth: number;
    growthPercentage: number;
  };
  engagement: {
    current: number;
    previous: number;
    growth: number;
    growthPercentage: number;
  };
  bestDay: {
    date: string;
    views: number;
  };
  trendingDirection: TrendDirection;
}

export interface IEngagementBreakdown {
  likes: number;
  likesPercentage: number;
  comments: number;
  commentsPercentage: number;
  shares: number;
  sharesPercentage: number;
  saves: number;
  savesPercentage: number;
  total: number;
}

export interface ITopContent {
  viewsAvailability?: 'observed' | 'unavailable';
  impressions?: number | null;
  measurementBasis?: 'period-gain';
  postId: string;
  ingredientId: string;
  title: string;
  description: string;
  platform: string;
  views: number;
  likes: number;
  comments: number;
  shares: number;
  /** Absent on account top posts, which do not carry saves. */
  saves?: number;
  totalEngagement?: number;
  engagementRate: number;
  publishDate: Date | string;
  url?: string;
}
