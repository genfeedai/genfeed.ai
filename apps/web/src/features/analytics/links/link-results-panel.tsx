'use client';

import type {
  LinkClickBucket,
  LinkPostClicks,
} from '@genfeedai/contracts/interfaces';
import { getPublishingPostHref } from '@helpers/content/posts.helper';
import { formatCompactNumber } from '@helpers/formatting/format/format.helper';
import { useOrgUrl } from '@hooks/navigation/use-org-url';
import KPISection from '@ui/kpi/kpi-section/KPISection';
import { useTranslations } from 'next-intl';
import type { LinkResultsPanelProps } from '@/features/analytics/props/analytics-links.props';
import { getPlatformLabel } from '@/features/posts/components/posts/post-detail-sidebar/PostSidebarDestination';
import LinkClicksChart from './link-clicks-chart';
import LinkRankingTable from './link-ranking-table';

const getBucketKey = (bucket: LinkClickBucket): string => bucket.key;

/** Clicks on every short link of the scope over the period in the toolbar. */
export default function LinkResultsPanel({
  endDate,
  isLoading,
  linkCount,
  results,
  startDate,
}: LinkResultsPanelProps) {
  const translate = useTranslations('pages.analytics.links');
  const { href } = useOrgUrl();

  return (
    <div className="space-y-6">
      <KPISection
        gridCols={{ desktop: 3, mobile: 1 }}
        isLoading={isLoading}
        items={[
          {
            label: translate('clicks'),
            value: formatCompactNumber(results?.totals.clicks ?? 0),
          },
          {
            label: translate('uniqueClicks'),
            value: formatCompactNumber(results?.totals.uniqueClicks ?? 0),
          },
          {
            label: translate('linkCount'),
            value: formatCompactNumber(linkCount),
          },
        ]}
      />
      {results ? (
        <section aria-label={translate('timeline')}>
          <h2 className="mb-3 text-sm font-medium">{translate('timeline')}</h2>
          <LinkClicksChart
            days={results.clicksByDate}
            endDate={endDate}
            startDate={startDate}
          />
        </section>
      ) : null}
      <div className="grid gap-6 lg:grid-cols-2">
        <LinkRankingTable<LinkPostClicks>
          getHref={(post) => href(getPublishingPostHref(post.postId))}
          getKey={(post) => post.postId}
          getLabel={(post) => post.label || translate('untitledPost')}
          isLoading={isLoading}
          label={translate('topPosts')}
          nameHeader={translate('post')}
          rows={results?.posts ?? []}
        />
        <LinkRankingTable
          getKey={getBucketKey}
          getLabel={getBucketKey}
          isLoading={isLoading}
          label={translate('topCampaigns')}
          nameHeader={translate('campaign')}
          rows={results?.campaigns ?? []}
        />
        <LinkRankingTable
          getKey={getBucketKey}
          getLabel={({ key }) => (key === 'direct' ? translate('direct') : key)}
          isLoading={isLoading}
          label={translate('topReferrers')}
          nameHeader={translate('name')}
          rows={results?.referrers ?? []}
        />
        <LinkRankingTable
          getKey={getBucketKey}
          getLabel={({ key }) => getPlatformLabel(key, key)}
          isLoading={isLoading}
          label={translate('topPlatforms')}
          nameHeader={translate('platform')}
          rows={results?.platforms ?? []}
        />
      </div>
    </div>
  );
}
