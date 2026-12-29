'use client';

import { ButtonVariant, PersonaAvailabilityMode } from '@genfeedai/contracts';
import type { BrandCharacterListItem } from '@genfeedai/contracts/interfaces';
import { Button } from '@ui/primitives/button';
import { Label } from '@ui/primitives/label';
import { OptionMultiSelect, OptionSelect } from '@ui/primitives/option-select';
import { RadioGroup, RadioGroupItem } from '@ui/primitives/radio-group';
import { useTranslations } from 'next-intl';
import { useState } from 'react';

import { toBrandOptions } from './character-brand-options';
import { useCharacterGrants } from './use-character-grants';

/**
 * Lets an owner or admin who also administers another organization grant the
 * character to it for use only, and revoke active grants (#6037).
 */
export default function CharacterGrantsFields({
  character,
}: {
  character: BrandCharacterListItem;
}) {
  const translate = useTranslations('common.settings.characters.grants');
  const translateAvailability = useTranslations(
    'common.settings.characters.availability',
  );
  const { grant, grants, isLoading, isWorking, organizations, revoke } =
    useCharacterGrants(character);
  const [organizationId, setOrganizationId] = useState('');
  const [mode, setMode] = useState<PersonaAvailabilityMode>(
    PersonaAvailabilityMode.ALL_BRANDS,
  );
  const [brandIds, setBrandIds] = useState<string[]>([]);

  const selected = organizations.find((item) => item.id === organizationId);
  const isSelectedMode = mode === PersonaAvailabilityMode.SELECTED_BRANDS;
  const canSubmit =
    Boolean(selected) && (!isSelectedMode || brandIds.length > 0);

  if (!isLoading && organizations.length === 0 && grants.length === 0) {
    return null;
  }

  return (
    <div className="flex flex-col gap-3" data-testid="character-grants">
      <div>
        <p className="text-sm font-medium">{translate('title')}</p>
        <p className="text-xs text-muted-foreground">
          {translate('description')}
        </p>
      </div>

      {grants.length > 0 ? (
        <div className="flex flex-col gap-2">
          <p className="text-xs font-medium">{translate('grantedTo')}</p>
          <ul className="flex flex-col gap-1 text-sm" data-testid="grants-list">
            {grants.map((item) => (
              <li
                className="flex items-center justify-between gap-2"
                key={item.id}
              >
                <span>{item.recipientOrganizationName}</span>
                <Button
                  aria-label={translate('revokeFor', {
                    name: item.recipientOrganizationName,
                  })}
                  isDisabled={isWorking}
                  label={translate('revoke')}
                  onClick={() => {
                    void revoke(item.id);
                  }}
                  variant={ButtonVariant.GHOST}
                />
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {organizations.length > 0 ? (
        <div className="flex flex-col gap-3">
          <p className="text-xs font-medium">{translate('organization')}</p>
          <OptionSelect
            ariaLabel={translate('organization')}
            className="w-full"
            isCompact
            isDisabled={isWorking}
            noMatchLabel={translateAvailability('noMatch')}
            onValueChange={(value) => {
              setOrganizationId(value);
              setBrandIds([]);
            }}
            options={toBrandOptions(organizations)}
            placeholder={translate('organizationPlaceholder')}
            searchLabel={translate('searchOrganizations')}
            testId="character-grant-organization"
            value={organizationId}
          />

          {selected ? (
            <>
              <RadioGroup
                aria-label={translate('brandsLabel')}
                disabled={isWorking}
                onValueChange={(value) =>
                  setMode(value as PersonaAvailabilityMode)
                }
                value={mode}
              >
                {[
                  PersonaAvailabilityMode.ALL_BRANDS,
                  PersonaAvailabilityMode.SELECTED_BRANDS,
                ].map((value) => (
                  <Label
                    className="flex items-center gap-2 text-sm font-normal leading-normal"
                    htmlFor={`character-grant-mode-${value}`}
                    key={value}
                  >
                    <RadioGroupItem
                      id={`character-grant-mode-${value}`}
                      value={value}
                    />
                    <span>
                      {translate(
                        value === PersonaAvailabilityMode.ALL_BRANDS
                          ? 'allBrands'
                          : 'selectedBrands',
                      )}
                    </span>
                  </Label>
                ))}
              </RadioGroup>
              {isSelectedMode ? (
                <OptionMultiSelect
                  ariaLabel={translate('brandsLabel')}
                  className="w-full"
                  isCompact
                  isDisabled={isWorking}
                  noMatchLabel={translateAvailability('noMatch')}
                  onValueChange={setBrandIds}
                  options={toBrandOptions(selected.brands)}
                  placeholder={translateAvailability('brandsPlaceholder')}
                  searchLabel={translateAvailability('searchBrands')}
                  testId="character-grant-brands"
                  value={brandIds}
                />
              ) : null}
            </>
          ) : null}

          <div className="flex justify-end">
            <Button
              data-testid="grant-character"
              isDisabled={isWorking || !canSubmit}
              isLoading={isWorking}
              label={translate('grant')}
              onClick={() => {
                void grant({
                  brandIds: isSelectedMode ? brandIds : [],
                  mode,
                  recipientOrganizationId: organizationId,
                });
              }}
              variant={ButtonVariant.SECONDARY}
            />
          </div>
        </div>
      ) : null}
    </div>
  );
}
