'use client';

import ButtonRefresh from '@ui/buttons/refresh/button-refresh/ButtonRefresh';
import SectionTopbar from '@ui/layout/section-topbar/SectionTopbar';
import SubbarControls from '@ui/layout/subbar-controls/SubbarControls';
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
    | 'setResultSort'
    | 'setResultType'
  > {
  isLoadingGallery: boolean;
  refresh: () => Promise<void>;
}

/** Visible result filters, independent of the prompt composer. */
export default function StudioPlaygroundTopbar({
  clearFilters,
  isLoadingGallery,
  refresh,
  resultSort,
  resultType,
  setResultSort,
  setResultType,
}: StudioPlaygroundTopbarProps): ReactElement {
  const translate = useTranslations('pages.studioPlayground');

  return (
    <SectionTopbar
      refresh={
        <ButtonRefresh isRefreshing={isLoadingGallery} onClick={refresh} />
      }
      actions={
        <SubbarControls
          filters={
            <FilterMenu
              clearLabel={translate('filters.clear')}
              facets={[
                {
                  defaultValue: 'all',
                  key: 'type',
                  label: translate('filters.type'),
                  onChange: (value) => {
                    if (value === 'all' || isStudioPlaygroundType(value))
                      setResultType(value);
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
                  key: 'sort',
                  label: translate('filters.sort'),
                  onChange: (value) => {
                    if (value === 'newest' || value === 'oldest')
                      setResultSort(value);
                  },
                  options: [
                    { label: translate('filters.newest'), value: 'newest' },
                    { label: translate('filters.oldest'), value: 'oldest' },
                  ],
                  selection: 'single',
                  value: resultSort,
                },
              ]}
              onClear={clearFilters}
            />
          }
        />
      }
      title={translate('title')}
    />
  );
}
