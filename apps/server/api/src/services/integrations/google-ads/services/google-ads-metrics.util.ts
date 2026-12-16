import type {
  GoogleAdsMetrics,
  GoogleAdsMetricsRow,
} from '@api/services/integrations/google-ads/interfaces/google-ads.interface';

export const GOOGLE_ADS_METRIC_FIELDS = [
  'metrics.impressions',
  'metrics.clicks',
  'metrics.cost_micros',
  'metrics.conversions',
  'metrics.conversions_value',
  'metrics.ctr',
  'metrics.average_cpc',
].join(', ');

/** Google leaves out a metric that has no value, such as the CPC of no clicks. */
export function toGoogleAdsMetrics(row: GoogleAdsMetricsRow): GoogleAdsMetrics {
  return {
    averageCpc: row.averageCpc ?? 0,
    clicks: Number(row.clicks ?? 0),
    conversions: row.conversions ?? 0,
    conversionsValue: row.conversionsValue ?? 0,
    costMicros: Number(row.costMicros ?? 0),
    ctr: row.ctr ?? 0,
    impressions: Number(row.impressions ?? 0),
  };
}
