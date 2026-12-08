'use client';

import { ComponentSize } from '@genfeedai/contracts';
import type { FilterMenuFacet } from '@genfeedai/props/ui/forms/filter-menu.props';
import { getPlatformIcon } from '@helpers/ui/platform-icon/platform-icon.helper';
import SearchField from '@ui/content/search-field/SearchField';
import { accountFilterOption } from '@ui/display/connected-account/account-filter-option';
import FilterMenu from '@ui/navigation/filter-menu/FilterMenu';
import { Globe, Mail, Share2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import type { ReactNode } from 'react';
import type {
  PublishingContentLibraryItem,
  PublishingContentSort,
  PublishingContentTypeFilter,
} from '@/features/posts/library/publishing-content-library.helpers';
import {
  DEFAULT_PUBLISHING_CONTENT_SORT,
  formatPublishingContentStatus,
  PUBLISHING_CONTENT_SORTS,
  PUBLISHING_CONTENT_TYPES,
} from '@/features/posts/library/publishing-content-library.helpers';
import {
  POSTS_SOURCE_EXTENSION,
  type PostsSourceFilter,
  parsePostsSource,
} from '@/features/posts/list/posts-list-query';
import type { PublishingContentAccount } from '@/features/posts/props/publishing-content-entry.props';

interface FilterOption {
  label: string;
  value: string;
}

const CHANNEL_ACCOUNT_PREFIX = 'account:';
const FACET_ALL = 'all';

export interface PublishingContentLibraryToolbarProps {
  accountOptions: PublishingContentAccount[];
  channelOptions: FilterOption[];
  channelValue: string;
  /** Sits inside a `SearchField`'s trailing edge: a compact trigger. */
  isAttached?: boolean;
  /** Unfiltered rows; the facets show how many results sit behind each option. */
  items: readonly PublishingContentLibraryItem[];
  sortValue: PublishingContentSort;
  sourceValue?: PostsSourceFilter;
  statusOptions: FilterOption[];
  statusValue: string[];
  typeValue: PublishingContentTypeFilter;
  onChannelChange: (value: string) => void;
  onClear: () => void;
  onSortChange: (value: PublishingContentSort) => void;
  onSourceChange: (value: PostsSourceFilter | undefined) => void;
  onStatusChange: (value: string[]) => void;
  onTypeChange: (value: PublishingContentTypeFilter) => void;
}

export interface PublishingContentLibrarySearchProps {
  /** The Filters menu, attached inside the field. */
  children?: ReactNode;
  searchValue: string;
  onSearchChange: (value: string) => void;
}

/** The content search, with the Filters menu attached inside it. */
export function PublishingContentLibrarySearch({
  children,
  searchValue,
  onSearchChange,
}: PublishingContentLibrarySearchProps) {
  const translate = useTranslations('pages.posts.list');

  return (
    <SearchField
      onSearch={onSearchChange}
      placeholder={translate('toolbar.searchPlaceholder')}
      value={searchValue}
    >
      {children}
    </SearchField>
  );
}

function renderChannelIcon(channel: string): ReactNode {
  return (
    getPlatformIcon(channel, 'size-4') ??
    (channel === 'email' ? (
      <Mail aria-hidden="true" className="size-4" />
    ) : channel === 'web' ? (
      <Globe aria-hidden="true" className="size-4" />
    ) : (
      <Share2 aria-hidden="true" className="size-4" />
    ))
  );
}

/**
 * Type, channel, source and status behind the shared Filters menu, the same
 * control the Library uses, so the subbar is one line at any width.
 */
export default function PublishingContentLibraryToolbar({
  accountOptions,
  channelOptions,
  channelValue,
  isAttached,
  items,
  sortValue,
  sourceValue,
  statusOptions,
  statusValue,
  typeValue,
  onChannelChange,
  onClear,
  onSortChange,
  onSourceChange,
  onStatusChange,
  onTypeChange,
}: PublishingContentLibraryToolbarProps) {
  const translate = useTranslations('pages.posts.list.toolbar');
  const translateMenu = useTranslations('ui.filtersButton');
  const allLabel = translateMenu('all');

  const typeLabels: Record<(typeof PUBLISHING_CONTENT_TYPES)[number], string> =
    {
      article: translate('typeArticle'),
      newsletter: translate('typeNewsletter'),
      post: translate('typePost'),
    };

  const sortLabels: Record<PublishingContentSort, string> = {
    newest: translate('sortNewest'),
    oldest: translate('sortOldest'),
    'scheduled-earliest': translate('sortScheduledEarliest'),
    'scheduled-latest': translate('sortScheduledLatest'),
  };

  const facets: FilterMenuFacet[] = [
    {
      defaultValue: FACET_ALL,
      key: 'type',
      label: translate('typeAria'),
      onChange: (value) => onTypeChange(value as PublishingContentTypeFilter),
      options: [
        { count: items.length, label: allLabel, value: FACET_ALL },
        ...PUBLISHING_CONTENT_TYPES.map((type) => ({
          count: items.filter((item) => item.type === type).length,
          label: typeLabels[type],
          value: type,
        })),
      ],
      selection: 'single',
      value: typeValue,
    },
    {
      defaultValue: FACET_ALL,
      key: 'channel',
      label: translate('channelAria'),
      onChange: onChannelChange,
      options: [
        { count: items.length, label: allLabel, value: FACET_ALL },
        ...accountOptions.map((account) =>
          accountFilterOption(
            account,
            `${CHANNEL_ACCOUNT_PREFIX}${account.id}`,
            {
              count: items.filter((item) =>
                item.accounts?.some((candidate) => candidate.id === account.id),
              ).length,
            },
          ),
        ),
        ...channelOptions.map((channel) => ({
          count: items.filter((item) =>
            (item.channels ?? [item.channel]).includes(channel.value),
          ).length,
          icon: renderChannelIcon(channel.value),
          label: channel.label,
          value: channel.value,
        })),
      ],
      searchPlaceholder: translate('searchChannels'),
      selection: 'single',
      value: channelValue,
    },
    {
      defaultValue: FACET_ALL,
      key: 'source',
      label: translate('sourceAria'),
      onChange: (value) => onSourceChange(parsePostsSource(value)),
      options: [
        { label: translate('sourceExtension'), value: POSTS_SOURCE_EXTENSION },
      ],
      selection: 'single',
      value: sourceValue ?? FACET_ALL,
    },
    {
      key: 'status',
      label: translate('statusAria'),
      onChange: onStatusChange,
      options: statusOptions.map((option) => ({
        count: items.filter((item) => item.status === option.value).length,
        label: option.label || formatPublishingContentStatus(option.value),
        value: option.value,
      })),
      selection: 'multiple',
      values: statusValue,
    },
    {
      // The list has no column header to sort by, so order lives here. It
      // picks a view rather than narrowing: it never lights the filter badge.
      defaultValue: DEFAULT_PUBLISHING_CONTENT_SORT,
      isCounted: false,
      key: 'sort',
      label: translate('sortAria'),
      onChange: (value) => onSortChange(value as PublishingContentSort),
      options: PUBLISHING_CONTENT_SORTS.map((sort) => ({
        label: sortLabels[sort],
        value: sort,
      })),
      selection: 'single',
      value: sortValue,
    },
  ];

  return (
    <FilterMenu facets={facets} isAttached={isAttached} onClear={onClear} />
  );
}
