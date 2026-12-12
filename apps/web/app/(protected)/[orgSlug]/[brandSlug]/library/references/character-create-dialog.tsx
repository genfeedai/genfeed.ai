'use client';

import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import { Button } from '@ui/primitives/button';
import { Checkbox } from '@ui/primitives/checkbox';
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
import { Input } from '@ui/primitives/input';
import { Textarea } from '@ui/primitives/textarea';
import { useTranslations } from 'next-intl';
import { useMemo } from 'react';
import IngredientThumbnail from '@/components/ingredients/ingredient-thumbnail/IngredientThumbnail';
import { useIngredientsById } from '@/hooks/media/use-ingredients-by-id';
import type { CharacterCreateDialogProps } from '@/props/characters/characters-page.props';

import CharacterAvailabilityFields from './character-availability-fields';

export default function CharacterCreateDialog({
  approve,
  brandId,
  brands,
  canManageSharing,
  candidate,
  create,
  discardCandidate,
  approveCandidate,
  createCharacter,
  generateSheet,
  isCreating,
  isGenerating,
  isOpen,
  onOpenChange,
  step,
}: CharacterCreateDialogProps) {
  const translate = useTranslations('common.settings.characters');
  const candidateIngredients = useIngredientsById(
    useMemo(() => (candidate ? [candidate.id] : []), [candidate]),
  );
  const candidateIngredient = candidate
    ? candidateIngredients.get(candidate.id)
    : undefined;

  return (
    <Dialog open={isOpen} onOpenChange={onOpenChange}>
      <DialogContent aria-describedby={undefined}>
        <DialogHeader>
          <DialogTitle>{translate('create.title')}</DialogTitle>
          <DialogDescription>
            {translate('create.description')}
          </DialogDescription>
        </DialogHeader>

        <DialogBody className="flex flex-col gap-4">
          {step === 'describe' || step === 'candidate' ? (
            <div className="flex flex-col gap-3">
              <Field label={translate('fields.description')}>
                <Textarea
                  data-testid="character-description"
                  isDisabled={isGenerating || step === 'candidate'}
                  onChange={(event) =>
                    create.setDescription(event.target.value)
                  }
                  placeholder={translate('fields.descriptionPlaceholder')}
                  value={create.description}
                />
              </Field>
              <Checkbox
                isChecked={create.isNonHumanoid}
                isDisabled={isGenerating || step === 'candidate'}
                label={translate('fields.nonHumanoid')}
                name="character-non-humanoid"
                onCheckedChange={(checked) =>
                  create.setIsNonHumanoid(checked === true)
                }
              />
              <Field label={translate('fields.seed')}>
                <Input
                  data-testid="character-seed"
                  isDisabled={isGenerating || step === 'candidate'}
                  onChange={(event) => create.setSeed(event.target.value)}
                  value={create.seed}
                />
              </Field>
            </div>
          ) : null}

          {step === 'candidate' && candidate ? (
            <div className="flex flex-col gap-3">
              <IngredientThumbnail
                alt={translate('candidate.alt')}
                className="w-full rounded object-cover outline-media"
                ingredient={candidateIngredient}
                size={512}
                testId="candidate-image"
              />
            </div>
          ) : null}

          {step === 'approve' && candidate ? (
            <div className="flex flex-col gap-3">
              <IngredientThumbnail
                alt={translate('candidate.alt')}
                className="w-full rounded object-cover outline-media"
                ingredient={candidateIngredient}
                size={512}
              />
              <Field label={translate('fields.name')}>
                <Input
                  data-testid="character-name"
                  onChange={(event) => approve.setLabel(event.target.value)}
                  placeholder={translate('fields.namePlaceholder')}
                  value={approve.label}
                />
              </Field>
              <Field label={translate('fields.handle')}>
                <Input
                  data-testid="character-handle"
                  onChange={(event) => approve.setHandle(event.target.value)}
                  placeholder={translate('fields.handlePlaceholder')}
                  value={approve.handle}
                />
              </Field>
              {canManageSharing ? (
                <CharacterAvailabilityFields
                  brands={brands}
                  draft={approve.availability}
                  isDisabled={isCreating}
                  onChange={approve.setAvailability}
                  owningBrandId={brandId}
                />
              ) : null}
            </div>
          ) : null}
        </DialogBody>

        {step === 'describe' ? (
          <DialogFooter>
            <Button
              data-testid="generate-sheet"
              isDisabled={
                isGenerating || create.description.trim().length === 0
              }
              isLoading={isGenerating}
              label={
                isGenerating
                  ? translate('actions.generating')
                  : translate('actions.generate')
              }
              onClick={() => {
                void generateSheet();
              }}
              size={ButtonSize.DEFAULT}
              variant={ButtonVariant.DEFAULT}
            />
          </DialogFooter>
        ) : null}

        {step === 'candidate' && candidate ? (
          <DialogFooter>
            <Button
              data-testid="regenerate-sheet"
              isDisabled={isGenerating}
              isLoading={isGenerating}
              label={translate('actions.regenerate')}
              onClick={() => {
                void generateSheet();
              }}
              variant={ButtonVariant.SECONDARY}
            />
            <Button
              data-testid="discard-sheet"
              isDisabled={isGenerating}
              label={translate('actions.discard')}
              onClick={discardCandidate}
              variant={ButtonVariant.GHOST}
            />
            <Button
              data-testid="approve-sheet"
              isDisabled={isGenerating}
              label={translate('actions.approve')}
              onClick={approveCandidate}
              variant={ButtonVariant.DEFAULT}
            />
          </DialogFooter>
        ) : null}

        {step === 'approve' && candidate ? (
          <DialogFooter>
            <Button
              data-testid="discard-sheet"
              isDisabled={isCreating}
              label={translate('actions.discard')}
              onClick={discardCandidate}
              variant={ButtonVariant.GHOST}
            />
            <Button
              data-testid="create-character"
              isDisabled={isCreating}
              isLoading={isCreating}
              label={
                isCreating
                  ? translate('actions.creating')
                  : translate('actions.save')
              }
              onClick={() => {
                void createCharacter();
              }}
              variant={ButtonVariant.DEFAULT}
            />
          </DialogFooter>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
