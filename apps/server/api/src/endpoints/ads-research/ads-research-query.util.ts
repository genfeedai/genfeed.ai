import { AdsChannel, AdsPlatform } from '@genfeedai/contracts/interfaces';
import type {
  AdsResearchFilters,
  AdsResearchMetric,
  AdsResearchPlatform,
} from '@genfeedai/contracts/interfaces/integrations/ads-research.interface';

export function normalizeAdsResearchFilters(
  filters: AdsResearchFilters,
): AdsResearchFilters {
  return {
    ...filters,
    channel: filters.channel || AdsChannel.ALL,
    limit: filters.limit ? Math.min(filters.limit, 24) : 12,
    metric: filters.metric || 'performanceScore',
    source: filters.source || 'all',
    timeframe: filters.timeframe || 'last_30_days',
  };
}

export function toAdsPatternPlatform(platform: AdsResearchPlatform): string {
  switch (platform) {
    case AdsPlatform.META:
      return 'facebook';
    case AdsPlatform.TIKTOK:
      return 'tiktok';
    case AdsPlatform.X:
      return 'x_ads';
    case AdsPlatform.GOOGLE:
      return 'google_ads';
  }
}

export function toAdsGatewayMetric(metric?: AdsResearchMetric): string {
  if (!metric || metric === 'spendEfficiency') {
    return 'performanceScore';
  }

  return metric;
}

export function toAdsDatePreset(
  timeframe?: AdsResearchFilters['timeframe'],
): string {
  switch (timeframe) {
    case 'last_7_days':
      return 'last_7d';
    case 'last_90_days':
      return 'last_90d';
    case 'all_time':
      return 'maximum';
    default:
      return 'last_30d';
  }
}
