'use client';

import {
  PROVEN_AD_MIN_DAYS_RUNNING,
  PROVEN_AD_MIN_VERSIONS,
} from '@genfeedai/contracts/interfaces';
import type { FilterMenuFacet } from '@genfeedai/props/ui/forms/filter-menu.props';
import { getPlatformIcon } from '@helpers/ui/platform-icon/platform-icon.helper';
import type { TrendsSummary } from '@props/trends/trends-page.props';
import FilterMenu from '@ui/navigation/filter-menu/FilterMenu';
import { useTranslations } from 'next-intl';
import type { DiscoveryDeskContentTypeFilter } from '@/features/trends/desk/desk-state';
import type {
  DiscoveryDeskItem,
  DiscoveryDeskOriginFilter,
  DiscoveryDeskSort,
} from '@/features/trends/props/discovery-desk.props';

const CONTENT_TYPE_OPTIONS: DiscoveryDeskContentTypeFilter[] = [
  'all',
  'video',
  'image',
  'post',
];

const ORIGIN_OPTIONS: DiscoveryDeskOriginFilter[] = ['all', 'organic', 'paid'];

/** Where a signal comes from. `following` opens the Following deck. */
const SOURCE_OPTIONS = [
  'trends',
  'imported',
  'following',
  'ads',
  'outliers',
] as const;

const SORT_OPTIONS: DiscoveryDeskSort[] = [
  'velocity',
  'virality',
  'recency',
  'engagement',
  'days_running',
];

export default function DeskFilterRail({
  contentType,
  activePlatforms,
  onTogglePlatform,
  onClearPlatforms,
  isAttached,
  items,
  summary,
  onContentTypeChange,
  onOriginChange,
  onProvenOnlyChange,
  onSort,
  onSourceChange,
  origin = 'all',
  provenOnly = false,
  sort,
  source,
}: {
  activePlatforms: Set<string>;
  onTogglePlatform: (platform: string) => void;
  onClearPlatforms: () => void;
  /** Sits inside a `SearchField`'s trailing edge: a compact trigger. */
  isAttached?: boolean;
  items: DiscoveryDeskItem[];
  summary: TrendsSummary;
  contentType: DiscoveryDeskContentTypeFilter;
  onContentTypeChange: (value: DiscoveryDeskContentTypeFilter) => void;
  onOriginChange?: (value: DiscoveryDeskOriginFilter) => void;
  onProvenOnlyChange?: (value: boolean) => void;
  onSort: (value: DiscoveryDeskSort) => void;
  onSourceChange: (value: string) => void;
  origin?: DiscoveryDeskOriginFilter;
  provenOnly?: boolean;
  sort: DiscoveryDeskSort;
  source: string;
}) {
  const translate = useTranslations('pages.discoveryTrends.desk');
  const platforms = Array.from(
    new Set([
      ...summary.connectedPlatforms,
      ...summary.lockedPlatforms,
      ...items.map((item) => item.platform),
    ]),
  ).sort();
  const organicCount = items.filter((item) => item.kind !== 'ad').length;
  const paidCount = items.length - organicCount;
  const provenCount = items.filter(
    (item) => item.kind === 'ad' && item.isProven,
  ).length;
  const facets: FilterMenuFacet[] = [
    ...(onOriginChange
      ? [
          {
            defaultValue: 'all',
            key: 'origin',
            label: translate('filters.origin'),
            onChange: (value: string) =>
              onOriginChange(value as DiscoveryDeskOriginFilter),
            options: ORIGIN_OPTIONS.map((option) => ({
              count:
                option === 'all'
                  ? items.length
                  : option === 'organic'
                    ? organicCount
                    : paidCount,
              label: translate(`filters.origins.${option}`),
              value: option,
            })),
            selection: 'single' as const,
            value: origin,
          },
        ]
      : []),
    ...(onProvenOnlyChange
      ? [
          {
            defaultValue: 'all',
            key: 'proven',
            label: translate('filters.proven'),
            onChange: (value: string) => onProvenOnlyChange(value === 'proven'),
            options: [
              {
                count: items.length,
                label: translate('filters.provenOptions.all'),
                value: 'all',
              },
              {
                count: provenCount,
                label: translate('filters.provenOptions.proven', {
                  days: PROVEN_AD_MIN_DAYS_RUNNING,
                  versions: PROVEN_AD_MIN_VERSIONS,
                }),
                value: 'proven',
              },
            ],
            selection: 'single' as const,
            value: provenOnly ? 'proven' : 'all',
          },
        ]
      : []),
    {
      defaultValue: 'all',
      key: 'source',
      label: translate('filters.source'),
      onChange: onSourceChange,
      options: [
        {
          count: items.length,
          label: translate('sourceTabs.all'),
          value: 'all',
        },
        ...SOURCE_OPTIONS.map((option) => ({
          // The outlier library is not part of the desk's items: no count.
          ...(option === 'outliers'
            ? {}
            : { count: items.filter((item) => item.source === option).length }),
          label: translate(
            option === 'following' ? 'following.title' : `sourceTabs.${option}`,
          ),
          value: option,
        })),
      ],
      selection: 'single',
      value: source,
    },
    {
      key: 'platforms',
      label: translate('filters.platforms'),
      // The menu reports the new set; the owner toggles one platform per click.
      onChange: (values) => {
        const changed = platforms.find(
          (platform) =>
            values.includes(platform) !== activePlatforms.has(platform),
        );
        if (changed) {
          onTogglePlatform(changed);
        }
      },
      options: platforms.map((platform) => ({
        icon: getPlatformIcon(platform, 'size-4'),
        label: `${platform} (${items.filter((item) => item.platform === platform).length})`,
        value: platform,
      })),
      selection: 'multiple',
      values: Array.from(activePlatforms),
    },
    {
      defaultValue: 'all',
      key: 'content-type',
      label: translate('filters.contentType'),
      onChange: (value) =>
        onContentTypeChange(value as DiscoveryDeskContentTypeFilter),
      options: CONTENT_TYPE_OPTIONS.map((option) => ({
        label: translate(`filters.types.${option}`),
        value: option,
      })),
      selection: 'single',
      value: contentType,
    },
    {
      isCounted: false,
      key: 'sort',
      label: translate('filters.sort'),
      onChange: (value) => onSort(value as DiscoveryDeskSort),
      options: SORT_OPTIONS.map((option) => ({
        label: translate(`filters.sortOptions.${option}`),
        value: option,
      })),
      selection: 'single',
      value: sort,
    },
  ];

  return (
    <FilterMenu
      align="start"
      allLabel={translate('filters.all')}
      clearLabel={translate('filters.clear')}
      facets={facets}
      getActiveCountLabel={(count) =>
        translate('filters.activeCount', { count })
      }
      isAttached={isAttached}
      label={translate('filters.menu')}
      onClear={() => {
        onClearPlatforms();
        onContentTypeChange('all');
        onOriginChange?.('all');
        onProvenOnlyChange?.(false);
        onSourceChange('all');
      }}
    />
  );
}
