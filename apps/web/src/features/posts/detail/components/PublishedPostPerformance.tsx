'use client';

import type { IAnalyticsPeriodOverview } from '@genfeedai/contracts/interfaces';
import { getDateRangeWithDefaults } from '@helpers/utils/date-range.util';
import { useAuthedQuery } from '@hooks/auth/use-authed-query/use-authed-query';
import { useCollectionScope } from '@hooks/navigation/use-collection-scope/use-collection-scope';
import { useOrgUrl } from '@hooks/navigation/use-org-url';
import { AnalyticsService } from '@services/analytics/analytics.service';
import { Button } from '@ui/primitives/button';
import { Skeleton } from '@ui/primitives/skeleton';
import { Eye, Heart } from 'lucide-react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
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
  const { organizationId, brandId } = useCollectionScope();
  const { href } = useOrgUrl();
  const params = useSearchParams();
  const { startDate, endDate } = getDateRangeWithDefaults(
    params.get('startDate') ?? undefined,
    params.get('endDate') ?? undefined,
  );
  const query = useAuthedQuery({
    isReady: Boolean(organizationId && brandId && postId),
    queryKey: [
      'analytics',
      'published-performance',
      organizationId,
      brandId,
      postId,
      startDate,
      endDate,
    ],
    service: (token: string) => AnalyticsService.getInstance(token),
    queryFn: async (service): Promise<PublishedPostMeasurements> => {
      const selection = { organizationId, brandId, postId, startDate, endDate };
      const [overview, destinations] = await Promise.all([
        service.getOverview(selection),
        service.getTopContent({ ...selection, limit: 100 }),
      ]);
      return { overview, destinations: destinations as TopPostData[] };
    },
  });
  const overview = query.data?.overview;
  const analyticsHref = href(
    `/analytics/posts?postId=${encodeURIComponent(postId)}&startDate=${startDate}&endDate=${endDate}`,
  );
  return (
    <section aria-label="Performance" className="space-y-3">
      <h2 className="text-sm font-medium text-muted-foreground">Performance</h2>
      <p className="text-xs text-muted-foreground">
        Measured gains · {startDate} – {endDate} · UTC
      </p>
      {query.isPending ? <Skeleton height={80} width="100%" /> : null}
      {query.isError ? (
        <div role="status">
          Couldn’t load performance.{' '}
          <Button onClick={() => void query.refetch()}>Retry</Button>
        </div>
      ) : null}
      {overview ? (
        <>
          <PostDetailAnalytics
            stats={[
              {
                label: 'Views',
                value:
                  overview.viewDestinations > 0
                    ? overview.totalViews.toLocaleString()
                    : 'Unavailable',
                icon: Eye,
                accent: 'text-primary',
              },
              {
                label: 'Engagement',
                value:
                  overview.coveredDestinations > 0
                    ? overview.totalEngagement.toLocaleString()
                    : 'Unavailable',
                icon: Heart,
                accent: 'text-primary',
              },
            ]}
          />
          <p className="text-xs text-muted-foreground" aria-live="polite">
            {overview.viewDestinations} of {overview.eligibleDestinations}{' '}
            destinations report view gains. Impressions:{' '}
            {overview.totalImpressions == null
              ? 'unavailable'
              : overview.totalImpressions.toLocaleString()}
            .
          </p>
          <ul className="space-y-1 text-sm">
            {query.data?.destinations.map((destination) => (
              <li key={`${destination.postId}:${destination.platform}`}>
                {destination.platform} ·{' '}
                {destination.totalViews == null
                  ? 'Views unavailable'
                  : `${destination.totalViews.toLocaleString()} views`}
                {destination.measuredAt
                  ? ` · Observed ${destination.measuredAt.slice(0, 10)}`
                  : ''}
              </li>
            ))}
          </ul>
        </>
      ) : null}
      <Link className="text-sm underline" href={analyticsHref}>
        View in Analytics
      </Link>
    </section>
  );
}
