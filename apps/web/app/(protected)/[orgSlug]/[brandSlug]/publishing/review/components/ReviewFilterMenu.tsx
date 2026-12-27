import type { FilterMenuFacet } from '@genfeedai/props/ui/forms/filter-menu.props';
import FilterMenu from '@ui/navigation/filter-menu/FilterMenu';
import { useTranslations } from 'next-intl';
import type { ReviewFilterMenuProps } from '@/features/posts/props/review-filter-menu.props';
import { isAgentSourceVisible } from '../useReviewInboxApprovals';
import type { ReviewStatusFilter } from './review-filters.helpers';
import { REVIEW_STATUS_FILTER_VALUES } from './review-filters.helpers';
import {
  REVIEW_INBOX_SOURCE_MESSAGE_KEYS,
  REVIEW_INBOX_SOURCES,
} from './review-inbox.helpers';

const ALL_BATCHES = 'all';

/**
 * Source (who is asking), status and batch behind the one Filters menu in the
 * publishing subbar. An empty source or status selection means "all".
 */
export default function ReviewFilterMenu({
  activeFilters,
  activeSources,
  activeTurboRunId,
  isAttached,
  filterCounts,
  turboRunOptions,
  onFilterChange,
  onSourceChange,
  onTurboRunChange,
}: ReviewFilterMenuProps) {
  const translate = useTranslations('pages.publishing.review');
  const translateInbox = useTranslations('pages.publishing.review.inbox');

  const facets: FilterMenuFacet[] = [
    {
      key: 'source',
      label: translateInbox('sourceLabel'),
      onChange: (values) =>
        onSourceChange(
          REVIEW_INBOX_SOURCES.filter((source) => values.includes(source)),
        ),
      options: REVIEW_INBOX_SOURCES.map((source) => ({
        label: translateInbox(REVIEW_INBOX_SOURCE_MESSAGE_KEYS[source]),
        value: source,
      })),
      selection: 'multiple',
      values: activeSources,
    },
  ];

  // Status and batch describe drafts, which are agent work.
  if (isAgentSourceVisible(activeSources)) {
    facets.push({
      key: 'status',
      label: translate('filters.label'),
      onChange: (values) => onFilterChange(values as ReviewStatusFilter[]),
      options: REVIEW_STATUS_FILTER_VALUES.map((filter) => ({
        count: filterCounts?.[filter],
        label: translate(`filters.status.${filter}`),
        value: filter,
      })),
      selection: 'multiple',
      values: activeFilters,
    });
    if (turboRunOptions.length > 0) {
      facets.push({
        isCounted: activeTurboRunId !== null,
        key: 'batch',
        label: translate('queue.batchLabel'),
        onChange: (value) =>
          onTurboRunChange(value === ALL_BATCHES ? null : value),
        options: [
          { label: translate('queue.allBatches'), value: ALL_BATCHES },
          ...turboRunOptions.map((option) => ({ ...option, isLiteral: true })),
        ],
        selection: 'single',
        value: activeTurboRunId ?? ALL_BATCHES,
      });
    }
  }

  return (
    <FilterMenu
      facets={facets}
      isAttached={isAttached}
      onClear={() => {
        onSourceChange([]);
        onFilterChange([]);
        onTurboRunChange(null);
      }}
    />
  );
}
