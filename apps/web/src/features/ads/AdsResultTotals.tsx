'use client';

import { formatFullNumber } from '@genfeedai/helpers/formatting/format/format.helper';
import MetricCard from '@ui/card/metric-card/MetricCard';
import { MetricCardGrid } from '@ui/dashboard/MetricCardGrid';
import { useLocale, useTranslations } from 'next-intl';
import {
  formatAdMoney,
  formatAdRate,
  formatAdRoas,
  sumResults,
} from '@/features/ads/ads-manager.helpers';
import type { AdsResultTotalsProps } from '@/features/ads/props/ads-manager.props';

/** Totals of the rows on screen, so they always match the table below. */
export default function AdsResultTotals({
  currency,
  isLoading,
  previousRows,
  rows,
}: AdsResultTotalsProps) {
  const translate = useTranslations('pages.adsManager.columns');
  const locale = useLocale();
  const totals = sumResults(rows);
  const previous = previousRows && sumResults(previousRows);
  const metrics = {
    spend: formatAdMoney(totals.spend, currency, locale),
    impressions: formatFullNumber(totals.impressions),
    clicks: formatFullNumber(totals.clicks),
    ctr: totals.ctr === undefined ? '—' : formatAdRate(totals.ctr, locale),
    conversions:
      totals.conversions === undefined
        ? '—'
        : formatFullNumber(totals.conversions),
    roas: totals.roas === undefined ? '—' : formatAdRoas(totals.roas, locale),
  };
  function getTrend(key: keyof typeof metrics): number | undefined {
    const now = totals[key];
    const before = previous?.[key];
    return now !== undefined && before
      ? ((now - before) / before) * 100
      : undefined;
  }

  return (
    <MetricCardGrid columns={6}>
      {(Object.keys(metrics) as (keyof typeof metrics)[]).map((key) => (
        <MetricCard
          isLoading={isLoading}
          isTrendNeutral={key === 'spend'}
          key={key}
          label={translate(key)}
          size="sm"
          trend={getTrend(key)}
          value={metrics[key]}
        />
      ))}
    </MetricCardGrid>
  );
}
