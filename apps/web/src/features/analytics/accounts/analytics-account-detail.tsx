'use client';

import { useAnalyticsContext } from '@contexts/analytics/analytics-context';
import { useRegisterBreadcrumbLeaf } from '@genfeedai/contexts/ui/breadcrumb-leaf-context';
import {
  AnalyticsMetric,
  ButtonVariant,
  PageScope,
  Platform,
} from '@genfeedai/contracts';
import type {
  IAccountAnalyticsDetail,
  ITopContent,
} from '@genfeedai/contracts/interfaces';
import { useRouteParams } from '@genfeedai/hooks/navigation/use-route-params';
import { useSettingsModalHref } from '@genfeedai/hooks/navigation/use-settings-href';
import { getPublishingPostHref } from '@helpers/content/posts.helper';
import { formatCompactNumberIntl } from '@helpers/formatting/format/format.helper';
import { getDateRangeWithDefaults } from '@helpers/utils/date-range.util';
import { useOrgUrl } from '@hooks/navigation/use-org-url';
import { useSelectedIdParam } from '@hooks/ui/use-selected-id-param/use-selected-id-param';
import type { TableColumn } from '@props/ui/display/table.props';
import { AnalyticsMetricLabel } from '@ui/analytics/metric-definition/AnalyticsMetricInfo';
import Card from '@ui/card/Card';
import MetricCard from '@ui/card/metric-card/MetricCard';
import ConnectedAccount from '@ui/display/connected-account/ConnectedAccount';
import Table from '@ui/display/table/Table';
import { ErrorFallback } from '@ui/error/ErrorFallback';
import Container from '@ui/layout/container/Container';
import SubbarControls from '@ui/layout/subbar-controls/SubbarControls';
import Loading from '@ui/loading/default/Loading';
import { Button } from '@ui/primitives/button';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useMemo } from 'react';
import AnalyticsAccountXGrowth from '@/features/analytics/accounts/analytics-account-x-growth';
import { useAccountAnalyticsDetail } from '@/features/analytics/accounts/use-account-analytics-detail';
import { buildAnalyticsPerformanceQuery } from '@/features/analytics/reporting-selection';
import PostDetailPanel from '@/features/posts/detail/PostDetailPanel';

