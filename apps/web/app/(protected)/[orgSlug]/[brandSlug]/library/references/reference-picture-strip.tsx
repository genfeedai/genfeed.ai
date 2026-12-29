'use client';

import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import { MAX_CHARACTER_REFERENCES } from '@genfeedai/contracts/constants';
import { Button } from '@ui/primitives/button';
import { Plus } from 'lucide-react';
import { useTranslations } from 'next-intl';
import IngredientThumbnail from '@/components/ingredients/ingredient-thumbnail/IngredientThumbnail';
import type { ReferencePictureStripProps } from '@/props/characters/characters-page.props';

export const VISIBLE_REFERENCE_PICTURES = 4;

/** A reference's pictures in order, with a tile that adds another. */
export default function ReferencePictureStrip({
  reference,
  ingredients,
  onAdd,
}: ReferencePictureStripProps) {
  const translate = useTranslations('common.settings.characters');
  const pictureIds = reference.referenceIngredientIds;
  const hiddenCount = pictureIds.length - VISIBLE_REFERENCE_PICTURES;

  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex flex-wrap items-center gap-2">
        {pictureIds
          .slice(0, VISIBLE_REFERENCE_PICTURES)
          .map((ingredientId, index) => (
            <IngredientThumbnail
              alt={translate('references.imageAlt', {
                name: reference.label,
                position: index + 1,
              })}
              className="size-12 rounded object-cover outline-media"
              ingredient={ingredients.get(ingredientId)}
              key={ingredientId}
              size={48}
              title={index === 0 ? translate('references.primary') : undefined}
            />
          ))}
        {hiddenCount > 0 ? (
          <span className="text-xs text-muted-foreground">
            {translate('references.more', { count: hiddenCount })}
          </span>
        ) : null}
        {onAdd && pictureIds.length < MAX_CHARACTER_REFERENCES ? (
          <Button
            ariaLabel={translate('references.addFor', {
              name: reference.label,
            })}
            className="size-12 shrink-0"
            icon={<Plus className="size-4" />}
            onClick={() => onAdd(reference)}
            size={ButtonSize.ICON}
            tooltip={translate('references.addPictures')}
            variant={ButtonVariant.SECONDARY}
            withWrapper={false}
          />
        ) : null}
      </div>
      <p className="text-xs text-muted-foreground">
        {translate('references.count', {
          count: pictureIds.length,
          max: MAX_CHARACTER_REFERENCES,
        })}
      </p>
    </div>
  );
}
