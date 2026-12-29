import { LeaderboardSort } from '@api/endpoints/analytics/dto/leaderboard-query.dto';
import type { IEntityAnalyticsStats } from '@genfeedai/contracts/interfaces';

/** Default analytics stats for entities with no data */
export const DEFAULT_ANALYTICS: IEntityAnalyticsStats = {
  avgEngagementRate: 0,
  totalEngagement: 0,
  totalPosts: 0,
  totalViews: 0,
};

/** Default brand analytics stats including platforms */
export const DEFAULT_BRAND_ANALYTICS: IEntityAnalyticsStats = {
  ...DEFAULT_ANALYTICS,
  activePlatforms: [] as string[],
};

/** The numeric stat keys a leaderboard can be ranked by */
type SortableMetric =
  | 'totalEngagement'
  | 'totalGenerations'
  | 'totalPosts'
  | 'totalViews';

/** Map sort enum to field name */
export const SORT_FIELD_MAP: Record<LeaderboardSort, SortableMetric> = {
  [LeaderboardSort.VIEWS]: 'totalViews',
  [LeaderboardSort.POSTS]: 'totalPosts',
  [LeaderboardSort.ENGAGEMENT]: 'totalEngagement',
  [LeaderboardSort.GENERATIONS]: 'totalGenerations',
};
