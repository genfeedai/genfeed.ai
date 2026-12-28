'use client';

import { ButtonVariant } from '@genfeedai/contracts';
import type { ReferenceDetailsProps } from '@genfeedai/props/ui/side-panel.props';
import { Button } from '@ui/primitives/button';
import { Plus } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useMemo } from 'react';
import IngredientThumbnail from '@/components/ingredients/ingredient-thumbnail/IngredientThumbnail';
import { useIngredientsById } from '@/hooks/media/use-ingredients-by-id';
import MadeWithAssets from './MadeWithAssets';
import ReferenceSection, {
  REFERENCE_SECTION_ACTION_CLASS,
} from './ReferenceSection';

/**
 * A character, location, style or prop in the side panel: who or what it is,
 * its reference images, and for a character the assets made with it.
 */
export default function ReferenceDetails({
  availability,
  characterId,
  coverIngredientId,
  description,
  handle,
  label,
  onManageAvailability,
  onManageReferences,
  referenceIngredientIds,
}: ReferenceDetailsProps) {
  const translate = useTranslations('common.settings.characters');
  const ingredients = useIngredientsById(
    useMemo(
      () =>
        coverIngredientId
          ? [coverIngredientId, ...referenceIngredientIds]
          : referenceIngredientIds,
      [coverIngredientId, referenceIngredientIds],
    ),
  );

  return (
    <div className="flex flex-col gap-6 p-4" data-testid="reference-details">
      <div className="flex items-center gap-3">
        <IngredientThumbnail
          alt=""
          className="size-12 rounded-full object-cover outline-media"
          ingredient={
            coverIngredientId ? ingredients.get(coverIngredientId) : undefined
          }
          size={48}
        />
        <div className="min-w-0">
          <h2 className="truncate text-base font-semibold text-foreground">
            {label}
          </h2>
          {handle ? (
            <p className="truncate text-sm text-muted-foreground">@{handle}</p>
          ) : null}
        </div>
      </div>
      {description ? (
        <p className="whitespace-pre-wrap text-sm text-muted-foreground">
          {description}
        </p>
      ) : null}
      <ReferenceSection
        action={
          onManageReferences ? (
            <Button
              ariaLabel={translate('references.manageFor', { name: label })}
              className={REFERENCE_SECTION_ACTION_CLASS}
              label={translate('references.manageShort')}
              onClick={onManageReferences}
              variant={ButtonVariant.UNSTYLED}
              withWrapper={false}
            />
          ) : null
        }
        title={translate('references.column')}
      >
        {referenceIngredientIds.length === 0 && !onManageReferences ? (
          <p className="text-sm text-muted-foreground">
            {translate('references.empty')}
          </p>
        ) : (
          <ul className="flex flex-wrap gap-2">
            {referenceIngredientIds.map((ingredientId, index) => (
              <li key={ingredientId}>
                <IngredientThumbnail
                  alt={translate('references.imageAlt', {
                    name: label,
                    position: index + 1,
                  })}
                  className="size-16 rounded-md object-cover outline-media"
                  ingredient={ingredients.get(ingredientId)}
                  size={64}
                  title={
                    index === 0 ? translate('references.primary') : undefined
                  }
                />
              </li>
            ))}
            {onManageReferences ? (
              <li>
                <Button
                  ariaLabel={translate('references.addFor', { name: label })}
                  className="flex size-16 items-center justify-center rounded-md border border-dashed border-border text-muted-foreground hover:bg-hover hover:text-foreground focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring"
                  onClick={onManageReferences}
                  tooltip={translate('references.addFor', { name: label })}
                  variant={ButtonVariant.UNSTYLED}
                  withWrapper={false}
                >
                  <Plus aria-hidden="true" className="size-4" />
                </Button>
              </li>
            ) : null}
          </ul>
        )}
      </ReferenceSection>
      {characterId ? (
        <MadeWithAssets characterId={characterId} label={label} />
      ) : null}
      {availability ? (
        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 border-t border-border pt-4 text-sm">
          <span className="font-medium text-foreground">
            {translate('availability.column')}
          </span>
          {onManageAvailability ? (
            <Button
              ariaLabel={translate('availability.manageFor', { name: label })}
              className={REFERENCE_SECTION_ACTION_CLASS}
              onClick={onManageAvailability}
              variant={ButtonVariant.UNSTYLED}
              withWrapper={false}
            >
              {availability}
            </Button>
          ) : (
            <span className="text-muted-foreground">{availability}</span>
          )}
        </div>
      ) : null}
    </div>
  );
}
