'use client';

import { useGalleryModal } from '@genfeedai/contexts/providers/global-modals/global-modals.hooks';
import {
  ButtonSize,
  ButtonVariant,
  IngredientCategory,
  IngredientStatus,
  isPersonaHandle,
  LibraryElementType,
  normalizePersonaHandle,
} from '@genfeedai/contracts';
import {
  MAX_CHARACTER_REFERENCES,
  MAX_LIBRARY_ELEMENT_DESCRIPTION_LENGTH,
} from '@genfeedai/contracts/constants';
import { ListRow, ListRowFrame } from '@ui/lists/list-row/ListRow';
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
import { InlineMessage } from '@ui/primitives/inline-message';
import { Input } from '@ui/primitives/input';
import { SegmentedControl } from '@ui/primitives/segmented-control';
import { Textarea } from '@ui/primitives/textarea';
import { ArrowDown, ArrowUp, ImagePlus, Trash2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import IngredientThumbnail from '@/components/ingredients/ingredient-thumbnail/IngredientThumbnail';
import { useIngredientsById } from '@/hooks/media/use-ingredients-by-id';
import type { ElementDialogProps } from '@/props/characters/library-elements.props';

/** People type the handle the way they mention it, with the @. */
const LEADING_AT = /^\s*@/;

const ELEMENT_TYPES = [
  LibraryElementType.LOCATION,
  LibraryElementType.STYLE,
  LibraryElementType.PROP,
] as const;

/** Creates a location, style or prop, or edits one: name, @handle, text and files. */
export default function ElementDialog({
  element,
  isBusy,
  onClose,
  onCreate,
  onUpdate,
  sourceIngredientId,
}: ElementDialogProps) {
  const translate = useTranslations('pages.library.references.elements');
  const { openGallery } = useGalleryModal();
  const [type, setType] = useState<LibraryElementType>(
    element && element.kind !== 'CHARACTER'
      ? LibraryElementType[element.kind]
      : LibraryElementType.LOCATION,
  );
  const [label, setLabel] = useState(element?.label ?? '');
  const [handle, setHandle] = useState(element?.handle ?? '');
  const [description, setDescription] = useState(element?.description ?? '');
  const [fileIds, setFileIds] = useState<string[]>(
    element?.referenceIngredientIds ??
      (sourceIngredientId ? [sourceIngredientId] : []),
  );
  const [isSubmitted, setIsSubmitted] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const files = useIngredientsById(fileIds);
  const normalizedHandle = normalizePersonaHandle(
    handle.replace(LEADING_AT, ''),
  );
  const isHandleValid =
    normalizedHandle !== null && isPersonaHandle(normalizedHandle);
  // Taken out of the files, the image is no longer what the element is made from.
  const source =
    sourceIngredientId && fileIds.includes(sourceIngredientId)
      ? sourceIngredientId
      : undefined;
  const sourceStatus = source ? files.get(source)?.status : undefined;
  const isSourceRefused =
    sourceStatus !== undefined && sourceStatus !== IngredientStatus.VALIDATED;
  const isFull = fileIds.length >= MAX_CHARACTER_REFERENCES;

  const move = (index: number, direction: -1 | 1) => {
    const target = index + direction;
    const next = [...fileIds];
    const [moved] = next.splice(index, 1);
    if (moved === undefined || target < 0 || target >= fileIds.length) {
      return;
    }
    next.splice(target, 0, moved);
    setFileIds(next);
  };

  const addFiles = () => {
    openGallery({
      category: IngredientCategory.IMAGE,
      maxSelectableItems: MAX_CHARACTER_REFERENCES - fileIds.length,
      onSelect: (items) => {
        const added = items
          .filter((item) => !item.isDeleted && !fileIds.includes(item.id))
          .map((item) => item.id);
        setFileIds((current) =>
          [...current, ...added].slice(0, MAX_CHARACTER_REFERENCES),
        );
      },
      title: translate('files.galleryTitle'),
    });
  };

  const submit = async () => {
    setIsSubmitted(true);
    if (
      isSourceRefused ||
      !label.trim() ||
      !isHandleValid ||
      normalizedHandle === null
    ) {
      return;
    }
    const fields = {
      description: description.trim(),
      handle: normalizedHandle,
      label: label.trim(),
      referenceIngredientIds: fileIds,
    };
    setIsSaving(true);
    const isSaved = element
      ? await onUpdate(element.id, fields)
      : await onCreate({ ...fields, sourceIngredientId: source, type });
    setIsSaving(false);
    if (isSaved) {
      onClose();
    }
  };

  return (
    <Dialog
      onOpenChange={(isOpen) => {
        if (!isOpen && !isSaving) {
          onClose();
        }
      }}
      open
    >
      <DialogContent aria-describedby={undefined}>
        <DialogHeader>
          <DialogTitle>
            {element ? translate('edit.title') : translate('create.title')}
          </DialogTitle>
          <DialogDescription>
            {translate('create.description')}
          </DialogDescription>
        </DialogHeader>

        <DialogBody className="flex flex-col gap-4">
          {isSourceRefused ? (
            <InlineMessage tone="error">
              {translate('errors.sourceNotValidated')}
            </InlineMessage>
          ) : null}
          {element ? null : (
            <Field label={translate('fields.type')}>
              <SegmentedControl
                ariaLabel={translate('fields.type')}
                onValueChange={setType}
                options={ELEMENT_TYPES.map((option) => ({
                  label: translate(`kinds.${option}`),
                  value: option,
                }))}
                value={type}
              />
            </Field>
          )}
          <Field
            error={
              isSubmitted && !label.trim()
                ? translate('errors.missingName')
                : undefined
            }
            label={translate('fields.name')}
          >
            <Input
              onChange={(event) => setLabel(event.target.value)}
              placeholder={translate('fields.namePlaceholder')}
              value={label}
            />
          </Field>
          <Field
            error={
              isSubmitted && !isHandleValid
                ? translate('errors.invalidHandle')
                : undefined
            }
            helpText={translate('fields.handleHelp')}
            label={translate('fields.handle')}
          >
            <Input
              onChange={(event) => setHandle(event.target.value)}
              placeholder={translate('fields.handlePlaceholder')}
              value={handle}
            />
          </Field>
          <Field label={translate('fields.description')}>
            <Textarea
              maxLength={MAX_LIBRARY_ELEMENT_DESCRIPTION_LENGTH}
              onChange={(event) => setDescription(event.target.value)}
              placeholder={translate('fields.descriptionPlaceholder')}
              rows={3}
              value={description}
            />
          </Field>

          <Field
            helpText={
              isFull
                ? translate('files.limit', { max: MAX_CHARACTER_REFERENCES })
                : translate('files.count', {
                    count: fileIds.length,
                    max: MAX_CHARACTER_REFERENCES,
                  })
            }
            label={translate('files.title')}
          >
            <ol className="flex flex-col gap-2">
              {fileIds.map((ingredientId, index) => {
                const position = index + 1;
                return (
                  <li key={ingredientId}>
                    <ListRowFrame data-testid={`element-reference-${position}`}>
                      <ListRow
                        density="compact"
                        leading={
                          <IngredientThumbnail
                            alt={translate('files.imageAlt', {
                              name: label || translate('create.title'),
                              position,
                            })}
                            className="size-10 rounded object-cover outline-media"
                            ingredient={files.get(ingredientId)}
                            size={40}
                          />
                        }
                        meta={
                          index === 0 ? (
                            <Badge>{translate('files.cover')}</Badge>
                          ) : undefined
                        }
                        title={position}
                        trailing={
                          <div className="flex items-center gap-1">
                            <Button
                              ariaLabel={translate('files.moveUp', {
                                position,
                              })}
                              icon={<ArrowUp className="size-4" />}
                              isDisabled={index === 0}
                              onClick={() => move(index, -1)}
                              size={ButtonSize.ICON}
                              variant={ButtonVariant.GHOST}
                              withWrapper={false}
                            />
                            <Button
                              ariaLabel={translate('files.moveDown', {
                                position,
                              })}
                              icon={<ArrowDown className="size-4" />}
                              isDisabled={index === fileIds.length - 1}
                              onClick={() => move(index, 1)}
                              size={ButtonSize.ICON}
                              variant={ButtonVariant.GHOST}
                              withWrapper={false}
                            />
                            <Button
                              ariaLabel={translate('files.remove', {
                                position,
                              })}
                              icon={<Trash2 className="size-4" />}
                              onClick={() =>
                                setFileIds((current) =>
                                  current.filter((id) => id !== ingredientId),
                                )
                              }
                              size={ButtonSize.ICON}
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
        </DialogBody>

        <DialogFooter>
          <Button
            isDisabled={isFull || isBusy}
            onClick={addFiles}
            variant={ButtonVariant.SECONDARY}
            withWrapper={false}
          >
            <ImagePlus /> {translate('files.add')}
          </Button>
          <Button
            isDisabled={isBusy || isSourceRefused}
            isLoading={isBusy}
            label={element ? translate('edit.save') : translate('create.save')}
            onClick={() => {
              void submit();
            }}
            variant={ButtonVariant.DEFAULT}
            withWrapper={false}
          />
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