export default function AnalyticsAccountDetail() {
  const translateText = useTranslations('pages.analytics.accounts');
  const reporting = useTranslations('pages.analytics.reporting');

  const translate = useTranslations('pages.analytics.accounts');
  const router = useRouter();
  const { href } = useOrgUrl();
  const settingsModalHref = useSettingsModalHref();
  const params = useRouteParams<{ id: string }>();
  const credentialId = params.id ?? '';
  const { triggerRefresh, dateRange, filters } = useAnalyticsContext();
  const { startDate, endDate } = getDateRangeWithDefaults(
    dateRange.startDate ?? undefined,
    dateRange.endDate ?? undefined,
  );
  const [selectedPostId, setSelectedPostId] = useSelectedIdParam();
  const detailQuery = useAccountAnalyticsDetail(credentialId);
  const detail: IAccountAnalyticsDetail | null = detailQuery.data ?? null;
  const performanceQuery = buildAnalyticsPerformanceQuery({
    startDate,
    endDate,
    credentialId,
    platform: detail?.identity.platform ?? filters?.platform,
  });
  const error = detailQuery.isError && !detail ? translate('loadError') : null;
  const isLoading = !detail && !error;

  const title =
    detail?.identity.label || detail?.identity.externalHandle || 'Account';
  useRegisterBreadcrumbLeaf(credentialId, title);
  const columns: TableColumn<ITopContent>[] = useMemo(
    () => [
      {
        key: 'title',
        header: translateText('post'),
        render: (row) => (
          <Link
            className="hover:underline"
            href={href(
              `${getPublishingPostHref(row.postId)}?${performanceQuery}`,
            )}
          >
            {row.title || row.postId}
          </Link>
        ),
      },
      {
        key: 'views',
        header: (
          <AnalyticsMetricLabel metric="views">
            {translateText('views')}
          </AnalyticsMetricLabel>
        ),
        render: (row) =>
          row.viewsAvailability === 'unavailable'
            ? reporting('unavailable')
            : formatCompactNumberIntl(row.views),
      },
      {
        key: 'likes',
        header: (
          <AnalyticsMetricLabel metric="likes">
            {translateText('likes')}
          </AnalyticsMetricLabel>
        ),
        render: (row) => formatCompactNumberIntl(row.likes),
      },
    ],
    [href, translateText, performanceQuery, reporting],
  );

  if (error) {
    return (
      <Container label={translate('errorTitle')}>
        <ErrorFallback
          title={translate('errorTitle')}
          description={error}
          resetErrorBoundary={triggerRefresh}
        />
      </Container>
    );
  }

  if (isLoading && !detail) {
    return (
      <Container label={title}>
        <Loading isFullSize={false} />
      </Container>
    );
  }

  return (
    <Container
      label={title}
      right={
        <SubbarControls
          secondaryActions={
            <Button
              label={translateText('manageAccount')}
              variant={ButtonVariant.SECONDARY}
              onClick={() => router.push(settingsModalHref('brand/accounts'))}
            />
          }
        />
      }
    >
      {detail ? (
        <ConnectedAccount
          account={{
            avatarUrl: detail.identity.externalAvatar,
            handle: detail.identity.externalHandle,
            name: detail.identity.label || detail.identity.externalName,
            platform: detail.identity.platform,
          }}
          className="mb-4"
          layout="stacked"
          size="lg"
        />
      ) : null}
      <p className="mb-4 text-sm text-muted-foreground">
        {reporting('context')}
      </p>
      <div className="grid gap-4 md:grid-cols-3">
        {(detail?.metrics ?? []).map((metric) => (
          <MetricCard
            key={metric.metric}
            analyticsMetric={metric.metric}
            label={metric.metric}
            size="sm"
            unavailableLabel={
              metric.availability === 'observed' && metric.change !== null
                ? undefined
                : reporting('unavailable')
            }
            value={formatCompactNumberIntl(metric.change)}
          />
        ))}
      </div>
      {detail?.evaluation ? (
        <Card className="mt-4">
          <p className="text-sm text-muted-foreground">
            {translate('evaluation')}
          </p>
          <p className="text-lg">{detail.evaluation.state}</p>
          <p className="text-sm">
            {translate('postsOverWeeks', {
              posts: detail.evaluation.evidence.publishedPosts,
              weeks: detail.evaluation.evidence.windowWeeks,
            })}
          </p>
        </Card>
      ) : null}
      <Card className="mt-4">
        <p className="mb-2 text-sm text-muted-foreground">
          {translate('trend')}
        </p>
        {detail?.series?.length ? (
          <ul className="space-y-1">
            {detail.series.map((point) => {
              const views = point.metrics.find(
                (metric) => metric.metric === AnalyticsMetric.VIEWS,
              );
              return (
                <li key={point.date} className="flex justify-between">
                  <span>{point.date}</span>
                  <span>
                    {views?.availability === 'observed' && views.change !== null
                      ? formatCompactNumberIntl(views.change)
                      : reporting('unavailable')}
                  </span>
                </li>
              );
            })}
          </ul>
        ) : (
          <p className="text-sm text-muted-foreground">
            {translate('noTrend')}
          </p>
        )}
      </Card>
      <div className="mt-4">
        <Table
          columns={columns}
          emptyLabel={translateText('noPostsForThisAccount')}
          getRowKey={(row) => row.postId}
          items={detail?.topPosts ?? []}
          label={translateText('topPosts')}
          onRowClick={(row) => setSelectedPostId(row.postId)}
        />
      </div>
      {detail?.identity.platform === Platform.TWITTER ? (
        <div className="mt-4">
          <AnalyticsAccountXGrowth
            brandId={detail.identity.brandId}
            credentialId={credentialId}
          />
        </div>
      ) : null}
      <PostDetailPanel
        postId={selectedPostId}
        scope={PageScope.ANALYTICS}
        onClose={() => setSelectedPostId(null)}
      />
    </Container>
  );
}
