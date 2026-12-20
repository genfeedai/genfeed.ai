'use client';
import { ButtonSize, ButtonVariant, ComponentSize } from '@genfeedai/contracts';
import {
  AdsChannel,
  type AdsResearchItem,
  type AdsResearchMetric,
} from '@genfeedai/contracts/interfaces';
import { cn } from '@helpers/formatting/cn/cn.util';
import type { TableAction, TableColumn } from '@props/ui/display/table.props';
import Masonry from '@ui/display/masonry/Masonry';
import PlatformBadge from '@ui/display/platform-badge/PlatformBadge';
import Table from '@ui/display/table/Table';
import { Badge } from '@ui/primitives/badge';
import { Button } from '@ui/primitives/button';
import { EmptyState } from '@ui/primitives/empty-state';
import { MetaLine } from '@ui/typography/meta-line';
import { Bookmark, BookmarkCheck, Megaphone } from 'lucide-react';
import { useTranslations } from 'next-intl';
import type { ReactNode } from 'react';
import AdsMediaTile from './AdsMediaTile';
import {
  formatLongevity,
  formatMetric,
  getMetricLabel,
  getMetricValue,
} from './ads-metric.helpers';

type AdGridCardProps = {
  isSelected: boolean;
  item: AdsResearchItem;
  metric: AdsResearchMetric;
  onSelect: (item: AdsResearchItem) => void;
  onToggleSaved: (items: AdsResearchItem[]) => void;
  savedMutating: boolean;
};

function AdGridCard({
  isSelected,
  item,
  metric,
  onSelect,
  onToggleSaved,
  savedMutating,
}: AdGridCardProps) {
  const translate = useTranslations('pages.adsResearch');
  const metricValue = getMetricValue(item, metric);
  const longevityLabel = formatLongevity(item.longevity);
  const previewUrl = item.previewUrl || item.imageUrls?.[0];
  const savedActionLabel = translate(
    item.savedAdId ? 'swipeFile.unsaveAria' : 'swipeFile.saveAria',
    { title: item.title },
  );
  // The title is often the headline itself, so the tile shows the first copy
  // that says something the title does not.
  const copy =
    [item.headline, item.body, item.explanation].find(
      (text) => text && text !== item.title,
    ) || undefined;
  const stat = (
    <MetaLine
      isInline
      items={[
        `${getMetricLabel(metric)} ${formatMetric(metricValue)}`,
        longevityLabel,
      ]}
    />
  );

  return (
    <AdsMediaTile
      body={copy}
      eyebrow={item.accountName || item.sourceLabel || item.platform}
      isSelected={isSelected}
      media={
        previewUrl
          ? {
              alt: item.title,
              isVideo: Boolean(item.videoUrls?.length),
              src: previewUrl,
            }
          : null
      }
      onOpen={() => onSelect(item)}
      openLabel={`${isSelected ? 'Selected' : 'Select'} ${item.title} for research context`}
      platform={item.platform}
      primaryAction={
        <Button
          type="button"
          variant={
            item.savedAdId ? ButtonVariant.SECONDARY : ButtonVariant.DEFAULT
          }
          size={ButtonSize.SM}
          ariaLabel={savedActionLabel}
          className="w-full"
          disabled={savedMutating || item.usagePolicy === 'disclosure_only'}
          onClick={() => onToggleSaved([item])}
          wrapperClassName="flex-1"
          icon={
            <Bookmark
              className={cn('size-3.5', item.savedAdId && 'fill-current')}
            />
          }
          label={translate(
            item.savedAdId ? 'swipeFile.unsaveAction' : 'swipeFile.saveAction',
          )}
        />
      }
      stat={stat}
      tags={[
        item.source === 'public' ? 'Public' : 'Connected',
        ...(item.channel !== AdsChannel.ALL ? [item.channel] : []),
        ...(item.industry ? [item.industry] : []),
      ]}
      testId={`ads-tile-${item.source}-${item.id}`}
      title={item.title}
      videoLabel={translate('videoBadge')}
    />
  );
}

type AdsResearchAdListProps = {
  ads: AdsResearchItem[];
  /** Saved competitor creatives found by the search, shown before the ads. */
  discoveryTiles?: ReactNode[];
  isSavedView: boolean;
  isLoading: boolean;
  metric: AdsResearchMetric;
  search: string;
  selectedKey: string;
  onSelect: (item: AdsResearchItem) => void;
  onToggleSaved: (items: AdsResearchItem[]) => void;
  savedMutating: boolean;
};

