import { ComponentSize } from '@genfeedai/contracts';
import { areDerivedMetricsPermitted } from '@genfeedai/contracts/analytics';
import { getSafeExternalUrl } from '@genfeedai/helpers/media/social-media-source.helper';
import { formatCompactNumber } from '@helpers/formatting/format/format.helper';
import type { TrendItem } from '@props/trends/trends-page.props';
import Card from '@ui/card/Card';
import CollectionGrid from '@ui/collection/CollectionGrid';
import PlatformBadge from '@ui/display/platform-badge/PlatformBadge';
import Table from '@ui/display/table/Table';
import { Badge } from '@ui/primitives/badge';
import type { BadgeVariant } from '@ui/primitives/badge.variants';
import { EmptyState } from '@ui/primitives/empty-state';
import { Skeleton } from '@ui/primitives/skeleton';
import { Flame } from 'lucide-react';
import { useTranslations } from 'next-intl';
import SocialMediaPlayer from '@/components/analytics/trends/social-media-player';
import { getGrowthRateClass } from '@/features/trends/detail/growth-rate-class';
import TrendRowSummary from '@/features/trends/detail/trend-row-summary';
import type { Props } from '@/features/trends/props/trending-topics-section.props';

function getViralityBadgeProps(score: number): {
  isSolid: boolean;
  variant: BadgeVariant;
} {
  if (score >= 70) {
    return { isSolid: true, variant: 'default' };
  }
  return { isSolid: false, variant: 'secondary' };
}

export default function TrendingTopicsSection({
  hasRowSidebar = true,
  isLoadingTrends,
  relevance,
  trendingTopics,
  platformConfigLookup,
  getRowLink,
}: Props) {
  const translate = useTranslations('pages.analytics.trends');
  const discovery = useTranslations('ui.discovery');

  const seen = new Set<string>();
  const examples = trendingTopics
    .flatMap((trend) =>
      (trend.sourcePreview ?? []).flatMap((source) => {
        const key = `${source.platform}:${source.sourceUrl}`;
        // A post with no picture is a stranger's text, and a video without one
        // renders as a black tile: only posts with a thumbnail are listed.
        if (
          seen.has(key) ||
          !getSafeExternalUrl(source.thumbnailUrl) ||
          !getSafeExternalUrl(source.sourceUrl)
        ) {
          return [];
        }
        seen.add(key);
        return [{ source, topic: trend.topic }];
      }),
    )
    .slice(0, 12);
  return (
    <>
      <p className="text-sm text-foreground/60">
        {translate('topics.description')}
      </p>
      {isLoadingTrends ? (
        <div className="space-y-3">
          {[
            'trend-skeleton-1',
            'trend-skeleton-2',
            'trend-skeleton-3',
            'trend-skeleton-4',
            'trend-skeleton-5',
          ].map((skeletonId) => (
            <Skeleton key={skeletonId} className="h-12" />
          ))}
        </div>
      ) : trendingTopics.length === 0 ? (
        <EmptyState
          description={translate(
            relevance === 'brand'
              ? 'topics.emptyBrandDescription'
              : 'topics.emptyDescription',
          )}
          icon={Flame}
          title={translate(
            relevance === 'brand' ? 'topics.emptyBrand' : 'topics.empty',
          )}
        />
      ) : (
        <Table<TrendItem>
          items={trendingTopics.slice(0, 20)}
          // The topics table sits mid-page under summary text; an auto-pinned
          // header floated over its rows while the page scrolled.
          isHeaderPinned={false}
          getRowKey={(item) => item.id}
          getRowLink={getRowLink}
          rowSidebar={
            hasRowSidebar
              ? {
                  getId: (item) => item.id,
                  getSubtitle: (item) =>
                    platformConfigLookup[item.platform]?.label || item.platform,
                  getTitle: (item) => item.topic,
                  kind: 'trend',
                  render: (item) => {
                    const rowLink = getRowLink(item);
                    return (
                      <TrendRowSummary
                        openHref={rowLink.href}
                        openLabel={rowLink.label}
                        trend={item}
                      />
                    );
                  },
                }
              : undefined
          }
          columns={[
            {
              className: 'min-w-48',
              header: translate('columns.topic'),
              key: 'topic',
              render: (item) => (
                <span className="font-semibold text-foreground">
                  {item.topic}
                </span>
              ),
            },
            {
              className: 'min-w-32',
              header: translate('columns.platform'),
              key: 'platform',
              render: (item) => <PlatformBadge platform={item.platform} />,
            },
            {
              className: 'min-w-24',
              header: translate('columns.mentions'),
              key: 'mentions',
              render: (item) => (
                <span className="font-medium">
                  {formatCompactNumber(item.mentions)}
                </span>
              ),
            },
            {
              className: 'min-w-20',
              header: translate('columns.growth'),
              key: 'growthRate',
              render: (item) => (
                <span
                  className={`font-medium ${getGrowthRateClass(item.growthRate)}`}
                >
                  {item.metadata?.growthMeasured === true &&
                  areDerivedMetricsPermitted(item.platform)
                    ? `${item.growthRate > 0 ? '+' : ''}${item.growthRate}%`
                    : discovery('notMeasured')}
                </span>
              ),
            },
            {
              className: 'min-w-20',
              header: translate('columns.virality'),
              key: 'viralityScore',
              render: (item) =>
                areDerivedMetricsPermitted(item.platform) ? (
                  <Badge
                    value={item.viralityScore}
                    {...getViralityBadgeProps(item.viralityScore)}
                  />
                ) : (
                  '—'
                ),
            },
          ]}
        />
      )}
      {examples.length ? (
        <CollectionGrid maxColumns={3}>
          {examples.map(({ source, topic }) => (
            <Card key={`${source.platform}:${source.sourceUrl}`}>
              <p className="flex items-center gap-2 text-xs text-muted-foreground">
                <PlatformBadge
                  platform={source.platform}
                  size={ComponentSize.SM}
                />
                {topic}
              </p>
              <SocialMediaPlayer
                contentType={source.contentType}
                sourceUrl={source.sourceUrl}
                mediaUrl={source.mediaUrl}
                thumbnailUrl={source.thumbnailUrl}
                title={source.title || topic}
              />
              <p className="line-clamp-6 whitespace-pre-wrap text-sm">
                {source.text || source.title}
              </p>
              {source.authorHandle ? (
                <p className="text-xs text-muted-foreground">
                  @{source.authorHandle}
                </p>
              ) : null}
            </Card>
          ))}
        </CollectionGrid>
      ) : null}
    </>
  );
}
