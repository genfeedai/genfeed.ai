'use client';

import {
  ButtonSize,
  ButtonVariant,
  ModelLifecycle,
} from '@genfeedai/contracts';
import { cn } from '@genfeedai/helpers/formatting/cn/cn.util';
import type { ModelSelectorOption } from '@genfeedai/props/ui/model-selector/model-selector.props';
import ModelSelectorAutoGroup from '@ui/dropdowns/model-selector/ModelSelectorAutoGroup';
import ModelSelectorModelItem from '@ui/dropdowns/model-selector/ModelSelectorModelItem';
import {
  AUTO_PRIORITY_LABELS,
  AUTO_PRIORITY_OPTIONS,
  isAutoGenerationModelKey,
} from '@ui/dropdowns/model-selector/model-selector.constants';
import {
  getModelCreditLockReason,
  groupModelOptionsByFamily,
  isModelCreditLocked,
  sortModelOptions,
  transformModelsToOptions,
} from '@ui/dropdowns/model-selector/model-selector.utils';
import ModelAvatar from '@ui/models/ModelAvatar';
import { Button } from '@ui/primitives/button';
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandList,
} from '@ui/primitives/command';
import { Check, X } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { type KeyboardEvent, useState } from 'react';
import GenerationSetupModelFlyout, {
  LEGACY_MODELS_ROW_VALUE,
  MODEL_FAMILY_ROW_VALUE_PREFIX,
} from '@/features/studio/components/dropdowns/generation-setup/GenerationSetupModelFlyout';
import type { GenerationSetupModelSectionProps } from '@/features/studio/props/generation-setup.props';

/**
 * Model list: shared `ModelSelectorAutoGroup` plus Favorites and the catalog as
 * single-select rows reusing `ModelSelectorModelItem`, so the Studio picker
 * stays visually and behaviorally aligned with `ModelSelectorPopover`.
 *
 * Siblings of one family (GPT Image 2, 2.5 Flare, 2.5 Sunburst) fold into one
 * row that opens its variants in a flyout to the right, the same cascade as
 * Legacy. A search lists matching models flat, so a typed name is one row away.
 */
