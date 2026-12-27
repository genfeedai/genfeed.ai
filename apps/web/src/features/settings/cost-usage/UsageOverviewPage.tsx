'use client';

import type { ICostReportBrandTotals } from '@genfeedai/contracts/interfaces/billing';
import type { TableColumn } from '@props/ui/display/table.props';
import { useQuery } from '@tanstack/react-query';
import Card from '@ui/card/Card';
import MetricCard from '@ui/card/metric-card/MetricCard';
import { MetricCardGrid } from '@ui/dashboard/MetricCardGrid';
import AppTable from '@ui/display/table/Table';
import { ChartEmptyState } from '@ui/primitives/chart-empty-state';
import { Text } from '@ui/typography/text';
import dynamic from 'next/dynamic';
import { useTranslations } from 'next-intl';
import { type ReactElement, useMemo } from 'react';
import AccountUsageCard from '@/features/settings/account-usage/AccountUsageCard';
import UsagePageLayout from '@/features/settings/cost-usage/UsagePageLayout';
import {
  type UsagePageProps,
  useUsageReport,
} from '@/features/settings/cost-usage/use-usage-report';
import {
  usageDailySeries,
  usageSharePercent,
} from '@/features/settings/cost-usage/usage-report.util';

const CostUsageChart = dynamic(
  () => import('./CostUsageChart').then((m) => m.CostUsageChart),
  { ssr: false },
);

export default function UsageOverviewPage({
  lockedBrandId,
}: UsagePageProps): ReactElement {
  const translate = useTranslations('pages.costUsage');
  const { canLoad, getCostsService, organizationId, query } = useUsageReport({
    lockedBrandId,
  });
  const {
    data: summary,
    error,
    isFetching,
    isLoading,
    refetch,
  } = useQuery({
    enabled: canLoad,
    queryKey: ['settings-cost-summary', organizationId, query],
    queryFn: async () => (await getCostsService()).getSummary(query),
  });
  const daily = useMemo(
    () =>
      summary ? usageDailySeries(summary.daily, summary.from, summary.to) : [],
    [summary],
  );
  const brandColumns: TableColumn<ICostReportBrandTotals>[] = [
    { header: translate('tables.headers.brand'), key: 'brandLabel' },
    {
      header: translate('tables.headers.usageShare'),
      key: 'creditsUsed',
      render: (row) =>
        row.creditsUsed === 0 && row.generationCount > 0
          ? translate('notRecorded')
          : `${usageSharePercent(row.creditsUsed, summary?.total.creditsUsed ?? 0)}%`,
    },
    { header: translate('tables.headers.generations'), key: 'generationCount' },
  ];

  return (
    <UsagePageLayout
      isRefreshing={isFetching}
      lockedBrandId={lockedBrandId}
      onRefresh={() => void refetch()}
      title={translate('titles.overview')}
    >
      {error ? (
        <Card>
          <Text color="muted">{translate('errors.loadTitle')}</Text>
        </Card>
      ) : null}
      {lockedBrandId ? null : <AccountUsageCard />}
      <MetricCardGrid columns={2}>
        <MetricCard
          isLoading={isLoading}
          label={translate('metrics.generations.label')}
          value={summary?.total.generationCount.toLocaleString('en-US') ?? '—'}
        />
        <MetricCard
          isLoading={isLoading}
          label={translate('metrics.activeDays.label')}
          value={
            summary
              ? String(
                  summary.daily.filter(
                    (day) => day.generationCount > 0 || day.creditsUsed > 0,
                  ).length,
                )
              : '—'
          }
        />
      </MetricCardGrid>
      <div className="grid gap-4 lg:grid-cols-2">
        {(['usageShare', 'generationCount'] as const).map((metric) => (
          <Card key={metric}>
            <Text as="h2" weight="semibold">
              {translate(`charts.${metric}`)}
            </Text>
            {isLoading ? (
              <Text color="muted">{translate('charts.loading')}</Text>
            ) : !summary ||
              (summary.total.generationCount === 0 &&
                summary.total.creditsUsed === 0) ? (
              <div className="relative h-60">
                <ChartEmptyState
                  shape={metric === 'usageShare' ? 'area' : 'bars'}
                  title={translate('tables.emptyLabel')}
                />
              </div>
            ) : (
              <CostUsageChart
                daily={daily}
                label={translate(`charts.${metric}`)}
                metric={metric}
              />
            )}
          </Card>
        ))}
      </div>
      {lockedBrandId ? null : (
        <AppTable
          columns={brandColumns}
          emptyLabel={translate('tables.emptyLabel')}
          getRowKey={(row) => row.brandId ?? '__no_brand__'}
          isLoading={isLoading}
          items={summary?.byBrand ?? []}
          label={translate('tables.brandSplit.label')}
        />
      )}
    </UsagePageLayout>
  );
}
