'use client';

import { ButtonVariant } from '@genfeedai/contracts';
import ButtonRefresh from '@ui/buttons/refresh/button-refresh/ButtonRefresh';
import SectionTopbar from '@ui/layout/section-topbar/SectionTopbar';
import { Button } from '@ui/primitives/button';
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
      leading={
        <div className="flex flex-wrap items-center gap-3">
          <label className="flex items-center gap-2 text-sm">
            {translate('filters.type')}
            <select
              className="rounded-md border bg-background px-3 py-2"
              value={resultType}
              onChange={(event) => {
                const value = event.target.value;
                if (value === 'all' || isStudioPlaygroundType(value))
                  setResultType(value);
              }}
            >
              <option value="all">{translate('filters.allTypes')}</option>
              {listStudioPlaygroundTypeConfigs().map((config) => (
                <option key={config.type} value={config.type}>
                  {config.label}
                </option>
              ))}
            </select>
          </label>
          <label className="flex items-center gap-2 text-sm">
            {translate('filters.sort')}
            <select
              className="rounded-md border bg-background px-3 py-2"
              value={resultSort}
              onChange={(event) => {
                const value = event.target.value;
                if (value === 'newest' || value === 'oldest')
                  setResultSort(value);
              }}
            >
              <option value="newest">{translate('filters.newest')}</option>
              <option value="oldest">{translate('filters.oldest')}</option>
            </select>
          </label>
          <Button
            variant={ButtonVariant.GHOST}
            onClick={clearFilters}
            disabled={resultType === 'all' && resultSort === 'newest'}
          >
            {translate('filters.clear')}
          </Button>
        </div>
      }
      title={translate('title')}
    />
  );
}
