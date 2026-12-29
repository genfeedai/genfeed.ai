'use client';

import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import { AD_MULTIPLIER_ORIGINAL_LOOK } from '@genfeedai/contracts/api-types/contracts/ad-multiplier-run.contract';
import LibraryGrid from '@ui/content/library-picker/LibraryGrid';
import { Button } from '@ui/primitives/button';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import IngredientThumbnail from '@/components/ingredients/ingredient-thumbnail/IngredientThumbnail';
import AdMultiplierSection from '@/features/ad-multiplier/AdMultiplierSection';
import type { AdMultiplierPeopleFieldProps } from '@/features/ad-multiplier/props/ad-multiplier.props';

const FIRST_PEOPLE = 9;

/** The original person and the people who can take that place. */
export default function AdMultiplierPeopleField({
  images,
  onOpenLibrary,
  onToggleOriginal,
  onTogglePerson,
  people,
  picks,
  video,
}: AdMultiplierPeopleFieldProps) {
  const translate = useTranslations('pages.adMultiplier');
  const [isShowingAll, setIsShowingAll] = useState(false);
  const shown = isShowingAll
    ? people
    : people.filter(
        ({ imageId }, index) =>
          index < FIRST_PEOPLE || picks.imageIds.includes(imageId),
      );
  const selectedIds = new Set(picks.imageIds);
  if (picks.hasOriginalPerson) selectedIds.add(AD_MULTIPLIER_ORIGINAL_LOOK);

  return (
    <AdMultiplierSection title={translate('people')}>
      <LibraryGrid
        ariaLabel={translate('people')}
        items={[
          {
            id: AD_MULTIPLIER_ORIGINAL_LOOK,
            kind: translate('originalPersonHint'),
            title: translate('originalPerson'),
          },
          ...shown.map(({ imageId, name }) => ({
            id: imageId,
            kind: translate('newPersonHint'),
            title: name,
          })),
        ]}
        maxColumns={5}
        onSelect={({ id }) => {
          if (id === AD_MULTIPLIER_ORIGINAL_LOOK) {
            onToggleOriginal();
            return;
          }
          const person = people.find(({ imageId }) => imageId === id);
          if (person) onTogglePerson(person);
        }}
        renderPreview={({ id }) => (
          <IngredientThumbnail
            alt=""
            className="object-cover"
            ingredient={
              id === AD_MULTIPLIER_ORIGINAL_LOOK ? video : images.get(id)
            }
            sizes="200px"
          />
        )}
        selectedIds={selectedIds}
      />
      <div className="flex flex-wrap gap-2">
        <Button
          label={translate('fromLibrary')}
          onClick={onOpenLibrary}
          size={ButtonSize.SM}
          variant={ButtonVariant.SECONDARY}
        />
        {shown.length < people.length ? (
          <Button
            label={translate('showAllPeople', { count: people.length })}
            onClick={() => setIsShowingAll(true)}
            size={ButtonSize.SM}
            variant={ButtonVariant.GHOST}
          />
        ) : null}
      </div>
    </AdMultiplierSection>
  );
}
