import type { AnalyticsMetric, Platform } from '@genfeedai/contracts';
import type { BrandPerformanceData } from '@genfeedai/services/analytics/analytics.service';
import type { EmptyStateAction } from '@ui/primitives/empty-state';

/** Product {@link Platform} ids. Chart series keys stay lowercase enum values. */
type SocialPlatform = Platform;

export interface PlatformTimeSeriesDataPoint {
  [platform: string]: string | number | null | undefined;
  date: string;
  instagram?: number | null;
  tiktok?: number | null;
  youtube?: number | null;
  facebook?: number | null;
  twitter?: number | null;
  linkedin?: number | null;
  reddit?: number | null;
  pinterest?: number | null;
  medium?: number | null;
}

export interface PlatformTimeSeriesChartProps {
  data: PlatformTimeSeriesDataPoint[];
  platforms?: SocialPlatform[];
  isLoading?: boolean;
  height?: number;
  className?: string;
  /** Next step shown on the empty chart (connect an account, publish). */
  emptyAction?: EmptyStateAction;
}

export interface BrandPerformanceChartProps {
  data: BrandPerformanceData[];
  title?: string;
  metric?:
    | AnalyticsMetric.VIEWS
    | AnalyticsMetric.ENGAGEMENT
    | AnalyticsMetric.POSTS;
  isLoading?: boolean;
  height?: number;
  className?: string;
  /** Next step shown when no brand has any activity in the range. */
  emptyAction?: EmptyStateAction;
}
