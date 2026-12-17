'use client';

import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import type { PostingSetPickerProps } from '@genfeedai/props/publisher/posting-set-picker.props';
import { Button } from '@ui/primitives/button';
import { InlineMessage } from '@ui/primitives/inline-message';
import { Input } from '@ui/primitives/input';
import { InputGroup, InputGroupInput } from '@ui/primitives/input-group';
import {
  EMPTY_SELECT_ITEM_VALUE,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@ui/primitives/select';
import { Skeleton } from '@ui/primitives/skeleton';
import { BookmarkPlus, Check, X } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { type ReactElement, useState } from 'react';

export default function PostingSetPicker({
  canSave,
  children,
  isDisabled = false,
  isLoading = false,
  variant = 'select',
  saveLabel: controlledSaveLabel,
  onSaveLabelChange,
  saveOptions,
  expandError,
  isExpanding = false,
  isSaving = false,
  onSaveCurrent,
  onSelectSet,
  saveError,
  selectedSetId,
  sets,
}: PostingSetPickerProps): ReactElement {
  const translate = useTranslations('agent.postingSets');
  const [localSaveLabel, setLocalSaveLabel] = useState('');
  const [isSavingMode, setIsSavingMode] = useState(false);
  const saveLabel = controlledSaveLabel ?? localSaveLabel;
  const setSaveLabel = onSaveLabelChange ?? setLocalSaveLabel;
  const handleSave = () => {
    const trimmed = saveLabel.trim();
    if (!trimmed) return;
    onSaveCurrent(trimmed);
    if (controlledSaveLabel === undefined) setLocalSaveLabel('');
    setIsSavingMode(false);
  };

  if (variant === 'cards') {
    return (
      <div className="flex flex-col gap-3">
        <p className="gen-label">{translate('label')}</p>
        {isLoading ? (
          <div
            aria-label={translate('loading')}
            className="flex flex-col gap-2"
            role="status"
          >
            <Skeleton className="rounded-lg" height={56} width="100%" />
            <Skeleton className="rounded-lg" height={56} width="100%" />
          </div>
        ) : sets.length === 0 ? (
          <p className="text-sm text-muted-foreground">{translate('empty')}</p>
        ) : (
          <div className="flex flex-col gap-2">
            {sets.map((postingSet) => (
              <div
                key={postingSet.id}
                className="gen-glass flex items-center justify-between gap-3 rounded-lg p-3"
              >
                <div className="flex min-w-0 flex-col gap-1">
                  <span className="truncate text-sm font-medium">
                    {postingSet.label}
                  </span>
                  <span className="text-xs text-muted-foreground">
                    {translate('targetCount', {
                      count: postingSet.targets.length,
                    })}
                  </span>
                </div>
                <Button
                  isDisabled={isDisabled || isExpanding}
                  isLoading={isExpanding && selectedSetId === postingSet.id}
                  label={
                    selectedSetId === postingSet.id
                      ? translate('selected')
                      : translate('useSet')
                  }
                  size={ButtonSize.SM}
                  variant={
                    selectedSetId === postingSet.id
                      ? ButtonVariant.DEFAULT
                      : ButtonVariant.SECONDARY
                  }
                  onClick={() => onSelectSet(postingSet.id)}
                />
              </div>
            ))}
          </div>
        )}
        {expandError ? (
          <InlineMessage size="xs" tone="error">
            {expandError}
          </InlineMessage>
        ) : null}
        {children}
        <div className="flex flex-col gap-2">
          <p className="gen-label-sm text-muted-foreground">
            {translate('saveSelection')}
          </p>
          <Input
            aria-label={translate('labelAria')}
            isDisabled={isDisabled || isSaving}
            placeholder={translate('labelPlaceholder')}
            value={saveLabel}
            onChange={(event) => setSaveLabel(event.target.value)}
          />
          {saveOptions}
          <Button
            isDisabled={
              isDisabled ||
              isSaving ||
              saveLabel.trim().length === 0 ||
              !canSave
            }
            isLoading={isSaving}
            label={translate('saveSelection')}
            variant={ButtonVariant.SECONDARY}
            onClick={handleSave}
          />
        </div>
        {saveError ? (
          <InlineMessage size="xs" tone="error">
            {saveError}
          </InlineMessage>
        ) : null}
      </div>
    );
  }

  return (
    <div className="space-y-1.5">
      <span className="block text-2xs font-medium uppercase tracking-label text-muted-foreground">
        {translate('label')}
      </span>
      <InputGroup className="h-9 items-center pr-1 focus-within:border-ring focus-within:ring-1 focus-within:ring-ring [&>*+*]:border-l-0">
        {isSavingMode ? (
          <>
            <InputGroupInput
              aria-label={translate('saveLabel')}
              autoFocus
              className="px-3"
              id="posting-set-save-label"
              name="posting-set-save-label"
              onChange={(event) => setSaveLabel(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter') {
                  event.preventDefault();
                  if (canSave && saveLabel.trim().length > 0 && !isSaving) {
                    handleSave();
                  }
                } else if (event.key === 'Escape') {
                  event.preventDefault();
                  setIsSavingMode(false);
                }
              }}
              placeholder={translate('savePlaceholder')}
              value={saveLabel}
            />
            <Button
              type="button"
              ariaLabel={isSaving ? translate('saving') : translate('save')}
              tooltip={isSaving ? translate('saving') : translate('save')}
              icon={<Check aria-hidden="true" className="size-3.5" />}
              isDisabled={!canSave || saveLabel.trim().length === 0 || isSaving}
              isLoading={isSaving}
              onClick={handleSave}
              size={ButtonSize.ICON}
              variant={ButtonVariant.DEFAULT}
              withWrapper={false}
              className="size-7 shrink-0"
            />
            <Button
              type="button"
              ariaLabel={translate('cancel')}
              tooltip={translate('cancel')}
              icon={<X aria-hidden="true" className="size-3.5" />}
              isDisabled={isSaving}
              onClick={() => setIsSavingMode(false)}
              size={ButtonSize.ICON}
              variant={ButtonVariant.GHOST}
              withWrapper={false}
              className="ml-0.5 size-7 shrink-0"
            />
          </>
        ) : (
          <>
            <div className="min-w-0 flex-1">
              <Select
                value={selectedSetId ?? ''}
                onValueChange={(value) => {
                  if (value) {
                    onSelectSet(value);
                  }
                }}
              >
                <SelectTrigger
                  aria-label={translate('selectAria')}
                  className="h-full border-0 bg-transparent shadow-none focus-visible:ring-0"
                >
                  <SelectValue placeholder={translate('placeholder')} />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={EMPTY_SELECT_ITEM_VALUE}>
                    {translate('none')}
                  </SelectItem>
                  {sets.map((postingSet) => (
                    <SelectItem
                      className="normal-case"
                      key={postingSet.id}
                      value={postingSet.id}
                    >
                      {postingSet.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <Button
              type="button"
              ariaLabel={translate('saveLabel')}
              tooltip={translate('saveLabel')}
              icon={<BookmarkPlus aria-hidden="true" className="size-3.5" />}
              isDisabled={!canSave || isSaving}
              isLoading={isSaving}
              onClick={() => setIsSavingMode(true)}
              size={ButtonSize.ICON}
              variant={ButtonVariant.DEFAULT}
              withWrapper={false}
              className="size-7 shrink-0"
            />
          </>
        )}
      </InputGroup>
      {isExpanding ? (
        <p className="text-xs text-muted-foreground">
          {translate('expanding')}
        </p>
      ) : null}
      {expandError ? (
        <InlineMessage size="xs" tone="error">
          {expandError}
        </InlineMessage>
      ) : null}
      {saveError ? (
        <InlineMessage size="xs" tone="error">
          {saveError}
        </InlineMessage>
      ) : null}
    </div>
  );
}
