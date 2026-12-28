'use client';

import { ButtonVariant } from '@genfeedai/contracts';
import type { CharacterMergePreview } from '@genfeedai/contracts/interfaces';
import { ErrorHandler } from '@genfeedai/utils/error/error-handler.util';
import { Alert } from '@ui/primitives/alert';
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
import { Label } from '@ui/primitives/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@ui/primitives/select';
import { Merge } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { useMemo } from 'react';
import IngredientThumbnail from '@/components/ingredients/ingredient-thumbnail/IngredientThumbnail';
import { useIngredientsById } from '@/hooks/media/use-ingredients-by-id';
import type { CharacterMergeDialogProps } from '@/props/characters/characters-page.props';

import { CHARACTER_DIALOG_ACTION_CLASS_NAME } from './character-dialog-action';
import { useCharacterMerge } from './use-character-merge';

/** The person picks which character stays; nothing is suggested. */
export default function CharacterMergeDialog({
  canMergeInto,
  character,
  isOrganizationScope,
  onClose,
  onMerged,
}: CharacterMergeDialogProps) {
  const translate = useTranslations('common.settings.characters.merge');
  const locale = useLocale();
  const {
    choose,
    error,
    isLoadingTargets,
    isMerging,
    kept,
    merge,
    preview,
    targets,
  } = useCharacterMerge({
    canMergeInto,
    character,
    isOrganizationScope,
    onMerged,
  });
  const pictureIds = useMemo(
    () => preview?.referenceIngredientIds ?? [],
    [preview],
  );
  const ingredients = useIngredientsById(pictureIds);
  // An owner or admin merges a character that brands out of reach use too.
  const canMerge = Boolean(preview && !preview.usage.isUsedInOtherBrands);

  const describe = (merged: CharacterMergePreview, name: string): string[] => {
    const { addedBrandNames, organizationNamesGainingPictures, usage } = merged;
    return [
      translate('moves', {
        media: usage.mediaCount,
        name,
        posts: usage.postCount,
      }),
      ...(character.handle
        ? [translate('handle', { handle: character.handle, name })]
        : []),
      ...(merged.leftOutIngredientIds.length > 0
        ? [translate('leftOut', { count: merged.leftOutIngredientIds.length })]
        : []),
      ...(addedBrandNames === null
        ? [translate('allBrands', { name })]
        : addedBrandNames.length > 0
          ? [
              translate('addedBrands', {
                brands: addedBrandNames.join(', '),
                name,
              }),
            ]
          : []),
      ...(organizationNamesGainingPictures.length > 0
        ? [
            translate('gainingOrganizations', {
              organizations: new Intl.ListFormat(locale).format(
                organizationNamesGainingPictures,
              ),
            }),
          ]
        : []),
      ...(merged.isVoiceMoving ? [translate('voice', { name })] : []),
      ...(merged.isAutopilotStopping
        ? [translate('autopilot', { duplicate: character.label })]
        : []),
    ];
  };

  return (
    <Dialog
      onOpenChange={(isOpen) => {
        if (!isOpen && !isMerging) {
          onClose();
        }
      }}
      open
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{translate('title')}</DialogTitle>
          <DialogDescription>
            {translate('description', { name: character.label })}
          </DialogDescription>
        </DialogHeader>

        <DialogBody className="flex flex-col gap-4">
          <div className="flex flex-col gap-2">
            <Label htmlFor="merge-kept-character">{translate('keep')}</Label>
            <Select
              disabled={isLoadingTargets || isMerging || targets.length === 0}
              onValueChange={choose}
              value={kept?.id ?? ''}
            >
              <SelectTrigger
                className="w-full normal-case"
                id="merge-kept-character"
              >
                <SelectValue placeholder={translate('choose')} />
              </SelectTrigger>
              <SelectContent>
                {targets.map((target) => (
                  <SelectItem
                    className="normal-case"
                    key={target.id}
                    value={target.id}
                  >
                    {target.handle
                      ? `${target.label} (@${target.handle})`
                      : target.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            {!isLoadingTargets && targets.length === 0 && !error ? (
              <p className="text-xs text-muted-foreground">
                {translate('noTargets')}
              </p>
            ) : null}
          </div>

          {error ? (
            <Alert size="sm" variant="destructive">
              {ErrorHandler.extractErrorDetails(error).message}
            </Alert>
          ) : null}

          {preview && !canMerge ? (
            <Alert size="sm" variant="warning">
              {translate('otherBrands', { name: character.label })}
            </Alert>
          ) : null}

          {kept && preview && canMerge ? (
            <>
              <div className="flex flex-col gap-2">
                <p className="text-sm font-medium">{translate('pictures')}</p>
                <div className="flex flex-wrap gap-2">
                  {pictureIds.map((ingredientId, index) => (
                    <IngredientThumbnail
                      alt={translate('pictureAlt', {
                        name: kept.label,
                        position: index + 1,
                      })}
                      className="size-12 rounded object-cover outline-media"
                      ingredient={ingredients.get(ingredientId)}
                      key={ingredientId}
                      size={48}
                    />
                  ))}
                </div>
              </div>
              <ul className="flex list-disc flex-col gap-1 pl-5 text-sm">
                {describe(preview, kept.label).map((line) => (
                  <li key={line}>{line}</li>
                ))}
              </ul>
              <p className="text-sm text-muted-foreground">
                {translate('permanent', { name: character.label })}
              </p>
            </>
          ) : null}
        </DialogBody>

        <DialogFooter>
          <Button
            className={CHARACTER_DIALOG_ACTION_CLASS_NAME}
            isDisabled={isMerging}
            label={translate('cancel')}
            onClick={onClose}
            variant={ButtonVariant.GHOST}
            withWrapper={false}
          />
          <Button
            className={CHARACTER_DIALOG_ACTION_CLASS_NAME}
            icon={<Merge className="size-4" />}
            isDisabled={!canMerge || isMerging}
            isLoading={isMerging}
            label={
              kept
                ? translate('confirmInto', { name: kept.label })
                : translate('confirm')
            }
            onClick={() => void merge()}
            variant={ButtonVariant.DEFAULT}
            withWrapper={false}
          />
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
