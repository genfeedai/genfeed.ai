'use client';

import {
  ButtonSize,
  ButtonVariant,
  ModelLifecycle,
  RouterPriority,
} from '@genfeedai/contracts';
import { cn } from '@genfeedai/helpers/formatting/cn/cn.util';
import type {
  ModelSelectorFilter,
  ModelSelectorOption,
  ModelSelectorPopoverProps,
} from '@genfeedai/props/ui/model-selector/model-selector.props';
import ModelSelectorAutoGroup from '@ui/dropdowns/model-selector/ModelSelectorAutoGroup';
import ModelSelectorFilters from '@ui/dropdowns/model-selector/ModelSelectorFilters';
import ModelSelectorModelItem from '@ui/dropdowns/model-selector/ModelSelectorModelItem';
import ModelSelectorTrigger from '@ui/dropdowns/model-selector/ModelSelectorTrigger';
import {
  AUTO_MODEL_OPTION_VALUE,
  AUTO_PRIORITY_LABELS,
  AUTO_PRIORITY_OPTIONS,
  MODEL_CAPABILITY_FILTERS,
  MODEL_CATEGORY_AUTO,
  MODEL_CATEGORY_AUTO_OPTION,
  MODEL_FILTER_ALL_OPTION,
  MODEL_LEGACY_FILTER,
} from '@ui/dropdowns/model-selector/model-selector.constants';
import {
  getModelCreditLockReason,
  getSourceFilterGroup,
  isModelCreditLocked,
  isSourceFilter,
  MODEL_FILTER_ALL,
  MODEL_FILTER_SOURCE_PREFIX,
  matchesModelFilter,
  matchesModelSearch,
  orderOptionsByKeys,
  sortModelOptions,
  transformModelsToOptions,
} from '@ui/dropdowns/model-selector/model-selector.utils';
import { useModelRecents } from '@ui/dropdowns/model-selector/useModelRecents';
import { Button } from '@ui/primitives/button';
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandList,
} from '@ui/primitives/command';
import { overlayMenuSurfaceClassName } from '@ui/primitives/field-control';
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '@ui/primitives/popover';
import { TooltipProvider } from '@ui/primitives/tooltip';
import { X } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { memo, useCallback, useMemo, useState } from 'react';

type ModelSelectorSection = {
  key: string;
  heading: string | undefined;
  options: ModelSelectorOption[];
};

type PopoverSessionState = {
  isOpen: boolean;
  searchTerm: string;
  activeCategoryId: string;
  activeCapabilityFilterId: string | null;
};

const INITIAL_POPOVER_STATE: PopoverSessionState = {
  activeCapabilityFilterId: null,
  activeCategoryId: MODEL_FILTER_ALL,
  isOpen: false,
  searchTerm: '',
};

