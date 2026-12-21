'use client';
import { useAnalyticsToolbar } from '@contexts/analytics/analytics-context';
import {
  ButtonSize,
  ButtonVariant,
  CardVariant,
  PageScope,
  Platform,
} from '@genfeedai/contracts';
import { APP_ROUTES } from '@genfeedai/contracts/constants';
import { cn } from '@helpers/formatting/cn/cn.util';
import { useOrgUrl } from '@hooks/navigation/use-org-url';
import Card from '@ui/card/Card';
import KPISection from '@ui/kpi/kpi-section/KPISection';
import { Button } from '@ui/primitives/button';
import { ChartEmptyState } from '@ui/primitives/chart-empty-state';
import { EmptyState } from '@ui/primitives/empty-state';
import { Skeleton } from '@ui/primitives/skeleton';
import { BLOCK_STACK_CLASS } from '@ui/styles/block-spacing';
import { ChartColumn } from 'lucide-react';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useLocale, useTranslations } from 'next-intl';
import { useMemo } from 'react';
import AnalyticsReportingFilters from '@/features/analytics/components/AnalyticsReportingFilters';
import OrganicSearchPanel from '@/features/analytics/organic-search/OrganicSearchPanel';
import AnalyticsOverviewAlerts from './analytics-overview-alerts';
import AnalyticsOverviewHero from './analytics-overview-hero';
import AnalyticsOverviewLeaderboards from './analytics-overview-leaderboards';
import AnalyticsOverviewPerformanceDataset from './analytics-overview-performance-dataset';
import { useAnalyticsOverview } from './use-analytics-overview';

export interface AnalyticsOverviewProps {
  scope?: PageScope;
  basePath?: string;
}

const TIMESERIES_CHART_HEIGHT = 400;

const PlatformTimeSeriesChart = dynamic(
  () =>
    import(
      '@/features/analytics/components/analytics/charts/platform-time-series/platform-time-series-chart'
    ).then((mod) => mod.PlatformTimeSeriesChart),
  {
    loading: () => <Skeleton height={TIMESERIES_CHART_HEIGHT} width="100%" />,
    ssr: false,
  },
);

const AnalyticsAgentDashboard = dynamic(
  () => import('./analytics-agent-dashboard'),
  {
    loading: () => null,
    ssr: false,
  },
);

