import { buildSerializer } from '@serializers/builders';
import {
  accountAnalyticsDetailSerializerConfig,
  accountAnalyticsListSerializerConfig,
  accountAnalyticsTopSerializerConfig,
  analyticsBrandLeaderboardSerializerConfig,
  analyticsBrandStatsSerializerConfig,
  analyticsEngagementSerializerConfig,
  analyticsGrowthSerializerConfig,
  analyticsHooksSerializerConfig,
  analyticsOrgLeaderboardSerializerConfig,
  analyticsOrgStatsSerializerConfig,
  analyticsOverviewSerializerConfig,
  analyticsPlatformSerializerConfig,
  analyticsSerializerConfig,
  analyticsTimeSeriesWithPlatformsSerializerConfig,
  analyticsTopContentSerializerConfig,
  analyticsTopPostSerializerConfig,
  analyticsTrendSerializerConfig,
  analyticsWinnerPostSerializerConfig,
  dailyCoachSerializerConfig,
  fleetEvaluationPolicySerializerConfig,
  xGrowthReportSerializerConfig,
} from '@serializers/configs';

export const { AnalyticSerializer } = buildSerializer(
  'server',
  analyticsSerializerConfig,
);

export const { AnalyticsBrandLeaderboardSerializer } = buildSerializer(
  'server',
  analyticsBrandLeaderboardSerializerConfig,
);

export const { AnalyticsBrandStatsSerializer } = buildSerializer(
  'server',
  analyticsBrandStatsSerializerConfig,
);

export const { AnalyticsEngagementSerializer } = buildSerializer(
  'server',
  analyticsEngagementSerializerConfig,
);

export const { AnalyticsGrowthSerializer } = buildSerializer(
  'server',
  analyticsGrowthSerializerConfig,
);

export const { AnalyticsHooksSerializer } = buildSerializer(
  'server',
  analyticsHooksSerializerConfig,
);

export const { AnalyticsOrgLeaderboardSerializer } = buildSerializer(
  'server',
  analyticsOrgLeaderboardSerializerConfig,
);

export const { AnalyticsOrgStatsSerializer } = buildSerializer(
  'server',
  analyticsOrgStatsSerializerConfig,
);

export const { AnalyticsOverviewSerializer } = buildSerializer(
  'server',
  analyticsOverviewSerializerConfig,
);

export const { AnalyticsPlatformSerializer } = buildSerializer(
  'server',
  analyticsPlatformSerializerConfig,
);

export const { AnalyticsTimeseriesWithPlatformsSerializer } = buildSerializer(
  'server',
  analyticsTimeSeriesWithPlatformsSerializerConfig,
);

export const { AnalyticsTopContentSerializer } = buildSerializer(
  'server',
  analyticsTopContentSerializerConfig,
);

export const { AnalyticsTopPostSerializer } = buildSerializer(
  'server',
  analyticsTopPostSerializerConfig,
);

export const { AnalyticsWinnerPostSerializer } = buildSerializer(
  'server',
  analyticsWinnerPostSerializerConfig,
);

export const { AnalyticsTrendSerializer } = buildSerializer(
  'server',
  analyticsTrendSerializerConfig,
);

export const { AccountAnalyticsListSerializer } = buildSerializer(
  'server',
  accountAnalyticsListSerializerConfig,
);

export const { AccountAnalyticsTopSerializer } = buildSerializer(
  'server',
  accountAnalyticsTopSerializerConfig,
);

export const { AccountAnalyticsDetailSerializer } = buildSerializer(
  'server',
  accountAnalyticsDetailSerializerConfig,
);

export const { DailyCoachSerializer } = buildSerializer(
  'server',
  dailyCoachSerializerConfig,
);
export const { FleetEvaluationPolicySerializer } = buildSerializer(
  'server',
  fleetEvaluationPolicySerializerConfig,
);

export const { XGrowthReportSerializer } = buildSerializer(
  'server',
  xGrowthReportSerializerConfig,
);
