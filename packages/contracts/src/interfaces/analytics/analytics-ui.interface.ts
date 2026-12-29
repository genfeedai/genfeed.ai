import type { AnalyticsMetric } from '../..';
import type { IconType } from '../ui/icon.interface';

export interface AnalyticsStat {
  label: string;
  value: string;
  /** Set when there is no number to show; read out instead of the value. */
  unavailableLabel?: string;
  icon: IconType;
  accent: string;
}

export interface PostPerformanceDataPoint {
  timestamp: string;
  views: number;
  engagement: number;
}

export type BrandPerformanceMetricType =
  | AnalyticsMetric.VIEWS
  | AnalyticsMetric.ENGAGEMENT
  | AnalyticsMetric.POSTS;

export type PlatformComparisonMetricType =
  | AnalyticsMetric.VIEWS
  | AnalyticsMetric.LIKES
  | AnalyticsMetric.COMMENTS
  | AnalyticsMetric.SHARES;