export default function AnalyticsOverview({
  scope = PageScope.ORGANIZATION,
  basePath = APP_ROUTES.ANALYTICS.ROOT,
}: AnalyticsOverviewProps) {
  const locale = useLocale();
  const translate = useTranslations('pages.analytics.overview');
  const reporting = useTranslations('pages.analytics.reporting');
  const router = useRouter();
  const { href } = useOrgUrl();
  const {
    analytics,
    hasReportingSelection,
    agentBlocks,
    brandsLeaderboard,
    cachedLabel,
    connectAccountsHref,
    currentUser,
    dashboardState,
    hasAnalyticsError,
    hasBrandLeaderboard,
    hasOrgLeaderboard,
    hasTimeseriesData,
    hasTopPosts,
    healthAlertMessage,
    healthCheckedAt,
    heroContent,
    hydrateState,
    isAgentModified,
    isLeaderboardLoading,
    isLoading,
    isTimeseriesLoading,
    isTopPostsLoading,
    isUsingAnyCache,
    orgsLeaderboard,
    persistAgentDashboardState,
    performanceQuery,
    primaryKpiItems,
    resetToDefaults,
    retryAllData,
    runHealthChecks,
    secondaryKpiItems,
    showAgentDashboard,
    timeseriesData,
    topPosts,
    updateLocalUser,
    getLocalSnapshot,
  } = useAnalyticsOverview({ scope });

  // The reporting filters live in the analytics page header, not in the content.
  const reportingFilters = useMemo(
    () =>
      scope !== PageScope.SUPERADMIN ? <AnalyticsReportingFilters /> : null,
    [scope],
  );
  useAnalyticsToolbar(reportingFilters);

  const isEmptyOverview =
    scope !== PageScope.SUPERADMIN && dashboardState === 'empty';

  const search =
    scope === PageScope.BRAND && !hasReportingSelection ? (
      <OrganicSearchPanel />
    ) : null;
  if (isEmptyOverview && !isLoading) {
    return (
      <>
        <EmptyState
          surface="card"
          icon={ChartColumn}
          title={translate('emptyTitle')}
          action={{
            label: translate('connectAccounts'),
            onClick: () => router.push(connectAccountsHref),
          }}
        />
        {search}
      </>
    );
  }

  return (
    <>
      <AnalyticsAgentDashboard
        agentBlocks={agentBlocks}
        currentUser={currentUser}
        disabled={scope === PageScope.SUPERADMIN}
        getLocalSnapshot={getLocalSnapshot}
        hydrateState={hydrateState}
        isAgentModified={isAgentModified}
        onResetToDefaults={resetToDefaults}
        persistState={persistAgentDashboardState}
        scope="organization"
        updateLocalUser={updateLocalUser}
      />

      <div className={cn(BLOCK_STACK_CLASS, showAgentDashboard && 'hidden')}>
        {scope !== PageScope.SUPERADMIN && !isLoading ? (
          <p className="text-sm text-muted-foreground" aria-live="polite">
            {reporting('coverage', {
              reporting: analytics.viewDestinations ?? 0,
              eligible: analytics.eligibleDestinations ?? 0,
              deliveries: analytics.publishedDestinations ?? 0,
              impressions:
                analytics.totalImpressions == null
                  ? reporting('unavailable')
                  : analytics.totalImpressions.toLocaleString(locale),
            })}{' '}
            {reporting('context')}
          </p>
        ) : null}
        {heroContent && !isLoading ? (
          <AnalyticsOverviewHero heroContent={heroContent} />
        ) : null}

        <AnalyticsOverviewAlerts
          cachedLabel={cachedLabel}
          hasAnalyticsError={hasAnalyticsError}
          healthAlertMessage={healthAlertMessage}
          healthCheckedAt={healthCheckedAt}
          isUsingAnyCache={isUsingAnyCache}
          retryAllData={retryAllData}
          runHealthChecks={runHealthChecks}
        />

        {primaryKpiItems.length > 0 && (
          <KPISection
            gridCols={{
              desktop: scope === PageScope.SUPERADMIN ? 3 : 4,
              mobile: 1,
            }}
            className="mb-0 bg-background"
            isLoading={isLoading}
            items={primaryKpiItems}
          />
        )}

        {secondaryKpiItems.length > 0 && (
          <KPISection
            gridCols={{ desktop: 2, mobile: 1 }}
            className="mb-0 bg-background"
            isLoading={isLoading}
            items={secondaryKpiItems}
          />
        )}

        {scope !== PageScope.SUPERADMIN && !hasReportingSelection ? (
          <AnalyticsOverviewPerformanceDataset />
        ) : null}

        {hasTimeseriesData || isTimeseriesLoading ? (
          <Card
            data-testid="analytics-overview-timeseries"
            variant={CardVariant.DEFAULT}
            aria-busy={(!hasTimeseriesData && isTimeseriesLoading) || undefined}
            label={translate('timeseriesTitle')}
          >
            {!hasTimeseriesData && isTimeseriesLoading ? (
              <Skeleton
                aria-busy={false}
                aria-hidden="true"
                height={TIMESERIES_CHART_HEIGHT}
                width="100%"
              />
            ) : (
              <PlatformTimeSeriesChart
                data={timeseriesData}
                platforms={Object.values(Platform).filter((platform) =>
                  timeseriesData.some(
                    (point) => typeof point[platform] === 'number',
                  ),
                )}
                isLoading={false}
                height={TIMESERIES_CHART_HEIGHT}
              />
            )}
          </Card>
        ) : (
          <Card
            variant={CardVariant.DEFAULT}
            label={translate('timeseriesTitle')}
          >
            <div className="relative h-chart">
              <ChartEmptyState
                shape="area"
                title={translate('placeholderTitle')}
                description={translate('placeholderDescription')}
                actions={
                  <div className="mt-2 flex flex-wrap items-center justify-center gap-2">
                    <Button
                      asChild
                      size={ButtonSize.SM}
                      variant={ButtonVariant.DEFAULT}
                    >
                      <Link
                        href={
                          scope === PageScope.SUPERADMIN
                            ? APP_ROUTES.PUBLISHING.OVERVIEW
                            : href(APP_ROUTES.PUBLISHING.OVERVIEW)
                        }
                      >
                        {translate('createPost')}
                      </Link>
                    </Button>
                    <Button
                      asChild
                      size={ButtonSize.SM}
                      variant={ButtonVariant.SECONDARY}
                    >
                      <Link href={connectAccountsHref}>
                        {translate('checkConnections')}
                      </Link>
                    </Button>
                  </div>
                }
              />
            </div>
          </Card>
        )}

        <AnalyticsOverviewLeaderboards
          performanceQuery={performanceQuery}
          basePath={basePath}
          brandsLeaderboard={brandsLeaderboard}
          hasBrandLeaderboard={hasBrandLeaderboard && !hasReportingSelection}
          hasOrgLeaderboard={hasOrgLeaderboard && !hasReportingSelection}
          hasTopPosts={hasTopPosts}
          isLeaderboardLoading={isLeaderboardLoading}
          isTopPostsLoading={isTopPostsLoading}
          orgsLeaderboard={orgsLeaderboard}
          scope={scope}
          topPosts={topPosts}
        />
        {search}
      </div>
    </>
  );
}
