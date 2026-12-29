'use client';

import { APP_ROUTES } from '@genfeedai/contracts/constants';
import type { IAnalyticsPeriodOverview } from '@genfeedai/contracts/interfaces';
import { getDateRangeWithDefaults } from '@helpers/utils/date-range.util';
import { useAuthedQuery } from '@hooks/auth/use-authed-query/use-authed-query';
import { useCollectionScope } from '@hooks/navigation/use-collection-scope/use-collection-scope';
import { useOrgUrl } from '@hooks/navigation/use-org-url';
import { AnalyticsService } from '@services/analytics/analytics.service';
import { Button } from '@ui/primitives/button';
import { InlineMessage } from '@ui/primitives/inline-message';
import { Skeleton } from '@ui/primitives/skeleton';
import { MetaLine } from '@ui/typography/meta-line';
import { Eye, Heart } from 'lucide-react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useLocale, useTranslations } from 'next-intl';
import {
  analyticsDestinationKey,
  buildAnalyticsPerformanceQuery,
  isAnalyticsReportingSelectionValid,
} from '@/features/analytics/reporting-selection';
import type { TopPostData } from '@/hooks/data/analytics/use-top-posts/use-top-posts';
import PostDetailAnalytics from './PostDetailAnalytics';

interface PublishedPostMeasurements {
  overview: IAnalyticsPeriodOverview;
  destinations: TopPostData[];
}

/** Read-only reporting, shared with Analytics. Opening a post never collects data. */
export default function PublishedPostPerformance({
  postId,
}: {
  postId: string;
}) {
  const locale = useLocale();
  const translate = useTranslations('pages.posts.detail.reporting');
  const { organizationId, brandId } = useCollectionScope();
  const { href } = useOrgUrl();
  const params = useSearchParams();
  const { startDate, endDate } = getDateRangeWithDefaults(
    params.get('startDate') ?? undefined,
    params.get('endDate') ?? undefined,
  );
  const selection = {
    startDate,
    endDate,
    platform: params.get('platform') || undefined,
    credentialId: params.get('credentialId') || undefined,
  };
  const validSelection = isAnalyticsReportingSelectionValid(selection);
  const query = useAuthedQuery({
    enabled: validSelection,
    isReady: Boolean(organizationId && brandId && postId),
    queryKey: [
      'analytics',
      'published-performance',
      organizationId,
      brandId,
      postId,
      startDate,
      endDate,
      selection.platform,
      selection.credentialId,
    ],
    service: (token: string) => AnalyticsService.getInstance(token),
    queryFn: async (service): Promise<PublishedPostMeasurements> => {
      const querySelection = { organizationId, brandId, postId, ...selection };
      const [overview, destinations] = await Promise.all([
        service.getOverview(querySelection),
        service.getTopContent({ ...querySelection, limit: 100 }),
      ]);
      return { overview, destinations: destinations as TopPostData[] };
    },
  });
  const overview = query.data?.overview;
  const analyticsHref = href(
    `${APP_ROUTES.ANALYTICS.POSTS}?postId=${encodeURIComponent(postId)}&${buildAnalyticsPerformanceQuery(selection)}`,
  );
  return (
    <section aria-label={translate('title')} className="space-y-3">
      <h2 className="text-sm font-medium text-muted-foreground">
        {translate('title')}
      </h2>
      <MetaLine
        as="p"
        items={[
          translate('period', { startDate, endDate }),
          translate('selection', {
            network: selection.platform ?? translate('allNetworks'),
            account: selection.credentialId ?? translate('allAccounts'),
          }),
        ]}
      />
      {validSelection && query.isPending ? (
        <Skeleton height={80} width="100%" />
      ) : null}
      {!validSelection ? (
        <InlineMessage tone="error">
          {translate('invalidSelection')}
        </InlineMessage>
      ) : null}
      {query.isError ? (
        <div role="status">
          {translate('loadError')}{' '}
          <Button onClick={() => void query.refetch()}>
            {translate('retry')}
          </Button>
        </div>
      ) : null}
      {overview ? (
        <>
          <PostDetailAnalytics
            stats={[
              {
                label: translate('views'),
                value: overview.totalViews.toLocaleString(locale),
                unavailableLabel:
                  overview.viewDestinations > 0
                    ? undefined
                    : translate('unavailable'),
                icon: Eye,
                accent: 'text-primary',
              },
              {
                label: translate('engagement'),
                value: overview.totalEngagement.toLocaleString(locale),
                unavailableLabel:
                  overview.coveredDestinations > 0
                    ? undefined
                    : translate('unavailable'),
                icon: Heart,
                accent: 'text-primary',
              },
            ]}
          />
          <p className="text-xs text-muted-foreground" aria-live="polite">
            {translate('coverage', {
              reporting: overview.viewDestinations,
              eligible: overview.eligibleDestinations,
              impressions:
                overview.totalImpressions == null
                  ? translate('unavailable')
                  : overview.totalImpressions.toLocaleString(locale),
            })}
          </p>
          <ul className="space-y-1 text-sm">
            {query.data?.destinations.map((destination) => (
              <li key={analyticsDestinationKey(destination)}>
                <MetaLine
                  isInline
                  items={[
                    destination.platform,
                    destination.totalViews == null
                      ? translate('viewsUnavailable')
                      : translate('viewCount', {
                          count: destination.totalViews,
                        }),
                    destination.measuredAt
                      ? translate('observed', {
                          date: destination.measuredAt.slice(0, 10),
                        })
                      : null,
                  ]}
                />
              </li>
            ))}
          </ul>
        </>
      ) : null}
      <Link className="text-sm underline" href={analyticsHref}>
        {translate('returnToPosts')}
      </Link>
    </section>
  );
}
