'use client';
import { CardGap } from '@genfeedai/contracts';
import { formatCompactNumberIntl } from '@helpers/formatting/format/format.helper';
import { useAuthedService } from '@hooks/auth/use-authed-service/use-authed-service';
import {
  AnalyticsService,
  type IBusinessAnalytics,
} from '@services/analytics/analytics.service';
import { useQuery } from '@tanstack/react-query';
import Card from '@ui/card/Card';
import Table from '@ui/display/table/Table';
import KPISection from '@ui/kpi/kpi-section/KPISection';
import Loading from '@ui/loading/default/Loading';
import { Alert } from '@ui/primitives/alert';
import { EmptyState } from '@ui/primitives/empty-state';
import { SimpleTooltip } from '@ui/primitives/tooltip';
import {
  AudioLines,
  Banknote,
  Box,
  CreditCard,
  FileText,
  Image,
  Music,
  Sparkles,
  Video,
} from 'lucide-react';
import { useTranslations } from 'next-intl';
import type {
  ComparisonCardProps,
  DailySeriesChartProps,
  LeaderTableProps,
  ProjectionCardProps,
} from '@/features/admin/props/analytics.props';

const _currencyFormatter = new Intl.NumberFormat('en-US', {
  currency: 'USD',
  maximumFractionDigits: 0,
  style: 'currency',
});

function formatCurrency(value: number): string {
  return _currencyFormatter.format(value);
}

function _formatPercent(value: number): string {
  if (!Number.isFinite(value)) return '-';
  return `${value >= 0 ? '+' : ''}${value.toFixed(1)}%`;
}

const CATEGORY_ICONS: Record<string, typeof Box> = {
  AUDIO: AudioLines,
  IMAGE: Image,
  MUSIC: Music,
  TEXT: FileText,
  VIDEO: Video,
};

function LeaderTable({
  title,
  leaders,
  valueFormatter,
  valueLabel,
}: LeaderTableProps) {
  const translate = useTranslations('pages.adminOverview.business');

  return (
    <Card gap={CardGap.NONE} label={title}>
      {leaders.length === 0 ? (
        <EmptyState title={translate('noData')} />
      ) : (
        <Table<LeaderTableProps['leaders'][number]>
          ariaLabel={title}
          columns={[
            {
              className: 'text-muted-foreground',
              header: '#',
              key: 'rank',
              render: (leader) => leaders.indexOf(leader) + 1,
            },
            {
              className: 'font-medium',
              header: translate('organization'),
              key: 'organizationName',
            },
            {
              className: 'text-right tabular-nums',
              header: valueLabel,
              key: 'value',
              render: valueFormatter,
            },
          ]}
          density="compact"
          framed={false}
          getRowKey={(leader) => leader.organizationId}
          items={leaders}
        />
      )}
    </Card>
  );
}

function ComparisonCard({
  title,
  leftLabel,
  leftValue,
  rightLabel,
  rightValue,
  difference,
}: ComparisonCardProps) {
  const translate = useTranslations('pages.adminOverview.business');

  return (
    <Card gap={CardGap.NONE} label={title}>
      <div className="flex items-end justify-between gap-4">
        <div>
          <p className="text-xs text-muted-foreground">{leftLabel}</p>
          <p className="text-lg font-semibold tabular-nums text-foreground">
            {leftValue}
          </p>
        </div>
        <div className="text-muted-foreground">{translate('versus')}</div>
        <div className="text-right">
          <p className="text-xs text-muted-foreground">{rightLabel}</p>
          <p className="text-lg font-semibold tabular-nums text-foreground">
            {rightValue}
          </p>
        </div>
      </div>
      {difference && (
        <p className="mt-2 text-xs text-muted-foreground">{difference}</p>
      )}
    </Card>
  );
}

