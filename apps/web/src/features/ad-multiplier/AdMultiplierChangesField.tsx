'use client';

import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import { Button } from '@ui/primitives/button';
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@ui/primitives/collapsible';
import { Input } from '@ui/primitives/input';
import { useTranslations } from 'next-intl';
import IngredientThumbnail from '@/components/ingredients/ingredient-thumbnail/IngredientThumbnail';
import { AD_MULTIPLIER_CHANGE_KINDS } from '@/features/ad-multiplier/ad-multiplier.util';
import type { AdMultiplierChangesFieldProps } from '@/features/ad-multiplier/props/ad-multiplier.props';

const MAX_INSTRUCTION_LENGTH = 500;

/** The product, clothing or setting that every version changes. */
export default function AdMultiplierChangesField({
  changes,
  images,
  onChange,
  onOpenLibrary,
}: AdMultiplierChangesFieldProps) {
  const translate = useTranslations('pages.adMultiplier');
  return (
    <Collapsible className="border-t border-border">
      <CollapsibleTrigger>
        <span className="flex flex-1 flex-wrap items-baseline justify-between gap-x-3 pr-2 text-left">
          {translate('changes')}
          <span className="text-xs font-normal text-muted-foreground">
            {translate('changesHint')}
          </span>
        </span>
      </CollapsibleTrigger>
      <CollapsibleContent>
        <div className="flex flex-col gap-3">
          {AD_MULTIPLIER_CHANGE_KINDS.map((kind) => {
            const change = changes[kind];
            const label = translate(`changeKinds.${kind}`);
            return (
              <div className="flex items-center gap-2" key={kind}>
                <div className="min-w-0 flex-1">
                  <Input
                    aria-label={label}
                    maxLength={MAX_INSTRUCTION_LENGTH}
                    onChange={(event) =>
                      onChange({
                        ...changes,
                        [kind]: { ...change, instruction: event.target.value },
                      })
                    }
                    placeholder={translate(`changePlaceholders.${kind}`)}
                    value={change?.instruction ?? ''}
                  />
                </div>
                {change?.imageId ? (
                  <>
                    <IngredientThumbnail
                      alt=""
                      className="size-9 rounded-md object-cover"
                      ingredient={images.get(change.imageId)}
                      size={36}
                    />
                    <Button
                      ariaLabel={translate('removePictureOf', { label })}
                      label={translate('removePicture')}
                      onClick={() =>
                        onChange({
                          ...changes,
                          [kind]: { instruction: change.instruction },
                        })
                      }
                      size={ButtonSize.SM}
                      variant={ButtonVariant.GHOST}
                    />
                  </>
                ) : (
                  <Button
                    ariaLabel={translate('addPictureOf', { label })}
                    label={translate('addPicture')}
                    onClick={() => onOpenLibrary(kind)}
                    size={ButtonSize.SM}
                    variant={ButtonVariant.SECONDARY}
                  />
                )}
              </div>
            );
          })}
        </div>
      </CollapsibleContent>
    </Collapsible>
  );
}
