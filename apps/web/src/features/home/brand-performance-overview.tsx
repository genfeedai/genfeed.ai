'use client';

import {
  AnalyticsMetric,
  ButtonSize,
  ButtonVariant,
  PageScope,
  parsePlatform,
} from '@genfeedai/contracts';
import {
  APP_ROUTES,
  createBrandAppRoute,
  createPublishingPostsFilterRoute,
} from '@genfeedai/contracts/constants';
import type {
  IAccountAnalytics,
  IAccountAnalyticsList,
} from '@genfeedai/contracts/interfaces';
import { useSettingsModalHref } from '@genfeedai/hooks/navigation/use-settings-href';
import { getPublishingPostHref } from '@helpers/content/posts.helper';
import {
  formatCompactNumberIntl,
  formatPercentageSimple,
} from '@helpers/formatting/format/format.helper';
import { stripHtmlToPlainText } from '@helpers/security/strip-html.helper';
import {
  getDateRangeKeys,
  getTrailingUtcDays,
} from '@helpers/utils/date-range.util';
import { useAuthedQuery } from '@hooks/auth/use-authed-query/use-authed-query';
import type { TableColumn } from '@props/ui/display/table.props';
import { AnalyticsService } from '@services/analytics/analytics.service';
import { logger } from '@services/core/logger.service';
import { AnalyticsMetricLabel } from '@ui/analytics/metric-definition/AnalyticsMetricInfo';
import MetricCard from '@ui/card/metric-card/MetricCard';
import { DashboardGrid } from '@ui/dashboard/DashboardGrid';
import PlatformBadge from '@ui/display/platform-badge/PlatformBadge';
import Table from '@ui/display/table/Table';
import SubbarControls from '@ui/layout/subbar-controls/SubbarControls';
import ViewMenu from '@ui/navigation/view-menu/ViewMenu';
import { Button } from '@ui/primitives/button';
import { EmptyState } from '@ui/primitives/empty-state';
import { Skeleton } from '@ui/primitives/skeleton';
import { Link2 } from 'lucide-react';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { useMemo, useState } from 'react';
import { WorkspaceSurface } from '@/components/overview/WorkspaceSurface';
import { toAccountConnection } from '@/features/analytics/accounts/account-analytics-connection';
import { useTimeseries } from '@/features/analytics/hooks/use-timeseries/use-timeseries';
import AccountCell from '@/features/brands/components/integrations/AccountCell';
import type { BrandPerformanceOverviewProps } from '@/features/home/props/operational-home-sections.props';
import { useAnalytics } from '@/hooks/data/analytics/use-analytics/use-analytics';
import type { TopPostData } from '@/hooks/data/analytics/use-top-posts/use-top-posts';

const RANGE_DAYS = [7, 30, 90] as const;
const DEFAULT_RANGE_DAYS = 30;
/** The most accounts one page of the analytics API returns. */
const ACCOUNT_LIMIT = 100;
const POST_LIMIT = 10;
const CHART_HEIGHT = 280;
const NO_ACCOUNTS: IAccountAnalytics[] = [];
const NO_POSTS: TopPostData[] = [];

const PlatformTimeSeriesChart = dynamic(
  () =>
    import(
      '@/features/analytics/components/analytics/charts/platform-time-series/platform-time-series-chart'
    ).then((mod) => mod.PlatformTimeSeriesChart),
  {
    loading: () => <Skeleton height={CHART_HEIGHT} width="100%" />,
    ssr: false,
  },
);

function createAnalyticsService(token: string): AnalyticsService {
  return AnalyticsService.getInstance(token);
}

/** What the account gained in the range, or null when it was not measured. */
function viewsGained(account: IAccountAnalytics): number | null {
  const views = account.metrics.find(
    ({ metric }) => metric === AnalyticsMetric.VIEWS,
  );
  return views?.availability === 'observed' ? views.change : null;
}

/** The audience today. YouTube calls it subscribers, every other app followers. */
function audienceSize(account: IAccountAnalytics): number | null {
  for (const metric of [
    AnalyticsMetric.FOLLOWERS,
    AnalyticsMetric.SUBSCRIBERS,
  ]) {
    const audience = account.metrics.find((item) => item.metric === metric);
    if (audience?.lifetime != null) {
      return audience.lifetime;
    }
  }
  return null;
}

function measured(value: number | null | undefined): string {
  return value == null ? '-' : formatCompactNumberIntl(value);
}

function postTitle(post: TopPostData): string {
  return post.label || stripHtmlToPlainText(post.description);
}

/**
 * One brand's results across every connected account: totals, views per day,
 * each account, and the published posts that earned the views.
 */