function DailySeriesChart({
  title,
  data,
  valueKey,
  formatter,
}: DailySeriesChartProps) {
  const translate = useTranslations('pages.adminOverview.business');

  if (data.length === 0) {
    return (
      <Card gap={CardGap.NONE} label={title}>
        <EmptyState title={translate('noData')} />
      </Card>
    );
  }

  const values = data.map((d) => (d[valueKey] as number) ?? 0);
  const maxValue = Math.max(...values, 1);

  return (
    <Card gap={CardGap.NONE} label={title}>
      <div className="flex h-32 items-end gap-px">
        {data.map((point) => {
          const value = (point[valueKey] as number) ?? 0;
          const height = (value / maxValue) * 100;
          return (
            <SimpleTooltip
              key={point.date}
              label={`${point.date}: ${formatter(value)}`}
            >
              <div
                className="group relative flex-1"
                data-testid="daily-chart-bar"
              >
                <div
                  className="w-full rounded-t bg-primary/60 transition-colors group-hover:bg-primary"
                  style={{ height: `${Math.max(height, 2)}%` }}
                />
              </div>
            </SimpleTooltip>
          );
        })}
      </div>
      <div className="mt-1 flex justify-between text-2xs text-muted-foreground">
        <span>{data[0]?.date?.slice(5)}</span>
        <span>{data[data.length - 1]?.date?.slice(5)}</span>
      </div>
    </Card>
  );
}

function ProjectionCard({ projections }: ProjectionCardProps) {
  const translate = useTranslations('pages.adminOverview.business');

  if (projections.insufficientData) {
    return (
      <Card gap={CardGap.NONE} label={translate('projectionsTitle')}>
        <p className="text-sm text-muted-foreground">
          {translate('projectionsInsufficient')}
        </p>
      </Card>
    );
  }

  return (
    <Card
      gap={CardGap.NONE}
      label={translate('projectionsTitle')}
      description={translate('projectionsDescription')}
    >
      <div className="grid grid-cols-3 gap-4">
        <div>
          <p className="text-xs text-muted-foreground">
            {translate('revenue')}
          </p>
          <p className="text-lg font-semibold tabular-nums text-foreground">
            {projections.revenueNext30d !== null
              ? formatCurrency(projections.revenueNext30d)
              : '-'}
          </p>
        </div>
        <div>
          <p className="text-xs text-muted-foreground">
            {translate('credits')}
          </p>
          <p className="text-lg font-semibold tabular-nums text-foreground">
            {projections.creditsNext30d !== null
              ? formatCompactNumberIntl(projections.creditsNext30d)
              : '-'}
          </p>
        </div>
        <div>
          <p className="text-xs text-muted-foreground">
            {translate('ingredients')}
          </p>
          <p className="text-lg font-semibold tabular-nums text-foreground">
            {projections.ingredientsNext30d !== null
              ? formatCompactNumberIntl(projections.ingredientsNext30d)
              : '-'}
          </p>
        </div>
      </div>
    </Card>
  );
}

