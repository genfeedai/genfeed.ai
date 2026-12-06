'use client';

import { cn } from '@genfeedai/helpers/formatting/cn/cn.util';
import type {
  ModelSelectorFilter,
  ModelSelectorFiltersProps,
} from '@genfeedai/props/ui/model-selector/model-selector.props';
import * as ToggleGroupPrimitive from '@radix-ui/react-toggle-group';
import { focusRingInsetClassName } from '@ui/primitives/focus-ring';
import { useTranslations } from 'next-intl';
import { memo } from 'react';

const filterChipClassName = cn(
  'inline-flex h-6 shrink-0 cursor-pointer items-center gap-1 rounded-md border border-transparent px-2 text-2xs font-medium text-muted-foreground transition-colors',
  'hover:bg-hover hover:text-foreground',
  focusRingInsetClassName,
  'data-[state=on]:border-primary/40 data-[state=on]:bg-primary/10 data-[state=on]:text-foreground',
);

function renderFilterChips(filters: readonly ModelSelectorFilter[]) {
  return filters.map((filter) => {
    const FilterIcon = filter.icon;

    return (
      <ToggleGroupPrimitive.Item
        aria-label={filter.label}
        className={filterChipClassName}
        key={filter.id}
        value={filter.id}
      >
        {FilterIcon ? (
          <FilterIcon aria-hidden className="size-3 shrink-0" />
        ) : null}
        <span>{filter.label}</span>
      </ToggleGroupPrimitive.Item>
    );
  });
}

/**
 * Compact, wrapping filter bar with two independent axes: source/routing
 * category (only shown when >= 2 categories exist) and optional capability
 * shortcuts. Wrapping keeps every chip discoverable inside a 380px popover.
 */
const ModelSelectorFilters = memo(function ModelSelectorFilters({
  categoryFilters,
  activeCategoryId,
  onCategorySelect,
  capabilityFilters,
  activeCapabilityFilterId,
  onCapabilityFilterSelect,
}: ModelSelectorFiltersProps) {
  const translate = useTranslations('ui.modelSelectorFilters');
  const hasCategories = categoryFilters.length >= 2;
  const hasCapabilities = capabilityFilters.length > 0;

  if (!hasCategories && !hasCapabilities) {
    return null;
  }

  return (
    <div className="flex shrink-0 flex-wrap items-center gap-1 border-b border-border bg-muted px-2 py-1.5">
      {hasCategories ? (
        <ToggleGroupPrimitive.Root
          aria-label={translate('categories')}
          className="flex flex-wrap items-center gap-1"
          onValueChange={(nextValue) => {
            if (nextValue) {
              onCategorySelect(nextValue);
            }
          }}
          role="radiogroup"
          type="single"
          value={activeCategoryId}
        >
          {renderFilterChips(categoryFilters)}
        </ToggleGroupPrimitive.Root>
      ) : null}

      {hasCategories && hasCapabilities ? (
        <span aria-hidden className="mx-0.5 h-3.5 w-px shrink-0 bg-border" />
      ) : null}

      {hasCapabilities ? (
        <ToggleGroupPrimitive.Root
          aria-label={translate('capabilities')}
          className="flex flex-wrap items-center gap-1"
          onValueChange={(nextValue) => {
            const targetId = nextValue || activeCapabilityFilterId;
            if (targetId) {
              onCapabilityFilterSelect(targetId);
            }
          }}
          role="radiogroup"
          type="single"
          value={activeCapabilityFilterId ?? ''}
        >
          {renderFilterChips(capabilityFilters)}
        </ToggleGroupPrimitive.Root>
      ) : null}
    </div>
  );
});

export default ModelSelectorFilters;
