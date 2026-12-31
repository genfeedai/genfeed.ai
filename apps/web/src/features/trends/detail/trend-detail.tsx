'use client';

import { useRegisterBreadcrumbLeaf } from '@genfeedai/contexts/ui/breadcrumb-leaf-context';
import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import { areDerivedMetricsPermitted } from '@genfeedai/contracts/analytics';
import { APP_ROUTES } from '@genfeedai/contracts/constants';
import { formatCompactNumber } from '@helpers/formatting/format/format.helper';
import { useAuthedQuery } from '@hooks/auth/use-authed-query/use-authed-query';
import { useOrgUrl } from '@hooks/navigation/use-org-url';
import type { TrendDetailProps } from '@props/trends/trends-page.props';
import { logger } from '@services/core/logger.service';
import { NotificationsService } from '@services/core/notifications.service';
import { TrendsService } from '@services/social/trends.service';
import Card from '@ui/card/Card';
import KPISection from '@ui/kpi/kpi-section/KPISection';
import Container from '@ui/layout/container/Container';
import SubbarControls from '@ui/layout/subbar-controls/SubbarControls';
import { Badge } from '@ui/primitives/badge';
import { Button } from '@ui/primitives/button';
import { EmptyState } from '@ui/primitives/empty-state';
import { buildTrendAgentHref } from '@utils/url/desktop-loop-url.util';
import {
  ChartColumn,
  Flame,
  Globe,
  Hash,
  Repeat2,
  TrendingUp,
} from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useNotifyOnLoadError } from '@/hooks/utils/use-notify-on-load-error/use-notify-on-load-error';

import TrendDetailAnalysisCard from './trend-detail-analysis-card';
import TrendDetailHeader from './trend-detail-header';
import TrendDetailRelatedTable from './trend-detail-related-table';

const TREND_KPI_METRICS = [
  {
    icon: Hash,
    tone: 'primary' as const,
    key: 'mentions',
  },
  {
    icon: TrendingUp,
    tone: 'success' as const,
    key: 'growthRate',
  },
  {
    icon: Repeat2,
    tone: 'muted' as const,
    key: 'viralityScore',
  },
  {
    analyticsMetric: 'engagementRate' as const,
    icon: Flame,
    tone: 'accent' as const,
    key: 'engagementRate',
  },
  {
    icon: Globe,
    tone: 'info' as const,
    key: 'reach',
  },
  {
    icon: ChartColumn,
    tone: 'warning' as const,
    key: 'impressions',
  },
] as const;

