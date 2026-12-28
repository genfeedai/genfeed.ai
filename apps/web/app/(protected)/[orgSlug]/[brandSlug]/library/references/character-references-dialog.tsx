'use client';

import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import { MAX_CHARACTER_REFERENCES } from '@genfeedai/contracts/constants';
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
import {
  ArrowLeft,
  ArrowRight,
  Images,
  Plus,
  Trash2,
  Upload,
} from 'lucide-react';
import { useTranslations } from 'next-intl';
import IngredientThumbnail from '@/components/ingredients/ingredient-thumbnail/IngredientThumbnail';
import { useIngredientsById } from '@/hooks/media/use-ingredients-by-id';
import type { CharacterReferencesDialogProps } from '@/props/characters/characters-page.props';

import { CHARACTER_DIALOG_ACTION_CLASS_NAME } from './character-dialog-action';
import { useCharacterReferences } from './use-character-references';

export default function CharacterReferencesDialog({
  character,
  onChanged,
  onClose,
}: CharacterReferencesDialogProps) {
  const translate = useTranslations('common.settings.characters');
  const { add, isBusy, isFull, move, referenceIds, remove, upload } =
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
          <ol className="grid grid-cols-3 gap-2.5 sm:grid-cols-4">
            {referenceIds.map((ingredientId, index) => {
              const position = index + 1;
              return (
                <li
                  className="relative aspect-4/5 overflow-hidden rounded-md bg-muted outline-media"
                  data-testid={`character-reference-${position}`}
                  key={ingredientId}
                >
                  <IngredientThumbnail
                    alt={translate('references.imageAlt', {
                      name: character.label,
                      position,
                    })}
                    className="object-cover"
                    ingredient={ingredients.get(ingredientId)}
                    sizes="160px"
                  />
                  {index === 0 ? (
                    <span className="absolute top-1.5 left-1.5 flex">
                      <Badge isSolid>{translate('references.primary')}</Badge>
                    </span>
                  ) : null}
                  <div className="absolute inset-x-0 bottom-0 flex justify-center gap-1 p-1">
                    <Button
                      ariaLabel={translate('references.moveUp', { position })}
                      icon={<ArrowLeft className="size-4" />}
                      isDisabled={isBusy || index === 0}
                      onClick={() => void move(index, -1)}
                      size={ButtonSize.MICRO}
                      tooltip={translate('references.moveUp', { position })}
                      variant={ButtonVariant.OVERLAY}
                      withWrapper={false}
                    />
                    <Button
                      ariaLabel={translate('references.moveDown', { position })}
                      icon={<ArrowRight className="size-4" />}
                      isDisabled={isBusy || index === referenceIds.length - 1}
                      onClick={() => void move(index, 1)}
                      size={ButtonSize.MICRO}
                      tooltip={translate('references.moveDown', { position })}
                      variant={ButtonVariant.OVERLAY}
                      withWrapper={false}
                    />
                    <Button
                      ariaLabel={translate('references.remove', { position })}
                      icon={<Trash2 className="size-4" />}
                      isDisabled={isBusy || referenceIds.length <= 1}
                      onClick={() => void remove(ingredientId)}
                      size={ButtonSize.MICRO}
                      tooltip={
                        referenceIds.length <= 1
                          ? translate('references.removeLast')
                          : translate('references.remove', { position })
                      }
                      variant={ButtonVariant.OVERLAY}
                      withWrapper={false}
                    />
                  </div>
                </li>
              );
            })}
            {isFull ? null : (
              <li className="aspect-4/5">
                <Button
                  className="size-full flex-col border-dashed text-xs"
                  isDisabled={isBusy}
                  onClick={add}
                  variant={ButtonVariant.SECONDARY}
                  withWrapper={false}
                >
                  <Plus /> {translate('references.addPictures')}
                </Button>
              </li>
            )}
          </ol>
          <p className="text-xs text-muted-foreground">
            {translate('references.count', {
              count: referenceIds.length,
              max: MAX_CHARACTER_REFERENCES,
            })}
          </p>

          {isFull ? (
            <Alert size="sm" variant="warning">
              {translate('references.limit', { max: MAX_CHARACTER_REFERENCES })}
            </Alert>
          ) : null}
        </DialogBody>

        <DialogFooter>
          <Button
            className={CHARACTER_DIALOG_ACTION_CLASS_NAME}
            isDisabled={isBusy || isFull}
            onClick={upload}
            variant={ButtonVariant.SECONDARY}
            withWrapper={false}
          >
            <Upload /> {translate('references.upload')}
          </Button>
          <Button
            className={CHARACTER_DIALOG_ACTION_CLASS_NAME}
            isDisabled={isBusy || isFull}
            onClick={add}
            variant={ButtonVariant.DEFAULT}
            withWrapper={false}
          >
            <Images /> {translate('references.add')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
