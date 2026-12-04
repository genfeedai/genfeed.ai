'use client';

import {
  ModelCategory,
  ModelLifecycle,
  ModelProvider,
} from '@genfeedai/contracts';
import { APP_ROUTES } from '@genfeedai/contracts/constants';
import { getModelProviderLabel } from '@genfeedai/helpers/ui/model-badge.helper';
import type { FilterMenuFacet } from '@genfeedai/props/ui/forms/filter-menu.props';
import { useRouter, useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import ScopedFilterMenu from '@/components/content/admin-filters/ScopedFilterMenu';
import {
  ADMIN_SYSTEM_USE_FILTERS,
  type AdminModelsFiltersProps,
  resolveAdminModelFilters,
} from '@/features/models/props/models.props';

const WORD_INITIALS_PATTERN = /\b\w/g;

export default function AdminModelsFilters({
  category,
  isAttached,
}: AdminModelsFiltersProps) {
  const translate = useTranslations('pages.models');
  const params = useSearchParams();
  const { replace } = useRouter();
  const filters = resolveAdminModelFilters(
    new URLSearchParams(params.toString()),
    category,
  );
  function handleChange(name: string, values: string[]) {
    const next = new URLSearchParams(params.toString());
    // Materialize legacy type links before switching to independent filters.
    next.delete('type');
    next.delete('category');
    next.delete('provider');
    next.delete('status');
    next.delete('lifecycle');
    next.delete('system');
    for (const [key, selected] of Object.entries({
      category: filters.categories,
      lifecycle: filters.lifecycles,
      provider: filters.providers,
      status: filters.statuses,
      system: filters.systemUse,
    })) {
      const entries = name === 'clear' ? [] : key === name ? values : selected;
      if ((key === 'status' || key === 'lifecycle') && entries.length === 0)
        next.set(key, 'all');
      else for (const value of entries) next.append(key, value);
    }
    next.delete('page');
    replace(`${APP_ROUTES.ADMIN.AUTOMATION.MODELS}?${next.toString()}`, {
      scroll: false,
    });
  }
  const facets: FilterMenuFacet[] = [
    {
      key: 'category',
      label: translate('filterCategories'),
      onChange: (values) => handleChange('category', values),
      options: Object.values(ModelCategory).map((value) => ({
        label: value
          .replaceAll('-', ' ')
          .replace(WORD_INITIALS_PATTERN, (letter) => letter.toUpperCase()),
        value,
      })),
      selection: 'multiple',
      values: filters.categories,
    },
    {
      key: 'provider',
      label: translate('filterProviders'),
      onChange: (values) => handleChange('provider', values),
      options: Object.values(ModelProvider).map((value) => ({
        label: getModelProviderLabel(value),
        value,
      })),
      selection: 'multiple',
      values: filters.providers,
    },
    {
      key: 'status',
      label: translate('filterStatus'),
      onChange: (values) => handleChange('status', values),
      options: [
        { label: translate('active'), value: 'active' },
        { label: translate('inactive'), value: 'inactive' },
      ],
      selection: 'multiple',
      values: filters.statuses,
    },
    {
      key: 'lifecycle',
      label: translate('filterLifecycle'),
      onChange: (values) => handleChange('lifecycle', values),
      options: Object.values(ModelLifecycle).map((value) => ({
        label: value.charAt(0) + value.slice(1).toLowerCase(),
        value,
      })),
      selection: 'multiple',
      values: filters.lifecycles,
    },
    {
      key: 'system',
      label: translate('filterSystemUse'),
      onChange: (values) => handleChange('system', values),
      options: ADMIN_SYSTEM_USE_FILTERS.map((value) => ({
        label: translate(`systemUse.${value}`),
        value,
      })),
      selection: 'multiple',
      values: filters.systemUse,
    },
  ];

  return (
    <ScopedFilterMenu
      clearLabel={translate('clearFilters')}
      facets={facets}
      hasAdminScope
      getActiveCountLabel={(count) => translate('activeFilterCount', { count })}
      isAttached={isAttached}
      label={translate('filters')}
      onClear={() => handleChange('clear', [])}
    />
  );
}
