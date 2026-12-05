'use client';

import ButtonRefresh from '@ui/buttons/refresh/button-refresh/ButtonRefresh';
import SearchField from '@ui/content/search-field/SearchField';
import SectionTopbar from '@ui/layout/section-topbar/SectionTopbar';
import FilterMenu from '@ui/navigation/filter-menu/FilterMenu';
import { useTranslations } from 'next-intl';
import type { ReactElement } from 'react';
import type { UseStudioResultsFiltersReturn } from '@/features/studio/playground/hooks/useStudioResultsFilters';
import {
  isStudioPlaygroundType,
  listStudioPlaygroundTypeConfigs,
} from '@/features/studio/playground/utils/studio-playground-types';

export interface StudioPlaygroundTopbarProps
  extends Pick<
    UseStudioResultsFiltersReturn,
    | 'clearFilters'
    | 'resultSort'
    | 'resultType'
    | 'search'
    | 'setResultSort'
    | 'setResultType'
    | 'setSearch'
  > {
  isLoadingGallery: boolean;
  refresh: () => Promise<void>;
}

/** Refresh, search and filters of the playground. */
export default function StudioPlaygroundTopbar({
  clearFilters,
  isLoadingGallery,
  refresh,
  resultSort,
  resultType,
  search,
  setResultSort,
  setResultType,
  setSearch,
}: StudioPlaygroundTopbarProps): ReactElement {
  const translate = useTranslations('pages.studioPlayground');

  return (
    <SectionTopbar
      refresh={
        <ButtonRefresh isRefreshing={isLoadingGallery} onClick={refresh} />
      }
      leading={
        <SearchField
          ariaLabel={translate('searchPlaceholder')}
          onChange={(event) => setSearch(event.target.value)}
          placeholder={translate('searchPlaceholder')}
          value={search}
        >
          <FilterMenu
            facets={[
              {
                defaultValue: 'all',
                key: 'type',
                label: translate('filters.type'),
                onChange: (value) => {
                  if (value === 'all' || isStudioPlaygroundType(value)) {
                    setResultType(value);
                  }
                },
                options: [
                  { label: translate('filters.allTypes'), value: 'all' },
                  ...listStudioPlaygroundTypeConfigs().map((config) => ({
                    label: config.label,
                    value: config.type,
                  })),
                ],
                selection: 'single',
                value: resultType,
              },
              {
                defaultValue: 'newest',
                isCounted: false,
                key: 'sort',
                label: translate('filters.sort'),
                onChange: (value) => {
                  if (value === 'newest' || value === 'oldest') {
                    setResultSort(value);
                  }
                },
                options: [
                  { label: translate('filters.newest'), value: 'newest' },
                  { label: translate('filters.oldest'), value: 'oldest' },
                ],
                selection: 'single',
                value: resultSort,
              },
            ]}
            isAttached
            onClear={clearFilters}
          />
        </SearchField>
      }
      title={translate('title')}
    />
  );
}
