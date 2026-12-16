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
  rows,
}: AdsResultTotalsProps) {
  const translate = useTranslations('pages.adsManager.columns');
  const locale = useLocale();
  const totals = sumResults(rows);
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
  return (
    <MetricCardGrid columns={6}>
      {(Object.keys(metrics) as (keyof typeof metrics)[]).map((key) => (
        <MetricCard
          isLoading={isLoading}
          key={key}
          label={translate(key)}
          size="sm"
          value={metrics[key]}
        />
      ))}
    </MetricCardGrid>
  );
}
