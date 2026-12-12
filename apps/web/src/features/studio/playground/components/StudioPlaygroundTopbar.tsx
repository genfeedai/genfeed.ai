'use client';

import { ButtonVariant } from '@genfeedai/contracts';
import ButtonRefresh from '@ui/buttons/refresh/button-refresh/ButtonRefresh';
import SectionTopbar from '@ui/layout/section-topbar/SectionTopbar';
import { Button } from '@ui/primitives/button';
import { Label } from '@ui/primitives/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@ui/primitives/select';
import { useTranslations } from 'next-intl';
import { type ReactElement, useRef } from 'react';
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
  const typeTriggerRef = useRef<HTMLButtonElement>(null);
  const translate = useTranslations('pages.studioPlayground');

  return (
    <SectionTopbar
      refresh={
        <ButtonRefresh isRefreshing={isLoadingGallery} onClick={refresh} />
      }
      leading={
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-2">
            <Label htmlFor="playground-result-type">
              {translate('filters.type')}
            </Label>
            <Select
              value={resultType}
              onValueChange={(value) => {
                if (value === 'all' || isStudioPlaygroundType(value))
                  setResultType(value);
              }}
            >
              <SelectTrigger
                ref={typeTriggerRef}
                id="playground-result-type"
                aria-label={translate('filters.type')}
                className="w-36"
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">
                  {translate('filters.allTypes')}
                </SelectItem>
                {listStudioPlaygroundTypeConfigs().map((config) => (
                  <SelectItem key={config.type} value={config.type}>
                    {config.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="flex items-center gap-2">
            <Label htmlFor="playground-result-sort">
              {translate('filters.sort')}
            </Label>
            <Select
              value={resultSort}
              onValueChange={(value) => {
                if (value === 'newest' || value === 'oldest')
                  setResultSort(value);
              }}
            >
              <SelectTrigger
                id="playground-result-sort"
                aria-label={translate('filters.sort')}
                className="w-36"
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="newest">
                  {translate('filters.newest')}
                </SelectItem>
                <SelectItem value="oldest">
                  {translate('filters.oldest')}
                </SelectItem>
              </SelectContent>
            </Select>
          </div>
          <Button
            variant={ButtonVariant.GHOST}
            onClick={() => {
              clearFilters();
              typeTriggerRef.current?.focus();
            }}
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
