'use client';

import { ButtonVariant, Timeframe } from '@genfeedai/contracts';
import { APP_ROUTES } from '@genfeedai/contracts/constants';
import type { DateRange } from '@genfeedai/contracts/interfaces/utils/date.interface';
import { cn } from '@helpers/formatting/cn/cn.util';
import type { KPICardProps } from '@props/ui/kpi/kpi-card.props';
import AppTable from '@ui/display/table/Table';
import KPISection from '@ui/kpi/kpi-section/KPISection';
import AdminPageShell from '@ui/layout/admin-page-shell/AdminPageShell';
import { Alert } from '@ui/primitives/alert';
import { Badge } from '@ui/primitives/badge';
import { Button } from '@ui/primitives/button';
import DateRangePicker from '@ui/primitives/date-range-picker';
import { BLOCK_GAP_CLASS, BLOCK_STACK_CLASS } from '@ui/styles/block-spacing';
import {
  Briefcase,
  Building2,
  Clock,
  Cpu,
  CreditCard,
  Newspaper,
  Users,
  Workflow,
} from 'lucide-react';
import dynamic from 'next/dynamic';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import type { LeaderboardCardProps } from '@/features/admin/props/dashboard.props';
import LeaderboardCard from '@/features/analytics/components/leaderboard/LeaderboardCard';
import {
  entityColumn,
  postsColumn,
  rankColumn,
} from '@/features/analytics/components/leaderboard/leaderboard-columns';
import { useAdminStats } from '@/hooks/data/analytics/use-admin-stats/use-admin-stats';

// Lazy-load the chart component to avoid bundling recharts in the initial chunk
const ActivityChart = dynamic(() => import('./activity-chart'), { ssr: false });

function formatNumber(num: number | undefined): string {
  if (num === undefined) {
    return '—';
  }
  if (num >= 1000000) {
    return `${(num / 1000000).toFixed(1)}M`;
  }
  if (num >= 1000) {
    return `${(num / 1000).toFixed(1)}K`;
  }
  return num.toLocaleString();
}

// ActivityChart is lazy-loaded via dynamic import (see top of file)

function OrganizationsLeaderboard({ data, isLoading }: LeaderboardCardProps) {
  const translate = useTranslations('common');
  const dashboardT = useTranslations('pages.adminOverview.dashboard');

  return (
    <LeaderboardCard
      isLoading={isLoading}
      title={dashboardT('topOrganizations')}
      viewAllHref={APP_ROUTES.ADMIN.CUSTOMERS.ORGANIZATIONS}
    >
      <AppTable<LeaderboardCardProps['data'][number]>
        columns={[
          rankColumn((item) => item.rank),
          entityColumn(dashboardT('organization'), (item) => ({
            href: `${APP_ROUTES.ADMIN.CUSTOMERS.ORGANIZATIONS}/${item.organization.id}`,
            name: item.organization.name,
            src: item.organization.logo,
          })),
          postsColumn(
            translate('leaderboard.posts'),
            (item) => item.totalPosts,
          ),
          {
            className: 'text-right',
            header: dashboardT('growth'),
            key: 'growth',
            render: (item) => (
              <Badge
                casing="normal"
                shape="pill"
                variant={
                  item.growth > 0
                    ? 'success'
                    : item.growth < 0
                      ? 'destructive'
                      : 'secondary'
                }
              >
                {item.growth > 0 ? '+' : ''}
                {item.growth}%
              </Badge>
            ),
          },
        ]}
        emptyLabel={dashboardT('emptyOrganizations')}
        framed={false}
        getRowKey={(item) => item.organization.id}
        isLoading={false}
        items={data}
      />
    </LeaderboardCard>
  );
}

export default function OverviewPage() {
  const translate = useTranslations('common');
  const dashboardT = useTranslations('pages.adminOverview.dashboard');
  const [dateRange, setDateRange] = useState<DateRange | null>(null);
  const {
    stats,
    leaderboard,
    timeseries,
    isError,
    isLoading,
    isRefreshing,
    refresh,
  } = useAdminStats(dateRange);
  const hasFailedStats = isError && !stats;

  // One grid: every platform count is the same tile. Totals only: the API has
  // no period-over-period figures, so no trend is shown.
  const kpiItems: KPICardProps[] = [
    {
      icon: Users,
      label: dashboardT('totalUsers'),
      value: formatNumber(stats?.totalUsers),
    },
    {
      icon: Building2,
      label: dashboardT('organizations'),
      value: formatNumber(stats?.totalOrganizations),
    },
    {
      icon: Briefcase,
      label: dashboardT('activeBrands'),
      value: formatNumber(stats?.totalBrands),
    },
    {
      icon: CreditCard,
      label: dashboardT('subscriptions'),
      value: formatNumber(stats?.totalSubscriptions),
    },
    {
      icon: Newspaper,
      label: dashboardT('totalPosts'),
      value: formatNumber(stats?.totalPosts),
    },
    {
      icon: Clock,
      label: dashboardT('pendingPosts'),
      value: formatNumber(stats?.pendingPosts),
    },
    {
      icon: Workflow,
      label: dashboardT('activeWorkflows'),
      value: formatNumber(stats?.activeWorkflows),
    },
    {
      icon: Cpu,
      label: dashboardT('aiModels'),
      value: formatNumber(stats?.totalModels),
    },
  ];

  // Breadcrumb owns identity (Admin / Dashboard). No second page title,
  // no hr dividers, no page-only dots — stack surfaces like workspace home.
  return (
    <AdminPageShell
      title={dashboardT('title')}
      dateRange={
        <DateRangePicker onChange={setDateRange} defaultPreset={Timeframe.D7} />
      }
      onRefresh={() => refresh()}
      isRefreshing={isRefreshing}
    >
      <div className={cn(BLOCK_STACK_CLASS, 'w-full')}>
        {hasFailedStats ? (
          <Alert variant="destructive">
            <span className="flex flex-wrap items-center gap-3">
              {translate('adminDashboard.loadFailed')}
              <Button
                variant={ButtonVariant.SECONDARY}
                onClick={() => refresh()}
              >
                {translate('actions.retry')}
              </Button>
            </span>
          </Alert>
        ) : (
          <KPISection
            items={kpiItems}
            gridCols={{ desktop: 4, mobile: 1 }}
            size="md"
            className="mb-0"
            isLoading={isLoading}
          />
        )}

        <div className={cn('grid grid-cols-1 lg:grid-cols-2', BLOCK_GAP_CLASS)}>
          <ActivityChart data={timeseries} isLoading={isLoading} />
          <OrganizationsLeaderboard data={leaderboard} isLoading={isLoading} />
        </div>
      </div>
    </AdminPageShell>
  );
}
