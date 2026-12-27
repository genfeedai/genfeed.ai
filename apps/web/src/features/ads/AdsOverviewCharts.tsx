'use client';

import { AdsPlatform } from '@genfeedai/contracts/interfaces';
import { formatFullNumber } from '@genfeedai/helpers/formatting/format/format.helper';
import { useLocale, useTranslations } from 'next-intl';
import { SeriesChart } from '@/components/analytics/charts/series/series-chart';
import { WorkspaceSurface } from '@/components/overview/WorkspaceSurface';
import { formatAdMoney } from '@/features/ads/ads-manager.helpers';
import { toDailySeries } from '@/features/ads/ads-overview.helpers';
import type { AdsOverviewChartsProps } from '@/features/ads/props/ads-overview.props';
import {
  chartNeutralSeries,
  chartPlatformColor,
} from '@/features/analytics/components/analytics/charts/chart-theme';

/** Brand colours, except where two platforms would share a red or a blue. */
const PLATFORM_COLORS: Record<AdsPlatform, string> = {
  [AdsPlatform.GOOGLE]: 'hsl(var(--warning))',
  [AdsPlatform.LINKEDIN]: 'hsl(var(--success))',
  [AdsPlatform.META]: chartPlatformColor('facebook'),
  [AdsPlatform.TIKTOK]: chartPlatformColor('tiktok'),
  [AdsPlatform.X]: chartNeutralSeries[0],
};

/** Spend and clicks per day, stacked by ad platform. */
export default function AdsOverviewCharts({
  currency,
  entries,
  period,
}: AdsOverviewChartsProps) {
  const translate = useTranslations('pages.adsManager');
  const locale = useLocale();
  const series = [...new Set(entries.map(({ platform }) => platform))].map(
    (platform) => ({
      color: PLATFORM_COLORS[platform],
      key: platform,
      label: translate(`platforms.${platform}`),
    }),
  );
  const format = {
    clicks: formatFullNumber,
    spend: (value: number) => formatAdMoney(value, currency, locale),
  };

  return (
    <div className="grid gap-4 lg:grid-cols-2">
      {(['spend', 'clicks'] as const).map((metric) => (
        <WorkspaceSurface
          key={metric}
          title={translate(`overview.perDay.${metric}`)}
        >
          <SeriesChart
            ariaLabel={translate(`overview.perDay.${metric}`)}
            data={toDailySeries(entries, metric, period)}
            emptyLabel={translate('overview.perDay.empty')}
            height={220}
            series={series}
            valueFormatter={format[metric]}
            variant="stackedBar"
          />
        </WorkspaceSurface>
      ))}
    </div>
  );
}
