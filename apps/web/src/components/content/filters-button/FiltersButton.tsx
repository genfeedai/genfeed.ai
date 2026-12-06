'use client';

import type { IFieldOption } from '@genfeedai/contracts/interfaces';
import type { IFilters } from '@genfeedai/contracts/interfaces/utils/filters.interface';
import { cn } from '@genfeedai/helpers/formatting/cn/cn.util';
import type { FilterMenuFacet } from '@genfeedai/props/ui/forms/filter-menu.props';
import { useTranslations } from 'next-intl';
import { useCallback } from 'react';
import ScopedFilterMenu from '@/components/content/admin-filters/ScopedFilterMenu';
import type { FiltersBarProps } from '@/props/ui/forms/filters.props';

import {
  DEFAULT_ACCOUNT_OPTIONS,
  DEFAULT_FAVORITE_OPTIONS,
  DEFAULT_FILTER_OPTIONS,
  DEFAULT_FORMAT_OPTIONS,
  DEFAULT_MODEL_OPTIONS,
  DEFAULT_PROVIDER_OPTIONS,
  DEFAULT_SORT_OPTIONS,
  DEFAULT_STATUS_OPTIONS,
  DEFAULT_TYPE_OPTIONS,
  DEFAULT_VISIBLE_FILTERS,
  type DefaultFilterOption,
} from './filters-button-options.constants';

type FilterKey = Exclude<
  keyof NonNullable<FiltersBarProps['visibleFilters']>,
  'search'
>;

const EMPTY_FILTERS = {
  brand: '',
  category: '',
  favorite: '',
  format: '',
  model: '',
  provider: '',
  sort: '',
  status: [] as string[],
  type: '',
};

/** The "All …" entry is the absence of a filter, not a choice to list. */
function toChoices(options: readonly IFieldOption[]) {
  return options.filter((option) => option.value !== '');
}

export default function FiltersButton({
  filters,
  onFiltersChange,
  className = '',
  isAttached = false,
  hasAdminScope = false,
  filterOptions = DEFAULT_FILTER_OPTIONS,
  visibleFilters = DEFAULT_VISIBLE_FILTERS,
}: FiltersBarProps) {
  const translate = useTranslations('ui.filtersButton');
  const notifyFilterChange = useCallback(
    (newFilters: typeof filters) => {
      const query: IFilters = {};
      Object.entries(newFilters).forEach(([key, value]) => {
        if (value !== undefined && value !== null) {
          query[key as keyof IFilters] = value;
        }
      });
      onFiltersChange?.(newFilters, query);
    },
    [onFiltersChange],
  );

  const localizeDefaults = (
    options: readonly DefaultFilterOption[],
  ): IFieldOption[] =>
    options.map(({ labelKey, label, ...option }) => ({
      ...option,
      label: labelKey ? translate(labelKey) : (label ?? ''),
    }));

  const optionsByKey: Record<FilterKey, readonly IFieldOption[]> = {
    brand: filterOptions.brand || localizeDefaults(DEFAULT_ACCOUNT_OPTIONS),
    category: filterOptions.category || [],
    favorite:
      filterOptions.favorite || localizeDefaults(DEFAULT_FAVORITE_OPTIONS),
    format: filterOptions.format || localizeDefaults(DEFAULT_FORMAT_OPTIONS),
    model: filterOptions.model || localizeDefaults(DEFAULT_MODEL_OPTIONS),
    provider:
      filterOptions.provider || localizeDefaults(DEFAULT_PROVIDER_OPTIONS),
    sort: filterOptions.sort || localizeDefaults(DEFAULT_SORT_OPTIONS),
    status: filterOptions.status || localizeDefaults(DEFAULT_STATUS_OPTIONS),
    type: filterOptions.type || localizeDefaults(DEFAULT_TYPE_OPTIONS),
  };

  const facets: FilterMenuFacet[] = [];

  const statusValues =
    typeof filters.status === 'string'
      ? filters.status
        ? [filters.status]
        : []
      : filters.status || [];
  if (visibleFilters.status) {
    facets.push({
      key: 'status',
      label: translate('facets.status'),
      onChange: (values) => notifyFilterChange({ ...filters, status: values }),
      options: toChoices(optionsByKey.status),
      selection: 'multiple',
      values: statusValues,
    });
  }

  const singleKeys: Exclude<FilterKey, 'status'>[] = [
    'format',
    'type',
    'provider',
    'model',
    'sort',
    'favorite',
    'brand',
    'category',
  ];
  for (const key of singleKeys) {
    const options = toChoices(optionsByKey[key]);
    if (!visibleFilters[key] || options.length === 0) {
      continue;
    }
    facets.push({
      defaultValue: '',
      key,
      label: translate(`facets.${key}`),
      onChange: (value) => notifyFilterChange({ ...filters, [key]: value }),
      options,
      selection: 'single',
      value: filters[key] ?? '',
    });
  }

  if (facets.length === 0 && !hasAdminScope) {
    return null;
  }

  return (
    <div className={cn('flex items-center gap-2', className)}>
      <ScopedFilterMenu
        facets={facets}
        hasAdminScope={hasAdminScope}
        isAttached={isAttached}
        onClear={() => notifyFilterChange({ ...filters, ...EMPTY_FILTERS })}
      />
    </div>
  );
}
