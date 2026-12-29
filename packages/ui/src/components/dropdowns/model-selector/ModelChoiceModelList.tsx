'use client';

import { ModelLifecycle } from '@genfeedai/contracts';
import type {
  ModelChoiceModelListProps,
  ModelSelectorOption,
} from '@genfeedai/props/ui/model-selector/model-selector.props';
import ModelSelectorModelItem from '@ui/dropdowns/model-selector/ModelSelectorModelItem';
import {
  getModelCreditLockReason,
  isModelCreditLocked,
  matchesModelSearch,
  sortModelOptions,
  transformModelsToOptions,
} from '@ui/dropdowns/model-selector/model-selector.utils';
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandList,
} from '@ui/primitives/command';
import { TooltipProvider } from '@ui/primitives/tooltip';
import { useTranslations } from 'next-intl';
import { useState } from 'react';

/**
 * Every exact model of one type. Legacy models stay out of the way until
 * someone searches for one or already uses it.
 */
export default function ModelChoiceModelList({
  creditsAvailable,
  favoriteModelKeys,
  models,
  onFavoriteToggle,
  onSelect,
  selectedModelKey,
}: ModelChoiceModelListProps) {
  const translate = useTranslations('ui.modelChoice');
  const [search, setSearch] = useState('');
  const query = search.trim().toLowerCase();

  const options = sortModelOptions(
    transformModelsToOptions(
      models.filter((model) => model.lifecycle !== ModelLifecycle.RETIRED),
      favoriteModelKeys,
    ),
  ).filter((option) =>
    query
      ? matchesModelSearch(option, query)
      : !option.isDeprecated || option.model.key === selectedModelKey,
  );

  const groups: Record<string, ModelSelectorOption[]> = {
    brand: [],
    favorites: [],
    more: [],
    recommended: [],
  };
  for (const option of options) {
    if (option.isFavorite) {
      groups.favorites.push(option);
    } else if (option.model.trainingId) {
      groups.brand.push(option);
    } else if (option.lifecycle === ModelLifecycle.RECOMMENDED) {
      groups.recommended.push(option);
    } else {
      groups.more.push(option);
    }
  }
  const sections = [
    { heading: translate('favorites'), options: groups.favorites },
    { heading: translate('brandModels'), options: groups.brand },
    { heading: translate('recommended'), options: groups.recommended },
    { heading: translate('moreModels'), options: groups.more },
  ].filter((section) => section.options.length > 0);

  return (
    <TooltipProvider delayDuration={400} disableHoverableContent>
      <Command
        className="rounded-lg border border-border bg-transparent"
        shouldFilter={false}
      >
        <CommandInput
          aria-label={translate('searchPlaceholder')}
          className="h-9 text-xs"
          onValueChange={setSearch}
          placeholder={translate('searchPlaceholder')}
          value={search}
        />
        <CommandList className="max-h-64">
          <CommandEmpty>{translate('noModels')}</CommandEmpty>
          {sections.map((section) => (
            <CommandGroup heading={section.heading} key={section.heading}>
              {section.options.map((option) => {
                const isLocked = isModelCreditLocked(
                  option.model.cost,
                  creditsAvailable,
                );
                return (
                  <ModelSelectorModelItem
                    isLocked={isLocked}
                    isSelected={option.model.key === selectedModelKey}
                    key={option.model.key}
                    lockReason={getModelCreditLockReason(
                      option.model.cost,
                      creditsAvailable,
                    )}
                    onFavoriteToggle={onFavoriteToggle}
                    onToggle={onSelect}
                    option={option}
                  />
                );
              })}
            </CommandGroup>
          ))}
        </CommandList>
      </Command>
    </TooltipProvider>
  );
}