export default function TrendDetail({ trendId }: TrendDetailProps) {
  const router = useRouter();
  const { href } = useOrgUrl();
  const translate = useTranslations('pages.analytics.trends.detail');
  const metricCopy = (key: (typeof TREND_KPI_METRICS)[number]['key']) => ({
    label: translate(`metrics.${key}.label`),
  });
  const notificationsService = NotificationsService.getInstance();

  // Cached per trend: coming back to a trend paints it at once while it
  // refreshes.
  const trendQuery = useAuthedQuery({
    queryFn: async (service) => {
      try {
        return await service.getTrendById(trendId);
      } catch (err) {
        logger.error('Failed to fetch trend detail', err);
        throw err;
      }
    },
    queryKey: ['trend-detail', trendId],
    service: (token: string) => TrendsService.getInstance(token),
  });
  const { errorUpdatedAt, isError, isPending: isLoading } = trendQuery;
  const data = trendQuery.data ?? null;
  useRegisterBreadcrumbLeaf(trendId, data?.trend?.topic);

  useNotifyOnLoadError({
    errorUpdatedAt,
    hasError: isError,
    notify: () => notificationsService.error(translate('loadError')),
  });

  if (isError) {
    return (
      <Container label={translate('trendingTopic')} icon={Flame}>
        <div role="alert">
          <EmptyState
            surface="card"
            title={translate('loadError')}
            actions={
              <div className="mt-2 flex flex-wrap items-center justify-center gap-2">
                <Button
                  label={translate('retry')}
                  onClick={() => void trendQuery.refetch()}
                />
                <Button
                  label={translate('goBack')}
                  onClick={() => router.back()}
                  variant={ButtonVariant.SECONDARY}
                />
              </div>
            }
          />
        </div>
      </Container>
    );
  }

  if (!isLoading && !data) {
    return (
      <Container label={translate('trendingTopic')} icon={Flame}>
        <EmptyState
          surface="card"
          title={translate('notFound')}
          action={{ label: translate('goBack'), onClick: () => router.back() }}
        />
      </Container>
    );
  }

  const trend = data?.trend;
  const relatedTrends = data?.relatedTrends ?? [];
  const analysis = data?.analysis;

  const isScored = areDerivedMetricsPermitted(trend?.platform);

  const kpiItems = trend
    ? [
        {
          ...metricCopy('mentions'),
          icon: Hash,
          value: formatCompactNumber(trend.mentions),
          tone: 'primary' as const,
        },
        {
          ...metricCopy('growthRate'),
          icon: TrendingUp,
          value: isScored
            ? `${trend.growthRate > 0 ? '+' : ''}${trend.growthRate}%`
            : '-',
          tone: !isScored
            ? ('muted' as const)
            : trend.growthRate > 0
              ? ('success' as const)
              : ('destructive' as const),
        },
        {
          ...metricCopy('viralityScore'),
          icon: Repeat2,
          value: isScored ? `${trend.viralityScore}/100` : '-',
          tone: 'muted' as const,
        },
        {
          ...metricCopy('engagementRate'),
          icon: Flame,
          analyticsMetric: 'engagementRate' as const,
          value:
            isScored && trend.metadata?.engagementRate
              ? `${trend.metadata.engagementRate.toFixed(1)}%`
              : '-',
          tone: 'accent' as const,
        },
        {
          ...metricCopy('reach'),
          icon: Globe,
          value: trend.metadata?.reach
            ? formatCompactNumber(trend.metadata.reach)
            : '-',
          tone: 'info' as const,
        },
        {
          ...metricCopy('impressions'),
          icon: ChartColumn,
          value: trend.metadata?.impressions
            ? formatCompactNumber(trend.metadata.impressions)
            : '-',
          tone: 'warning' as const,
        },
      ]
    : TREND_KPI_METRICS.map(({ key, ...metric }) => ({
        ...metric,
        ...metricCopy(key),
        value: '-',
      }));

  return (
    <Container
      label={trend?.topic ?? translate('loadingTitle')}
      icon={Flame}
      left={trend ? <TrendDetailHeader trend={trend} /> : undefined}
      right={
        trend ? (
          <SubbarControls
            primaryAction={
              <Button
                label={translate('remixInAgent')}
                variant={ButtonVariant.DEFAULT}
                size={ButtonSize.SM}
                icon={<Repeat2 className="size-4" />}
                onClick={() => router.push(buildTrendAgentHref(trend))}
              />
            }
          />
        ) : undefined
      }
    >
      {/* KPI Section */}
      <KPISection
        title={translate('trendMetrics')}
        items={kpiItems}
        gridCols={{ desktop: 6, mobile: 2 }}
        isLoading={isLoading}
      />

      {trend ? (
        <>
          {/* Trend Analysis Card */}
          {isScored && analysis && (
            <div className="mt-6">
              <TrendDetailAnalysisCard analysis={analysis} />
            </div>
          )}

          {/* Hashtags */}
          {trend.metadata?.hashtags && trend.metadata.hashtags.length > 0 && (
            <div className="mt-6">
              <Card label={translate('relatedHashtags')} icon={Hash}>
                <div className="flex flex-wrap gap-2">
                  {trend.metadata.hashtags.map((hashtag) => (
                    <Badge
                      key={hashtag}
                      casing="normal"
                      value={hashtag.startsWith('#') ? hashtag : `#${hashtag}`}
                      variant="outline"
                    />
                  ))}
                </div>
              </Card>
            </div>
          )}

          {/* Sample Content */}
          {trend.metadata?.sampleContent && (
            <div className="mt-6">
              <Card label={translate('sampleContent')} icon={Repeat2}>
                <p className="text-foreground/80 whitespace-pre-wrap">
                  {trend.metadata.sampleContent}
                </p>
              </Card>
            </div>
          )}

          {/* Cross-Platform Trends */}
          <TrendDetailRelatedTable
            relatedTrends={relatedTrends}
            getRowLink={(item) => ({
              href: href(`${APP_ROUTES.DISCOVERY.TRENDS}/${item.id}`),
              label: `Open ${item.topic}`,
            })}
          />
        </>
      ) : null}
    </Container>
  );
}
