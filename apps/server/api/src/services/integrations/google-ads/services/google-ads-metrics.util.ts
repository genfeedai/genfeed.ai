import type {
  GoogleAdsEntityMetrics,
  GoogleAdsEntityMetricsParams,
  GoogleAdsEntityMetricsRow,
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

const ENTITY_REPORTS = {
  ad: {
    id: 'ad_group_ad.ad.id',
    parent: 'ad_group.id',
    resource: 'ad_group_ad',
  },
  adset: { id: 'ad_group.id', parent: 'campaign.id', resource: 'ad_group' },
  campaign: { id: 'campaign.id', parent: undefined, resource: 'campaign' },
};

/** Without `segments.date` in SELECT, Google adds the days up to one row each. */
export function buildGoogleAdsEntityMetricsQuery({
  dateRange,
  level,
  parentId,
}: GoogleAdsEntityMetricsParams): string {
  const { id, parent, resource } = ENTITY_REPORTS[level];
  const conditions: string[] = [];
  if (parent && parentId) {
    conditions.push(`${parent} = ${parentId}`);
  }
  if (dateRange) {
    conditions.push(
      `segments.date BETWEEN '${dateRange.startDate}' AND '${dateRange.endDate}'`,
    );
  }
  // An account keeps every ad it ever had; only the ones that ran matter here.
  if (parent && !parentId) {
    conditions.push('metrics.impressions > 0');
  }
  const where = conditions.length ? ` WHERE ${conditions.join(' AND ')}` : '';

  return `SELECT ${id}, ${GOOGLE_ADS_METRIC_FIELDS} FROM ${resource}${where}`;
}

export function buildGoogleAdsDailyMetricsQuery(
  dateRange: GoogleAdsEntityMetricsParams['dateRange'],
): string {
  const where = dateRange
    ? ` WHERE segments.date BETWEEN '${dateRange.startDate}' AND '${dateRange.endDate}'`
    : '';
  return `SELECT segments.date, ${GOOGLE_ADS_METRIC_FIELDS} FROM customer${where}`;
}

export function toGoogleAdsEntityMetrics(
  row: GoogleAdsEntityMetricsRow,
): GoogleAdsEntityMetrics[] {
  const id = row.adGroupAd?.ad.id ?? row.adGroup?.id ?? row.campaign?.id;
  return id ? [{ ...toGoogleAdsMetrics(row.metrics), id }] : [];
}