export default function BrandPerformanceOverview({
  brandId,
  brandLabel,
  brandSlug,
  credentials,
  isCredentialsReady,
  organizationId,
  orgSlug,
}: BrandPerformanceOverviewProps) {
  const translate = useTranslations('pages.workspaceOverview.performance');
  const connectHref = useSettingsModalHref()('brand/accounts');
  const [days, setDays] = useState<number>(DEFAULT_RANGE_DAYS);

  const dateRange = getTrailingUtcDays(days);
  const { endDateKey, startDateKey } = getDateRangeKeys(dateRange);
  const period = {
    endDate: endDateKey ?? undefined,
    startDate: startDateKey ?? undefined,
  };
  const hasNoAccounts = isCredentialsReady && credentials.length === 0;

  const totals = useAnalytics({
    ...period,
    autoLoad: !hasNoAccounts,
    scope: PageScope.BRAND,
    scopeId: brandId,
  });
  const { isTimeseriesLoading, timeseriesData } = useTimeseries({
    dateRange,
    scope: PageScope.BRAND,
  });

  const accountsQuery = useAuthedQuery<AnalyticsService, IAccountAnalyticsList>(
    {
      enabled: !hasNoAccounts,
      queryFn: async (service) => {
        try {
          return await service.getAccountAnalytics({
            ...period,
            brandId,
            limit: ACCOUNT_LIMIT,
            metric: AnalyticsMetric.VIEWS,
            organizationId,
            page: 1,
          });
        } catch (error) {
          logger.error('Failed to load the brand accounts analytics', error);
          throw error;
        }
      },
      queryKey: [
        'home-brand-accounts',
        organizationId,
        brandId,
        startDateKey,
        endDateKey,
      ],
      service: createAnalyticsService,
    },
  );

  const postsQuery = useAuthedQuery<AnalyticsService, TopPostData[]>({
    enabled: !hasNoAccounts,
    queryFn: async (service) => {
      try {
        return (await service.getTopContent({
          ...period,
          brandId,
          limit: POST_LIMIT,
          metric: AnalyticsMetric.VIEWS,
        })) as TopPostData[];
      } catch (error) {
        logger.error('Failed to load the brand published posts', error);
        throw error;
      }
    },
    queryKey: [
      'home-brand-posts',
      organizationId,
      brandId,
      startDateKey,
      endDateKey,
    ],
    service: createAnalyticsService,
  });

  const accounts = accountsQuery.data?.accounts ?? NO_ACCOUNTS;
  const audience = accountsQuery.data?.audienceTotal;
  const platforms = useMemo(
    () => [
      ...new Set(
        credentials.flatMap(
          (credential) => parsePlatform(credential.platform) ?? [],
        ),
      ),
    ],
    [credentials],
  );
  const brandHref = (route: string) =>
    createBrandAppRoute(orgSlug, brandSlug, route);

  if (hasNoAccounts) {
    return (
      <EmptyState
        actions={
          <Button
            asChild
            size={ButtonSize.SM}
            variant={ButtonVariant.DEFAULT}
            withWrapper={false}
          >
            <Link href={connectHref}>{translate('connectAccount')}</Link>
          </Button>
        }
        description={translate('noAccountsDescription')}
        icon={Link2}
        surface="card"
        title={translate('noAccounts')}
      />
    );
  }

  const { analytics } = totals;
  const unavailable = translate('unavailable');
  const totalsUnavailable = totals.error ? unavailable : undefined;
  const hasUnmeasuredViews =
    analytics?.viewDestinations === 0 &&
    (analytics?.eligibleDestinations ?? 0) > 0;

  const accountColumns: TableColumn<IAccountAnalytics>[] = [
    {
      header: translate('account'),
      key: 'account',
      render: (account) => (
        <AccountCell connection={toAccountConnection(account.identity)} />
      ),
    },
    {
      className: 'text-right tabular-nums',
      header: (
        <AnalyticsMetricLabel metric="views">
          {translate('views')}
        </AnalyticsMetricLabel>
      ),
      key: 'views',
      render: (account) => measured(viewsGained(account)),
    },
    {
      className: 'text-right tabular-nums',
      header: translate('followers'),
      key: 'followers',
      render: (account) => measured(audienceSize(account)),
    },
    {
      className: 'text-right tabular-nums',
      header: translate('posts'),
      key: 'posts',
      render: (account) => measured(account.publishedPosts),
    },
  ];

  // A post waiting for its first reading has no numbers yet: not zero.
  const collected = (post: TopPostData, value: number | null) =>
    measured(post.metricsStatus === 'pending' ? null : value);
  const postColumns: TableColumn<TopPostData>[] = [
    {
      header: translate('post'),
      key: 'post',
      render: (post) => (
        <span className="flex min-w-0 items-center gap-3">
          <PlatformBadge platform={post.platform} showLabel={false} />
          <span className="line-clamp-1 font-medium">
            {postTitle(post) || translate('untitled')}
          </span>
        </span>
      ),
    },
    {
      className: 'text-right tabular-nums',
      header: (
        <AnalyticsMetricLabel metric="views">
          {translate('views')}
        </AnalyticsMetricLabel>
      ),
      key: 'views',
      render: (post) => collected(post, post.totalViews),
    },
    {
      className: 'text-right tabular-nums',
      header: translate('likes'),
      key: 'likes',
      render: (post) => collected(post, post.totalLikes),
    },
    {
      className: 'text-right tabular-nums',
      header: translate('comments'),
      key: 'comments',
      render: (post) => collected(post, post.totalComments),
    },
  ];

  return (
    <div
      className="flex flex-col gap-6"
      data-testid="operational-home-performance"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <h2 className="truncate text-lg font-semibold">{brandLabel}</h2>
          <p className="text-sm text-muted-foreground">
            {translate('coverage')}
          </p>
        </div>
        <SubbarControls
          secondaryActions={
            <ViewMenu
              activeView={String(days)}
              onChange={(value) => setDays(Number(value))}
              options={RANGE_DAYS.map((count) => ({
                icon: null,
                label: translate('days', { count }),
                type: String(count),
              }))}
              trigger="label"
            />
          }
        />
      </div>

      <section aria-label={translate('totals')}>
        <DashboardGrid>
          <MetricCard
            analyticsMetric="views"
            isLoading={totals.isLoading}
            label={translate('views')}
            trend={analytics?.viewsGrowth || undefined}
            unavailableLabel={
              totalsUnavailable ??
              (hasUnmeasuredViews ? unavailable : undefined)
            }
            value={formatCompactNumberIntl(analytics?.totalViews)}
          />
          <MetricCard
            analyticsMetric="engagementRate"
            isLoading={totals.isLoading}
            label={translate('engagementRate')}
            unavailableLabel={totalsUnavailable}
            value={formatPercentageSimple(analytics?.avgEngagementRate)}
          />
          <MetricCard
            isLoading={accountsQuery.isLoading}
            label={translate('followers')}
            unavailableLabel={audience == null ? unavailable : undefined}
            value={formatCompactNumberIntl(audience ?? 0)}
          />
          <MetricCard
            analyticsMetric="posts"
            isLoading={totals.isLoading}
            label={translate('published')}
            unavailableLabel={totalsUnavailable}
            value={formatCompactNumberIntl(analytics?.totalPosts)}
          />
        </DashboardGrid>
      </section>

      <WorkspaceSurface density="compact" title={translate('viewsPerDay')}>
        <PlatformTimeSeriesChart
          data={timeseriesData}
          height={CHART_HEIGHT}
          isLoading={isTimeseriesLoading || !isCredentialsReady}
          platforms={platforms}
        />
      </WorkspaceSurface>

      <WorkspaceSurface
        actions={
          <Button
            asChild
            size={ButtonSize.SM}
            variant={ButtonVariant.GHOST}
            withWrapper={false}
          >
            <Link href={brandHref(APP_ROUTES.ANALYTICS.ACCOUNTS)}>
              {translate('seeAll')}
            </Link>
          </Button>
        }
        data-testid="operational-home-accounts"
        density="compact"
        flush
        title={
          accountsQuery.data && accountsQuery.data.total > accounts.length
            ? translate('accountPreview', {
                count: accounts.length,
                total: accountsQuery.data.total,
              })
            : translate('accounts')
        }
      >
        <Table
          ariaLabel={translate('accounts')}
          columns={accountColumns}
          emptyLabel={translate('noAccountData')}
          error={
            accountsQuery.isError
              ? {
                  onRetry: accountsQuery.refetch,
                  title: translate('accountsError'),
                }
              : undefined
          }
          framed={false}
          getRowKey={(account) => account.identity.credentialId}
          getRowLink={({ identity }) => ({
            href: brandHref(
              `${APP_ROUTES.ANALYTICS.ACCOUNTS}/${identity.credentialId}`,
            ),
            label:
              identity.label || identity.externalHandle || translate('account'),
          })}
          isLoading={accountsQuery.isLoading}
          items={accounts}
        />
      </WorkspaceSurface>

      <WorkspaceSurface
        actions={
          <Button
            asChild
            size={ButtonSize.SM}
            variant={ButtonVariant.GHOST}
            withWrapper={false}
          >
            <Link
              href={brandHref(
                createPublishingPostsFilterRoute({
                  publicationState: 'posted',
                }),
              )}
            >
              {translate('seeAll')}
            </Link>
          </Button>
        }
        data-testid="operational-home-published"
        density="compact"
        flush
        title={translate('publishedContent')}
      >
        <Table
          ariaLabel={translate('publishedContent')}
          columns={postColumns}
          emptyLabel={translate('noPosts')}
          error={
            postsQuery.isError
              ? { onRetry: postsQuery.refetch, title: translate('postsError') }
              : undefined
          }
          framed={false}
          getRowKey={(post) => `${post.postId}-${post.platform}`}
          getRowLink={(post) => ({
            href: brandHref(getPublishingPostHref(post.postId)),
            label: postTitle(post) || translate('untitled'),
          })}
          isLoading={postsQuery.isLoading}
          items={postsQuery.data ?? NO_POSTS}
        />
      </WorkspaceSurface>
    </div>
  );
}
