'use client';

import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import { MAX_CHARACTER_REFERENCES } from '@genfeedai/contracts/constants';
import { ListRow, ListRowFrame } from '@ui/lists/list-row/ListRow';
import { Alert } from '@ui/primitives/alert';
import { Badge } from '@ui/primitives/badge';
import { Button } from '@ui/primitives/button';
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@ui/primitives/dialog';
import Field from '@ui/primitives/field';
import { ArrowDown, ArrowUp, ImagePlus, Trash2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import IngredientThumbnail from '@/components/ingredients/ingredient-thumbnail/IngredientThumbnail';
import { useIngredientsById } from '@/hooks/media/use-ingredients-by-id';
import type { CharacterReferencesDialogProps } from '@/props/characters/characters-page.props';

import { useCharacterReferences } from './use-character-references';

export default function CharacterReferencesDialog({
  character,
  onChanged,
  onClose,
}: CharacterReferencesDialogProps) {
  const translate = useTranslations('common.settings.characters');
  const { add, isBusy, isFull, move, referenceIds, remove } =
    useCharacterReferences({ character, onChanged });
  const ingredients = useIngredientsById(referenceIds);

  return (
    <Dialog
      open
      onOpenChange={(isOpen) => {
        if (!isOpen) {
          onClose();
        }
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>
            {translate('references.title', { name: character.label })}
          </DialogTitle>
          <DialogDescription>
            {translate('references.description')}
          </DialogDescription>
        </DialogHeader>

        <DialogBody className="flex flex-col gap-4">
          <Field
            helpText={
              isFull
                ? undefined
                : translate('references.count', {
                    count: referenceIds.length,
                    max: MAX_CHARACTER_REFERENCES,
                  })
            }
          >
            <ol className="flex flex-col gap-2">
              {referenceIds.map((ingredientId, index) => {
                const position = index + 1;
                return (
                  <li key={ingredientId}>
                    <ListRowFrame
                      data-testid={`character-reference-${position}`}
                    >
                      <ListRow
                        density="compact"
                        leading={
                          <IngredientThumbnail
                            alt={translate('references.imageAlt', {
                              name: character.label,
                              position,
                            })}
                            className="size-12 rounded object-cover outline-media"
                            ingredient={ingredients.get(ingredientId)}
                            size={48}
                          />
                        }
                        meta={
                          index === 0 ? (
                            <Badge>{translate('references.primary')}</Badge>
                          ) : undefined
                        }
                        title={position}
                        trailing={
                          <div className="flex items-center gap-1">
                            <Button
                              ariaLabel={translate('references.moveUp', {
                                position,
                              })}
                              icon={<ArrowUp className="size-4" />}
                              isDisabled={isBusy || index === 0}
                              onClick={() => void move(index, -1)}
                              size={ButtonSize.ICON}
                              tooltip={translate('references.moveUp', {
                                position,
                              })}
                              variant={ButtonVariant.GHOST}
                              withWrapper={false}
                            />
                            <Button
                              ariaLabel={translate('references.moveDown', {
                                position,
                              })}
                              icon={<ArrowDown className="size-4" />}
                              isDisabled={
                                isBusy || index === referenceIds.length - 1
                              }
                              onClick={() => void move(index, 1)}
                              size={ButtonSize.ICON}
                              tooltip={translate('references.moveDown', {
                                position,
                              })}
                              variant={ButtonVariant.GHOST}
                              withWrapper={false}
                            />
                            <Button
                              ariaLabel={translate('references.remove', {
                                position,
                              })}
                              icon={<Trash2 className="size-4" />}
                              isDisabled={isBusy || referenceIds.length <= 1}
                              onClick={() => void remove(ingredientId)}
                              size={ButtonSize.ICON}
                              tooltip={
                                referenceIds.length <= 1
                                  ? translate('references.removeLast')
                                  : translate('references.remove', { position })
                              }
                              variant={ButtonVariant.GHOST}
                              withWrapper={false}
                            />
                          </div>
                        }
                      />
                    </ListRowFrame>
                  </li>
                );
              })}
            </ol>
          </Field>

          {isFull ? (
            <Alert size="sm" variant="warning">
              {translate('references.limit', { max: MAX_CHARACTER_REFERENCES })}
            </Alert>
          ) : null}
        </DialogBody>

        <DialogFooter>
          <Button
            isDisabled={isBusy || isFull}
            onClick={add}
            variant={ButtonVariant.SECONDARY}
          >
            <ImagePlus /> {translate('references.add')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
