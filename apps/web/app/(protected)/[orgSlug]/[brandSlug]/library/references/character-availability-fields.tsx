'use client';

import { PersonaAvailabilityMode } from '@genfeedai/contracts';
import { Label } from '@ui/primitives/label';
import { OptionMultiSelect } from '@ui/primitives/option-select';
import { RadioGroup, RadioGroupItem } from '@ui/primitives/radio-group';
import { useTranslations } from 'next-intl';
import type { CharacterAvailabilityFieldsProps } from '@/props/characters/characters-page.props';

import { toBrandOptions } from './character-brand-options';

const MODES = [
  PersonaAvailabilityMode.OWNING_BRAND,
  PersonaAvailabilityMode.ALL_BRANDS,
  PersonaAvailabilityMode.SELECTED_BRANDS,
] as const;

const MODE_KEYS: Record<PersonaAvailabilityMode, string> = {
  [PersonaAvailabilityMode.ALL_BRANDS]: 'allBrands',
  [PersonaAvailabilityMode.OWNING_BRAND]: 'owningBrand',
  [PersonaAvailabilityMode.SELECTED_BRANDS]: 'selectedBrands',
};

export default function CharacterAvailabilityFields({
  brands,
  draft,
  isDisabled = false,
  onChange,
  owningBrandId,
}: CharacterAvailabilityFieldsProps) {
  const translate = useTranslations('common.settings.characters');

  const options = toBrandOptions(brands).map((option) =>
    option.value === owningBrandId
      ? {
          ...option,
          isDisabled: true,
          label: translate('availability.owner', { brand: option.label }),
        }
      : option,
  );

  return (
    <div className="flex flex-col gap-3" data-testid="character-availability">
      <p className="text-sm font-medium">{translate('availability.label')}</p>
      <RadioGroup
        aria-label={translate('availability.label')}
        disabled={isDisabled}
        onValueChange={(value) =>
          onChange({ ...draft, mode: value as PersonaAvailabilityMode })
        }
        value={draft.mode}
      >
        {MODES.map((mode) => (
          <Label
            className="flex items-start gap-2 text-sm font-normal leading-normal"
            key={mode}
            htmlFor={`character-availability-${mode}`}
          >
            <RadioGroupItem
              className="mt-0.5"
              id={`character-availability-${mode}`}
              value={mode}
            />
            <span>
              {translate(`availability.modes.${MODE_KEYS[mode]}.label`)}
              <span className="block text-xs text-muted-foreground">
                {translate(`availability.modes.${MODE_KEYS[mode]}.description`)}
              </span>
            </span>
          </Label>
        ))}
      </RadioGroup>

      {draft.mode === PersonaAvailabilityMode.SELECTED_BRANDS ? (
        <OptionMultiSelect
          ariaLabel={translate('availability.brandsLabel')}
          className="w-full"
          isCompact
          isDisabled={isDisabled}
          noMatchLabel={translate('availability.noMatch')}
          onValueChange={(brandIds) =>
            onChange({
              ...draft,
              brandIds: brandIds.filter((id) => id !== owningBrandId),
            })
          }
          options={options}
          placeholder={translate('availability.brandsPlaceholder')}
          searchLabel={translate('availability.searchBrands')}
          testId="character-availability-brands"
          value={[...new Set([owningBrandId, ...draft.brandIds])]}
        />
      ) : null}
    </div>
  );
}