const ModelSelectorPopover = memo(function ModelSelectorPopover({
  models,
  values: storedValues,
  onChange,
  selectionMode = 'multi',
  autoLabel,
  prioritize = RouterPriority.BALANCED,
  onPrioritizeChange,
  currentModelCategory,
  favoriteModelKeys,
  onFavoriteToggle,
  className,
  shouldFlash,
  buttonRef,
  name = 'models',
  sourceGroupResolver,
  sourceGroupLabels,
  autoSourceGroups,
  isDisabled = false,
  creditsAvailable = null,
}: ModelSelectorPopoverProps) {
  const translate = useTranslations('ui.modelSelector');
  const values = useMemo(
    () => [
      ...new Set(
        storedValues.map(
          (value) =>
            models.find((model) => model.aliases?.includes(value))?.key ??
            value,
        ),
      ),
    ],
    [models, storedValues],
  );
  const isSingleSelect = selectionMode === 'single';
  const [popoverState, setPopoverState] = useState<PopoverSessionState>(
    INITIAL_POPOVER_STATE,
  );
  const { recentModelKeys, onModelUsed } = useModelRecents();

  if (isDisabled && popoverState !== INITIAL_POPOVER_STATE) {
    setPopoverState(INITIAL_POPOVER_STATE);
  }

  const { isOpen, searchTerm, activeCategoryId, activeCapabilityFilterId } =
    popoverState;
  const isAutoSelected = values.includes(AUTO_MODEL_OPTION_VALUE);
  const normalizedSearchTerm = searchTerm.trim().toLowerCase();

  const allOptions = useMemo(
    () =>
      sortModelOptions(
        transformModelsToOptions(
          models.filter(
            (model) =>
              model.lifecycle !== ModelLifecycle.RETIRED &&
              (currentModelCategory
                ? model.category === currentModelCategory
                : true),
          ),
          favoriteModelKeys,
          sourceGroupResolver,
        ),
      ),
    [models, favoriteModelKeys, sourceGroupResolver, currentModelCategory],
  );

  const sourceGroups = useMemo(() => {
    const groups = Array.from(
      new Set(
        allOptions.flatMap((option) =>
          option.sourceGroup ? [option.sourceGroup] : [],
        ),
      ),
    ) as string[];

    return groups.map((group) => ({
      id: group,
      label: sourceGroupLabels?.[group] ?? group,
    }));
  }, [allOptions, sourceGroupLabels]);

  const orderedSourceGroups = useMemo(() => {
    const catalogGroups = new Set(autoSourceGroups ?? []);

    return [...sourceGroups].sort((left, right) => {
      const leftIsCatalog = catalogGroups.has(left.id);
      const rightIsCatalog = catalogGroups.has(right.id);

      if (leftIsCatalog === rightIsCatalog) {
        return left.label.localeCompare(right.label);
      }

      // Custom/brand models precede the broad catalog, matching the picker IA.
      return leftIsCatalog ? 1 : -1;
    });
  }, [autoSourceGroups, sourceGroups]);

  const hasLegacy = allOptions.some((option) => option.isDeprecated);

  const hasAutoEligibleSource =
    !autoSourceGroups ||
    autoSourceGroups.length === 0 ||
    sourceGroups.length === 0 ||
    autoSourceGroups.some((group) =>
      sourceGroups.some((sourceGroup) => sourceGroup.id === group),
    );
  const canSelectAuto =
    allOptions.some(
      (option) =>
        option.lifecycle === ModelLifecycle.RECOMMENDED &&
        option.model.isFree !== true &&
        option.model.cost > 0 &&
        (!option.model.isDiscovered ||
          option.model.reviewStatus === 'approved'),
    ) &&
    hasAutoEligibleSource &&
    (!isSingleSelect || Boolean(autoLabel));

  const categoryFilters = useMemo((): ModelSelectorFilter[] => {
    const nextFilters: ModelSelectorFilter[] = [MODEL_FILTER_ALL_OPTION];

    if (canSelectAuto) {
      nextFilters.push(MODEL_CATEGORY_AUTO_OPTION);
    }

    for (const sourceGroup of orderedSourceGroups) {
      nextFilters.push({
        id: `${MODEL_FILTER_SOURCE_PREFIX}${sourceGroup.id}`,
        label: sourceGroup.label,
      });
    }

    return nextFilters;
  }, [canSelectAuto, orderedSourceGroups]);

  // Every capability has to earn its slot: a filter nobody can satisfy is a
  // dead control that costs the same space as a useful one.
  const capabilityFilters = useMemo((): ModelSelectorFilter[] => {
    const nextFilters: ModelSelectorFilter[] = [];

    for (const capabilityFilter of MODEL_CAPABILITY_FILTERS) {
      const hasMatch = allOptions.some((option) =>
        matchesModelFilter(option, capabilityFilter.id),
      );
      if (hasMatch) {
        nextFilters.push(capabilityFilter);
      }
    }

    if (hasLegacy) {
      nextFilters.push(MODEL_LEGACY_FILTER);
    }

    return nextFilters;
  }, [allOptions, hasLegacy]);

  // A catalog swap (image ⇄ video) can retire an active chip mid-session.
  const effectiveCategoryId = categoryFilters.some(
    (filter) => filter.id === activeCategoryId,
  )
    ? activeCategoryId
    : MODEL_FILTER_ALL;

  const effectiveCapabilityFilterId = capabilityFilters.some(
    (filter) => filter.id === activeCapabilityFilterId,
  )
    ? activeCapabilityFilterId
    : null;

  const isAutoCategory = effectiveCategoryId === MODEL_CATEGORY_AUTO;

  const categoryOptions = useMemo(() => {
    if (isAutoCategory) {
      return [];
    }

    if (effectiveCategoryId === MODEL_FILTER_ALL) {
      return allOptions;
    }

    if (isSourceFilter(effectiveCategoryId)) {
      const sourceGroup = getSourceFilterGroup(effectiveCategoryId);
      return allOptions.filter((option) => option.sourceGroup === sourceGroup);
    }

    return allOptions;
  }, [allOptions, effectiveCategoryId, isAutoCategory]);

  const catalogOptions = useMemo(
    () =>
      categoryOptions.filter((option) =>
        matchesModelFilter(
          option,
          effectiveCapabilityFilterId ?? MODEL_FILTER_ALL,
        ),
      ),
    [categoryOptions, effectiveCapabilityFilterId],
  );

  // Search reaches past the "All" pill's legacy exclusion — someone typing a
  // legacy model's name is looking for exactly that model.
  const searchResults = useMemo(() => {
    if (!normalizedSearchTerm) {
      return [];
    }

    const searchPool = effectiveCapabilityFilterId
      ? catalogOptions
      : categoryOptions;

    return searchPool.filter((option) =>
      matchesModelSearch(option, normalizedSearchTerm),
    );
  }, [
    catalogOptions,
    categoryOptions,
    effectiveCapabilityFilterId,
    normalizedSearchTerm,
  ]);

  // Sections never overlap: a model appears once, so scanning the list is a
  // single pass and cmdk keeps one row per value.
  const sections = useMemo((): ModelSelectorSection[] => {
    if (normalizedSearchTerm) {
      return searchResults.length > 0
        ? [{ heading: undefined, key: 'results', options: searchResults }]
        : [];
    }

    const favoriteOptions = catalogOptions.filter(
      (option) => option.isFavorite,
    );
    const favoriteKeys = new Set(
      favoriteOptions.map((option) => option.model.key),
    );

    const recentOptions = orderOptionsByKeys(
      catalogOptions.filter(
        (option) =>
          !favoriteKeys.has(option.model.key) &&
          recentModelKeys.includes(option.model.key),
      ),
      recentModelKeys,
    );
    const recentKeys = new Set(recentOptions.map((option) => option.model.key));

    const remainingOptions = catalogOptions.filter(
      (option) =>
        !favoriteKeys.has(option.model.key) &&
        !recentKeys.has(option.model.key),
    );

    const rankedSections: ModelSelectorSection[] = [
      { heading: 'Favorites', key: 'favorites', options: favoriteOptions },
      { heading: 'Recent', key: 'recent', options: recentOptions },
    ].filter((section) => section.options.length > 0);

    const activeCategoryLabel = categoryFilters.find(
      (filter) => filter.id === effectiveCategoryId,
    )?.label;

    if (effectiveCapabilityFilterId === MODEL_LEGACY_FILTER.id) {
      return [
        ...rankedSections,
        { heading: 'Legacy', key: 'legacy', options: remainingOptions },
      ].filter((section) => section.options.length > 0);
    }

    return [
      ...rankedSections,
      {
        heading: 'Recommended',
        key: 'recommended',
        options: remainingOptions.filter(
          (option) => option.lifecycle === ModelLifecycle.RECOMMENDED,
        ),
      },
      {
        heading:
          effectiveCategoryId === MODEL_FILTER_ALL
            ? 'More Models'
            : activeCategoryLabel,
        key: 'more-models',
        options: remainingOptions.filter(
          (option) => option.lifecycle !== ModelLifecycle.RECOMMENDED,
        ),
      },
    ].filter((section) => section.options.length > 0);
  }, [
    catalogOptions,
    categoryFilters,
    effectiveCategoryId,
    effectiveCapabilityFilterId,
    normalizedSearchTerm,
    recentModelKeys,
    searchResults,
  ]);

  const selectedModels = useMemo(
    () =>
      models.filter(
        (model) =>
          values.includes(model.key) &&
          String(model.key) !== AUTO_MODEL_OPTION_VALUE,
      ),
    [models, values],
  );

  // Always surface the real catalog when models exist so concrete models remain
  // one click away even while Auto is active.
  const shouldShowManualCatalog = allOptions.length > 0;
  const shouldShowManualRows = shouldShowManualCatalog && !isAutoCategory;

  const shouldShowAuto =
    (effectiveCategoryId === MODEL_FILTER_ALL || isAutoCategory) &&
    !effectiveCapabilityFilterId;

  const visibleAutoPriorities = useMemo(() => {
    if (!normalizedSearchTerm) {
      return AUTO_PRIORITY_OPTIONS;
    }

    return AUTO_PRIORITY_OPTIONS.filter((priorityOption) =>
      `auto ${AUTO_PRIORITY_LABELS[priorityOption]}`
        .toLowerCase()
        .includes(normalizedSearchTerm),
    );
  }, [normalizedSearchTerm]);

  const shouldShowAutoCard =
    canSelectAuto && shouldShowAuto && visibleAutoPriorities.length > 0;

  const hasActiveFilters =
    normalizedSearchTerm.length > 0 ||
    effectiveCategoryId !== MODEL_FILTER_ALL ||
    effectiveCapabilityFilterId !== null;

  const handleResetFilters = useCallback(() => {
    setPopoverState((current) => ({
      ...current,
      activeCapabilityFilterId: null,
      activeCategoryId: MODEL_FILTER_ALL,
      searchTerm: '',
    }));
  }, []);

  const handleToggle = useCallback(
    (modelKey: string) => {
      const targetModel = models.find((entry) => entry.key === modelKey);
      if (targetModel?.lifecycle === ModelLifecycle.RETIRED) {
        return;
      }
      if (
        targetModel &&
        isModelCreditLocked(targetModel.cost, creditsAvailable)
      ) {
        return;
      }

      const currentValues = values.filter(
        (value) => value !== AUTO_MODEL_OPTION_VALUE,
      );

      if (isSingleSelect) {
        onModelUsed(modelKey);
        onChange(name, [modelKey]);
        setPopoverState(INITIAL_POPOVER_STATE);
        return;
      }

      if (currentValues.includes(modelKey)) {
        onChange(
          name,
          currentValues.filter((value) => value !== modelKey),
        );
      } else {
        onModelUsed(modelKey);
        onChange(name, [...currentValues, modelKey]);
      }
    },
    [
      creditsAvailable,
      isSingleSelect,
      models,
      name,
      onChange,
      onModelUsed,
      values,
    ],
  );

  const handleAutoSelect = useCallback(
    (priority: RouterPriority) => {
      // Always emit Auto + priority so hosts listening to either callback stay
      // synchronized.
      onPrioritizeChange?.(priority);
      onChange(name, [AUTO_MODEL_OPTION_VALUE]);
      setPopoverState(INITIAL_POPOVER_STATE);
    },
    [name, onChange, onPrioritizeChange],
  );

  const hasVisibleRows = sections.length > 0 || shouldShowAutoCard;
  const showMultiSelectFooter =
    !isSingleSelect && selectedModels.length > 0 && !isAutoSelected;

  return (
    <Popover
      open={isDisabled ? false : isOpen}
      onOpenChange={(open) => {
        if (isDisabled) {
          return;
        }
        setPopoverState(
          open
            ? { ...INITIAL_POPOVER_STATE, isOpen: true }
            : INITIAL_POPOVER_STATE,
        );
      }}
    >
      <PopoverTrigger asChild>
        <ModelSelectorTrigger
          ref={buttonRef}
          selectedModels={selectedModels}
          isAutoSelected={isAutoSelected}
          isOpen={isOpen}
          shouldFlash={shouldFlash}
          className={className}
          autoLabel={autoLabel}
          disabled={isDisabled}
          aria-disabled={isDisabled || undefined}
        />
      </PopoverTrigger>

      <PopoverContent
        side="top"
        align="start"
        sideOffset={8}
        collisionPadding={16}
        avoidCollisions
        onOpenAutoFocus={(event) => {
          const popoverContent = event.currentTarget;
          if (!(popoverContent instanceof HTMLElement)) {
            return;
          }

          const searchInput = popoverContent.querySelector('input');
          if (searchInput instanceof HTMLElement) {
            event.preventDefault();
            searchInput.focus();
          }
        }}
        className={cn(
          overlayMenuSurfaceClassName,
          'flex w-[calc(100vw-2rem)] flex-col overflow-hidden rounded-lg p-0',
          'sm:w-[380px]',
          'max-h-[min(480px,var(--radix-popover-content-available-height,70vh))]',
        )}
      >
        <TooltipProvider delayDuration={400} disableHoverableContent>
          <Command
            className="flex min-h-0 flex-1 flex-col rounded-none bg-muted text-foreground"
            shouldFilter={false}
          >
            {shouldShowManualCatalog ? (
              <div className="relative shrink-0">
                <CommandInput
                  placeholder={translate('searchPlaceholder')}
                  value={searchTerm}
                  onValueChange={(nextValue) =>
                    setPopoverState((current) => ({
                      ...current,
                      searchTerm: nextValue,
                    }))
                  }
                  className="h-9 py-2 pr-8 text-xs"
                />
                {searchTerm ? (
                  <Button
                    ariaLabel={translate('clearSearch')}
                    variant={ButtonVariant.GHOST}
                    size={ButtonSize.MICRO}
                    withWrapper={false}
                    onClick={() =>
                      setPopoverState((current) => ({
                        ...current,
                        searchTerm: '',
                      }))
                    }
                    className="absolute top-1/2 right-1.5 -translate-y-1/2"
                  >
                    <X className="size-3.5" aria-hidden />
                  </Button>
                ) : null}
              </div>
            ) : null}

            {shouldShowManualCatalog ? (
              <ModelSelectorFilters
                categoryFilters={categoryFilters}
                activeCategoryId={effectiveCategoryId}
                onCategorySelect={(categoryId) => {
                  setPopoverState((current) => ({
                    ...current,
                    activeCapabilityFilterId:
                      categoryId === MODEL_CATEGORY_AUTO
                        ? null
                        : current.activeCapabilityFilterId,
                    activeCategoryId: categoryId,
                  }));
                }}
                capabilityFilters={capabilityFilters}
                activeCapabilityFilterId={effectiveCapabilityFilterId}
                onCapabilityFilterSelect={(filterId) => {
                  setPopoverState((current) => ({
                    ...current,
                    activeCapabilityFilterId:
                      current.activeCapabilityFilterId === filterId
                        ? null
                        : filterId,
                    activeCategoryId:
                      current.activeCategoryId === MODEL_CATEGORY_AUTO
                        ? MODEL_FILTER_ALL
                        : current.activeCategoryId,
                  }));
                }}
              />
            ) : null}

            <CommandList className="max-h-none min-h-0 flex-1 overflow-x-hidden overflow-y-auto overscroll-contain p-1">
              {shouldShowAutoCard ? (
                <ModelSelectorAutoGroup
                  activePriority={prioritize}
                  isAutoSelected={isAutoSelected}
                  onSelect={handleAutoSelect}
                  priorities={visibleAutoPriorities}
                />
              ) : null}

              {shouldShowManualRows &&
                sections.map((section) => (
                  <CommandGroup key={section.key} heading={section.heading}>
                    {section.options.map((option) => {
                      const locked = isModelCreditLocked(
                        option.model.cost,
                        creditsAvailable,
                      );

                      return (
                        <ModelSelectorModelItem
                          key={option.model.key}
                          option={option}
                          isSelected={values.includes(option.model.key)}
                          isLocked={locked}
                          lockReason={getModelCreditLockReason(
                            option.model.cost,
                            creditsAvailable,
                          )}
                          onToggle={handleToggle}
                          onFavoriteToggle={onFavoriteToggle}
                          selectionMode={selectionMode}
                        />
                      );
                    })}
                  </CommandGroup>
                ))}

              {!hasVisibleRows ? (
                <CommandEmpty>
                  <div className="flex flex-col items-center gap-2 px-3">
                    <span>
                      {shouldShowManualCatalog
                        ? translate('noModelsFound')
                        : translate('noModelsAvailable')}
                    </span>
                    {shouldShowManualCatalog && hasActiveFilters ? (
                      <Button
                        ariaLabel={translate('clearFilters')}
                        variant={ButtonVariant.GHOST}
                        size={ButtonSize.XS}
                        withWrapper={false}
                        onClick={handleResetFilters}
                        textTransform="none"
                      >
                        {translate('clearFilters')}
                      </Button>
                    ) : null}
                  </div>
                </CommandEmpty>
              ) : null}
            </CommandList>

            {showMultiSelectFooter ? (
              <div className="flex shrink-0 items-center justify-between border-t border-border bg-muted px-2.5 py-1.5 text-2xs">
                <span className="font-medium text-muted-foreground tabular-nums">
                  {translate('selectedCount', {
                    count: selectedModels.length,
                  })}
                </span>
                <Button
                  ariaLabel={translate('clearSelectionAria')}
                  variant={ButtonVariant.GHOST}
                  size={ButtonSize.XS}
                  withWrapper={false}
                  onClick={() => onChange(name, [])}
                  textTransform="none"
                >
                  {translate('clear')}
                </Button>
              </div>
            ) : null}
          </Command>
        </TooltipProvider>
      </PopoverContent>
    </Popover>
  );
});

export default ModelSelectorPopover;