export default function GenerationSetupModelSection({
  capabilities,
  creditsAvailable,
  favoriteModelKeys,
  isDisabled = false,
  models,
  onFavoriteToggle,
  onSetField,
  setup,
}: GenerationSetupModelSectionProps) {
  const translate = useTranslations('agent.generationSetup');
  const translateModelSelector = useTranslations('ui.modelSelector');
  const [search, setSearch] = useState('');
  // The one open flyout: the Legacy row's value or a family row's value.
  const [openFlyoutValue, setOpenFlyoutValue] = useState<string | null>(null);
  const [highlightedValue, setHighlightedValue] = useState('');
  const query = search.trim().toLowerCase();

  if (!capabilities.hasModelSelection) {
    return null;
  }

  const isAutoSelected = isAutoGenerationModelKey(setup.values.modelKey);
  const matchingOptions = sortModelOptions(
    transformModelsToOptions(
      models.filter((model) => model.lifecycle !== ModelLifecycle.RETIRED),
      favoriteModelKeys,
    ),
  ).filter((option) =>
    `${option.model.label} ${option.brandLabel} ${option.model.key} ${option.model.description ?? ''}`
      .toLowerCase()
      .includes(query),
  );
  const currentOptions = matchingOptions.filter(
    (option) => !option.isDeprecated,
  );
  const favoriteOptions = query
    ? []
    : currentOptions.filter((option) => option.isFavorite);
  const favoriteKeys = new Set(
    favoriteOptions.map((option) => option.model.key),
  );
  const catalogOptions = currentOptions.filter(
    (option) => !favoriteKeys.has(option.model.key),
  );
  const legacyOptions = matchingOptions.filter((option) => option.isDeprecated);
  const priorities = AUTO_PRIORITY_OPTIONS.filter((priority) =>
    `auto ${AUTO_PRIORITY_LABELS[priority]}`.toLowerCase().includes(query),
  );

  function setFlyoutOpen(value: string, isOpen: boolean): void {
    setOpenFlyoutValue((current) =>
      isOpen ? value : current === value ? null : current,
    );
  }

  function handleKeyDown(event: KeyboardEvent<HTMLDivElement>): void {
    const isFlyoutRow =
      highlightedValue === LEGACY_MODELS_ROW_VALUE ||
      highlightedValue.startsWith(MODEL_FAMILY_ROW_VALUE_PREFIX);
    if (event.key !== 'ArrowRight' || !isFlyoutRow) return;
    // In the search box the arrow still moves the caret until it is at the end.
    const { target } = event;
    if (
      target instanceof HTMLInputElement &&
      target.selectionStart !== target.value.length
    )
      return;
    event.preventDefault();
    setOpenFlyoutValue(highlightedValue);
  }

  function renderModelRow(
    option: ModelSelectorOption,
    isLegacyBadgeVisible = true,
  ) {
    const creditLocked = isModelCreditLocked(
      option.model.cost,
      creditsAvailable,
    );

    return (
      <ModelSelectorModelItem
        isCategoryVisible={false}
        isLegacyBadgeVisible={isLegacyBadgeVisible}
        isLocked={isDisabled || creditLocked}
        isSelected={
          !isAutoSelected && setup.values.modelKey === option.model.key
        }
        key={option.model.key}
        lockReason={getModelCreditLockReason(
          option.model.cost,
          creditsAvailable,
        )}
        onFavoriteToggle={onFavoriteToggle}
        onToggle={(modelKey) => {
          onSetField('modelKey', modelKey);
          setOpenFlyoutValue(null);
        }}
        option={option}
        selectionMode="single"
      />
    );
  }

  return (
    <div className="flex flex-col gap-2">
      <Command
        label={translate('searchModels')}
        className="flex min-h-0 flex-col bg-transparent text-foreground"
        onKeyDown={handleKeyDown}
        // Controlled so cmdk reports the highlighted row, including the one it
        // picks on its own when the list changes.
        onValueChange={setHighlightedValue}
        shouldFilter={false}
        value={highlightedValue}
      >
        <div className="relative shrink-0">
          <CommandInput
            aria-label={translate('searchModels')}
            className="h-9 py-2 pr-8 text-xs"
            placeholder={translate('searchModelsPlaceholder')}
            value={search}
            onValueChange={(value) => {
              setSearch(value);
              setOpenFlyoutValue(null);
            }}
          />
          {search ? (
            <Button
              ariaLabel={translateModelSelector('clearSearch')}
              className="absolute top-1/2 right-1.5 -translate-y-1/2"
              onClick={() => {
                setSearch('');
                setOpenFlyoutValue(null);
              }}
              size={ButtonSize.MICRO}
              variant={ButtonVariant.GHOST}
              withWrapper={false}
            >
              <X aria-hidden className="size-3.5" />
            </Button>
          ) : null}
        </div>
        <CommandList
          className={cn(
            'min-h-0 overflow-x-hidden overflow-y-auto overscroll-contain p-1 [&_[cmdk-item]]:rounded-lg',
            'max-h-[min(280px,calc(var(--radix-popover-content-available-height,70vh)-8rem))]',
          )}
        >
          <ModelSelectorAutoGroup
            activePriority={setup.values.prioritize}
            isAutoSelected={isAutoSelected}
            isDisabled={isDisabled}
            onSelect={(priorityOption) => {
              onSetField('modelKey', '');
              onSetField('prioritize', priorityOption);
            }}
            priorities={priorities}
          />

          {favoriteOptions.length > 0 ? (
            <CommandGroup heading="Favorites">
              {favoriteOptions.map((option) => renderModelRow(option))}
            </CommandGroup>
          ) : null}

          {catalogOptions.length > 0 ? (
            <CommandGroup heading="Catalog">
              {(query
                ? catalogOptions.map((option) => ({
                    kind: 'model' as const,
                    option,
                  }))
                : groupModelOptionsByFamily(catalogOptions)
              ).map((entry) => {
                if (entry.kind === 'model') return renderModelRow(entry.option);

                const familyValue = `${MODEL_FAMILY_ROW_VALUE_PREFIX}${entry.familyKey}`;
                const isFamilySelected = entry.options.some(
                  (option) =>
                    !isAutoSelected &&
                    option.model.key === setup.values.modelKey,
                );

                return (
                  <GenerationSetupModelFlyout
                    align="start"
                    hint={
                      <span className="flex shrink-0 items-center gap-1.5 text-2xs text-muted-foreground">
                        {isFamilySelected ? (
                          <Check
                            aria-hidden
                            className="size-3.5 text-primary"
                          />
                        ) : null}
                        {entry.options.length}
                      </span>
                    }
                    isOpen={openFlyoutValue === familyValue}
                    key={entry.familyKey}
                    label={entry.familyLabel}
                    leading={
                      <ModelAvatar
                        isCategoryVisible={false}
                        isProviderVisible={false}
                        model={entry.options[0].model}
                      />
                    }
                    onOpenChange={(isOpen) =>
                      setFlyoutOpen(familyValue, isOpen)
                    }
                    value={familyValue}
                  >
                    {entry.options.map((option) => renderModelRow(option))}
                  </GenerationSetupModelFlyout>
                );
              })}
            </CommandGroup>
          ) : null}

          {legacyOptions.length > 0 ? (
            <CommandGroup>
              <GenerationSetupModelFlyout
                isOpen={openFlyoutValue === LEGACY_MODELS_ROW_VALUE}
                label={translate('legacy')}
                onOpenChange={(isOpen) =>
                  setFlyoutOpen(LEGACY_MODELS_ROW_VALUE, isOpen)
                }
                tone="muted"
                value={LEGACY_MODELS_ROW_VALUE}
              >
                {legacyOptions.map((option) => renderModelRow(option, false))}
              </GenerationSetupModelFlyout>
            </CommandGroup>
          ) : null}

          {matchingOptions.length === 0 && priorities.length === 0 ? (
            <CommandEmpty>{translate('noModels')}</CommandEmpty>
          ) : null}
        </CommandList>
      </Command>
    </div>
  );
}