export default function BusinessDashboard() {
  const translate = useTranslations('pages.adminOverview.business');
  const getAnalyticsService = useAuthedService((token) =>
    AnalyticsService.getInstance(token),
  );

  const { data, isLoading, error } = useQuery<IBusinessAnalytics>({
    queryKey: ['business-analytics'],
    queryFn: async () => {
      const service = await getAnalyticsService();
      return service.getBusinessAnalytics();
    },
    staleTime: 5 * 60 * 1000,
  });

  if (error && !data) {
    return <Alert variant="destructive">{translate('loadError')}</Alert>;
  }

  if (!isLoading && !data) {
    return <Alert variant="warning">{translate('empty')}</Alert>;
  }

  return (
    <div className="space-y-6">
      {/* Revenue KPIs */}
      <KPISection
        title={translate('revenue')}
        items={[
          {
            icon: Banknote,
            label: translate('today'),
            trend: data?.revenue.wowGrowth,
            trendLabel: translate('weekOverWeek'),
            value: formatCurrency(data?.revenue.today ?? 0),
          },
          {
            icon: Banknote,
            label: translate('last7Days'),
            value: formatCurrency(data?.revenue.last7d ?? 0),
          },
          {
            icon: Banknote,
            label: translate('last30Days'),
            value: formatCurrency(data?.revenue.last30d ?? 0),
          },
          {
            icon: Banknote,
            label: translate('monthToDate'),
            value: formatCurrency(data?.revenue.mtd ?? 0),
          },
        ]}
        gridCols={{ desktop: 4, mobile: 2 }}
        isLoading={isLoading}
      />

      {/* Credits KPIs */}
      <KPISection
        title={translate('credits')}
        items={[
          {
            icon: CreditCard,
            label: translate('creditsSold'),
            trend: data?.credits.wowGrowth,
            trendLabel: translate('weekOverWeek'),
            value: formatCompactNumberIntl(data?.credits.sold ?? 0),
          },
          {
            icon: Sparkles,
            label: translate('creditsConsumed'),
            value: formatCompactNumberIntl(data?.credits.consumed ?? 0),
          },
        ]}
        gridCols={{ desktop: 2, mobile: 1 }}
        isLoading={isLoading}
      />

      {/* Ingredients KPIs */}
      <KPISection
        title={translate('ingredientsGenerated')}
        items={[
          {
            icon: Box,
            label: translate('today'),
            trend: data?.ingredients.wowGrowth,
            trendLabel: translate('weekOverWeek'),
            value: formatCompactNumberIntl(data?.ingredients.today ?? 0),
          },
          {
            icon: Box,
            label: translate('last7Days'),
            value: formatCompactNumberIntl(data?.ingredients.last7d ?? 0),
          },
          {
            icon: Box,
            label: translate('last30Days'),
            value: formatCompactNumberIntl(data?.ingredients.last30d ?? 0),
          },
        ]}
        gridCols={{ desktop: 3, mobile: 1 }}
        isLoading={isLoading}
      />

      {data ? (
        <>
          {/* Category Breakdown: the shared KPI tiles */}
          {data.ingredients.categoryBreakdown.length > 0 && (
            <KPISection
              title={translate('ingredientCategories')}
              size="sm"
              gridCols={{ desktop: 5, mobile: 1 }}
              items={data.ingredients.categoryBreakdown.map((item) => ({
                icon: CATEGORY_ICONS[item.category.toUpperCase()] ?? Box,
                label:
                  item.category.charAt(0) +
                  item.category.slice(1).toLowerCase(),
                value: formatCompactNumberIntl(item.count),
              }))}
            />
          )}

          {/* Daily Series Charts */}
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <DailySeriesChart
              title={translate('dailyRevenue')}
              data={data.revenue.dailySeries}
              valueKey="amount"
              formatter={formatCurrency}
            />
            <DailySeriesChart
              title={translate('dailyIngredients')}
              data={data.ingredients.dailySeries}
              valueKey="count"
              formatter={(v) => formatCompactNumberIntl(v)}
            />
          </div>

          {/* Comparison Cards */}
          <div>
            <h2 className="mb-4 text-xl font-semibold tracking-[-0.02em] text-foreground">
              {translate('comparisons')}
            </h2>
            <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
              <ComparisonCard
                title={translate('cashInVsUsage')}
                leftLabel={translate('cashIn')}
                leftValue={formatCurrency(
                  data.comparisons.cashInVsUsageValue.cashIn,
                )}
                rightLabel={translate('usageValue')}
                rightValue={formatCurrency(
                  data.comparisons.cashInVsUsageValue.usageValue,
                )}
              />
              <ComparisonCard
                title={translate('soldVsConsumed')}
                leftLabel={translate('sold')}
                leftValue={formatCompactNumberIntl(
                  data.comparisons.soldVsConsumed.sold,
                )}
                rightLabel={translate('consumed')}
                rightValue={formatCompactNumberIntl(
                  data.comparisons.soldVsConsumed.consumed,
                )}
              />
              <ComparisonCard
                title={translate('outstandingPrepaid')}
                leftLabel={translate('prepaidBalance')}
                leftValue={formatCurrency(data.comparisons.outstandingPrepaid)}
                rightLabel=""
                rightValue=""
                difference={translate('prepaidDifference')}
              />
            </div>
          </div>

          {/* Projections */}
          <div>
            <h2 className="mb-4 text-xl font-semibold tracking-[-0.02em] text-foreground">
              {translate('projections')}
            </h2>
            <ProjectionCard projections={data.projections} />
          </div>

          {/* Leader Tables */}
          <div>
            <h2 className="mb-4 text-xl font-semibold tracking-[-0.02em] text-foreground">
              {translate('topOrganizations')}
            </h2>
            <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
              <LeaderTable
                title={translate('byRevenue')}
                leaders={data.leaders.byRevenue}
                valueFormatter={(item) => formatCurrency(item.amount ?? 0)}
                valueLabel={translate('revenue')}
              />
              <LeaderTable
                title={translate('byCredits')}
                leaders={data.leaders.byCredits}
                valueFormatter={(item) =>
                  formatCompactNumberIntl(item.amount ?? 0)
                }
                valueLabel={translate('credits')}
              />
              <LeaderTable
                title={translate('byIngredients')}
                leaders={data.leaders.byIngredients}
                valueFormatter={(item) =>
                  formatCompactNumberIntl(item.count ?? 0)
                }
                valueLabel={translate('count')}
              />
            </div>
          </div>
        </>
      ) : (
        <Loading isFullSize={false} />
      )}
    </div>
  );
}
