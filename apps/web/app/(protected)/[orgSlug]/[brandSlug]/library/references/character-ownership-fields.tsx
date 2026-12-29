'use client';

import { ButtonVariant, PersonaAvailabilityMode } from '@genfeedai/contracts';
import { Button } from '@ui/primitives/button';
import { OptionSelect } from '@ui/primitives/option-select';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import type { CharacterOwnershipFieldsProps } from '@/props/characters/characters-page.props';

import { toBrandOptions } from './character-brand-options';

/**
 * Moves a shared character's owning brand to another brand it is available
 * to, so the previous owner can be deleted (#6040).
 */
export default function CharacterOwnershipFields({
  brands,
  character,
  isMoving,
  onMove,
}: CharacterOwnershipFieldsProps) {
  const translate = useTranslations('common.settings.characters');
  const [targetBrandId, setTargetBrandId] = useState('');

  const availableBrandIds = new Set(character.availableBrandIds ?? []);
  const candidates = brands.filter(
    (brand) =>
      brand.id !== character.owningBrandId &&
      (character.availabilityMode === PersonaAvailabilityMode.ALL_BRANDS ||
        availableBrandIds.has(brand.id)),
  );

  if (candidates.length === 0) {
    return null;
  }

  return (
    <div className="flex flex-col gap-3" data-testid="character-ownership">
      <div>
        <p className="text-sm font-medium">{translate('ownership.title')}</p>
        <p className="text-xs text-muted-foreground">
          {translate('ownership.description', {
            brand: character.owningBrandName ?? '',
          })}
        </p>
      </div>
      <OptionSelect
        ariaLabel={translate('ownership.title')}
        className="w-full"
        isCompact
        isDisabled={isMoving}
        noMatchLabel={translate('availability.noMatch')}
        onValueChange={setTargetBrandId}
        options={toBrandOptions(candidates)}
        placeholder={translate('ownership.placeholder')}
        searchLabel={translate('availability.searchBrands')}
        testId="character-ownership-brand"
        value={targetBrandId}
      />
      <div className="flex justify-end">
        <Button
          data-testid="move-ownership"
          isDisabled={isMoving || targetBrandId === ''}
          isLoading={isMoving}
          label={translate('ownership.move')}
          onClick={() => {
            void onMove(targetBrandId);
          }}
          variant={ButtonVariant.SECONDARY}
        />
      </div>
    </div>
  );
}