export function AdsResearchAdGrid({
  ads,
  discoveryTiles = [],
  isSavedView,
  isLoading,
  metric,
  search,
  selectedKey,
  onSelect,
  onToggleSaved,
  savedMutating,
}: AdsResearchAdListProps) {
  const translate = useTranslations('pages.adsResearch.swipeFile');

  if (ads.length === 0 && discoveryTiles.length === 0 && !isLoading) {
    return (
      <EmptyState
        icon={Megaphone}
        title={
          search.trim()
            ? translate('emptySearch')
            : translate(isSavedView ? 'emptyFilters' : 'emptyLiveFilters')
        }
      />
    );
  }

  return (
    <div data-testid="ads-wall">
      <Masonry>
        {discoveryTiles}
        {ads.map((item) => {
          const key =
            item.source === 'my_accounts'
              ? `connected-${item.sourceId}`
              : `public-${item.id}`;
          const itemKey =
            item.source === 'my_accounts'
              ? `my_accounts:${item.platform}:${item.sourceId}`
              : `public:${item.platform}:${item.id}`;

          return (
            <AdGridCard
              key={key}
              item={item}
              metric={metric}
              isSelected={selectedKey === itemKey}
              onSelect={onSelect}
              onToggleSaved={onToggleSaved}
              savedMutating={savedMutating}
            />
          );
        })}
      </Masonry>
    </div>
  );
}

type AdsResearchAdTableProps = {
  ads: AdsResearchItem[];
  isSavedView: boolean;
  metric: AdsResearchMetric;
  search: string;
  selectedKey: string;
  onSelect: (item: AdsResearchItem) => void;
  onToggleSaved: (items: AdsResearchItem[]) => void;
  savedMutating: boolean;
};

const getAdSelectionKey = (item: AdsResearchItem): string =>
  item.source === 'my_accounts'
    ? `my_accounts:${item.platform}:${item.sourceId}`
    : `public:${item.platform}:${item.id}`;

export function AdsResearchAdTable({
  ads,
  isSavedView,
  metric,
  search,
  selectedKey,
  onSelect,
  onToggleSaved,
  savedMutating,
}: AdsResearchAdTableProps) {
  const translate = useTranslations('pages.adsResearch.adList');
  const translateAds = useTranslations('pages.adsResearch');
  const translateSwipeFile = useTranslations('pages.adsResearch.swipeFile');

  const columns: TableColumn<AdsResearchItem>[] = [
    {
      header: translate('platform'),
      key: 'platform',
      render: (item) => (
        <PlatformBadge platform={item.platform} size={ComponentSize.SM} />
      ),
    },
    {
      className: 'max-w-[300px]',
      header: translate('title'),
      key: 'title',
      render: (item) => (
        <span className="line-clamp-1 text-sm font-medium text-foreground">
          {item.title}
        </span>
      ),
    },
    {
      header: translate('source'),
      key: 'source',
      render: (item) => (
        <Badge variant={item.source === 'public' ? 'info' : 'default'}>
          {item.source === 'public' ? 'Public' : 'Connected'}
        </Badge>
      ),
    },
    {
      className: 'text-sm text-foreground/60',
      header: getMetricLabel(metric),
      key: 'metric',
      render: (item) => formatMetric(getMetricValue(item, metric)),
    },
    {
      className: 'text-sm text-foreground/60',
      header: translate('ctr'),
      key: 'ctr',
      render: (item) => formatMetric(item.metrics.ctr),
    },
    {
      className: 'text-sm text-foreground/60',
      header: translate('running'),
      key: 'longevity',
      render: (item) => formatLongevity(item.longevity) || '—',
    },
    {
      className: 'text-sm text-foreground/60',
      header: translate('channel'),
      key: 'channel',
      render: (item) => (item.channel !== AdsChannel.ALL ? item.channel : '—'),
    },
    {
      className: 'text-sm text-muted-foreground',
      header: translate('account'),
      key: 'accountName',
      render: (item) => item.accountName || '—',
    },
    {
      header: translate('saved'),
      key: 'savedAdId',
      render: (item) =>
        item.savedAdId ? (
          <Badge variant="secondary">{translateAds('swipeFile.saved')}</Badge>
        ) : (
          '—'
        ),
    },
  ];

  const actions: TableAction<AdsResearchItem>[] = [
    {
      ariaLabel: (item) =>
        translateAds(
          item.savedAdId ? 'swipeFile.unsaveAria' : 'swipeFile.saveAria',
          { title: item.title },
        ),
      icon: (item) => (item.savedAdId ? <BookmarkCheck /> : <Bookmark />),
      isDisabled: (item) =>
        savedMutating || item.usagePolicy === 'disclosure_only',
      onClick: (item) => onToggleSaved([item]),
      tooltip: (item) =>
        translateAds(
          item.savedAdId ? 'swipeFile.unsaveAction' : 'swipeFile.saveAction',
        ),
    },
  ];

  return (
    <Table<AdsResearchItem>
      actions={actions}
      ariaLabel={translate('tableLabel')}
      columns={columns}
      emptyLabel={
        search.trim()
          ? translateSwipeFile('emptySearch')
          : translateSwipeFile(
              isSavedView ? 'emptyFilters' : 'emptyLiveFilters',
            )
      }
      getRowClassName={(item) =>
        getAdSelectionKey(item) === selectedKey ? 'bg-primary/5' : ''
      }
      getRowKey={(item) =>
        item.source === 'my_accounts'
          ? `connected-${item.sourceId}`
          : `public-${item.id}`
      }
      items={ads}
      onRowClick={onSelect}
    />
  );
}
