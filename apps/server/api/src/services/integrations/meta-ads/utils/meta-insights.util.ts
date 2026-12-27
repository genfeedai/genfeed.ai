import type {
  MetaInsightsData,
  MetaInsightsParams,
} from '@api/services/integrations/meta-ads/interfaces/meta-ads.interface';

export function metaInsightsQuery(params?: MetaInsightsParams) {
  const fields = (
    params?.fields || [
      'spend',
      'impressions',
      'clicks',
      'ctr',
      'cpc',
      'cpm',
      'reach',
      'frequency',
      'actions',
      'action_values',
      'cost_per_action_type',
    ]
  ).join(',');

  const queryParams: Record<string, unknown> = { fields };

  if (params?.datePreset) {
    queryParams.date_preset = params.datePreset;
  } else if (params?.timeRange) {
    queryParams.time_range = JSON.stringify(params.timeRange);
  }

  return queryParams;
}

export function normalizeMetaInsights(
  row: Record<string, unknown>,
): MetaInsightsData {
  // Meta omits these when there are none, and `undefined` is not a JSON value.
  return {
    ...(row.actions
      ? { actions: row.actions as MetaInsightsData['actions'] }
      : {}),
    ...(row.action_values
      ? {
          actionValues: row.action_values as MetaInsightsData['actionValues'],
        }
      : {}),
    ...(row.reach == null ? {} : { reach: Number(row.reach) }),
    clicks: Number(row.clicks || 0),
    conversions: extractConversions(row),
    costPerResult: Number(
      (row.cost_per_action_type as Array<{ value: string }>)?.[0]?.value || 0,
    ),
    cpc: Number(row.cpc || 0),
    cpm: Number(row.cpm || 0),
    ctr: Number(row.ctr || 0),
    dateStart: String(row.date_start || ''),
    dateStop: String(row.date_stop || ''),
    frequency: Number(row.frequency || 0),
    impressions: Number(row.impressions || 0),
    spend: Number(row.spend || 0),
  };
}

function extractConversions(row: Record<string, unknown>): number {
  const actions = row.actions as
    | Array<{ action_type: string; value: string }>
    | undefined;
  if (!actions) return 0;
  const conversion = actions.find(
    (a) =>
      a.action_type === 'offsite_conversion' ||
      a.action_type.startsWith('offsite_conversion.'),
  );
  return conversion ? Number(conversion.value) : 0;
}

export function extractMetaMetricValue(
  insights: MetaInsightsData,
  metric: string,
): number {
  const metricMap: Record<string, number> = {
    clicks: insights.clicks,
    conversions: insights.conversions || 0,
    cpc: insights.cpc,
    cpm: insights.cpm,
    ctr: insights.ctr,
    impressions: insights.impressions,
    reach: insights.reach || 0,
    spend: insights.spend,
  };
  return metricMap[metric] || 0;
}

export function deliveredMetaResults(
  rows: Record<string, unknown>[],
  adAccountId: string,
  entityField: string,
  parentField: string,
  parentId?: string,
) {
  return rows.flatMap((row) => {
    const entityId = row[entityField];
    if (
      typeof entityId !== 'string' ||
      !entityId ||
      `act_${row.account_id}` !== adAccountId ||
      (parentId && row[parentField] !== parentId)
    )
      return [];
    const insights = normalizeMetaInsights(row);
    return insights.impressions > 0 || insights.spend > 0 || insights.clicks > 0
      ? [{ entityId, insights }]
      : [];
  });
}
