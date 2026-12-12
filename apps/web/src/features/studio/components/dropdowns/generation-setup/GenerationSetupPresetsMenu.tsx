'use client';

import { ButtonSize, ButtonVariant, ModalEnum } from '@genfeedai/contracts';
import { openModal } from '@genfeedai/helpers/ui/modal/modal.helper';
import { Button } from '@ui/primitives/button';
import {
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
} from '@ui/primitives/dropdown-menu';
import { InlineMessage } from '@ui/primitives/inline-message';
import { Check, RotateCcw, Trash2, X } from 'lucide-react';
import Image from 'next/image';
import { useTranslations } from 'next-intl';
import GenerationSetupSavePresetRow from '@/features/studio/components/dropdowns/generation-setup/GenerationSetupSavePresetRow';
import type {
  GenerationSetupPresetsMenuBodyProps,
  GenerationSetupSystemPreset,
} from '@/features/studio/props/generation-setup.props';

/**
 * The body of the Presets menu: the built-in presets with their cover and the
 * ratio they set, the saved ones with a delete, then the row that saves the
 * current setup. The header links to the prompt gallery. A preset is a prompt
 * plus the settings it sets; the gallery holds prompts only.
 */
export default function GenerationSetupPresetsMenu({
  isDisabled = false,
  isPresetsLoading,
  onApplyPreset,
  onApplySystemPreset,
  onClearPreset,
  onDeletePreset,
  onDone,
  onResetAll,
  onSavePreset,
  presets,
  systemPresets = [],
  seasonalCollections = [],
  setup,
}: GenerationSetupPresetsMenuBodyProps) {
  const translate = useTranslations('agent.generationSetup');
  const hasPin = Boolean(setup.presetId && onClearPreset);
  const hasBoth = systemPresets.length > 0 && presets.length > 0;

  const renderPreset = (preset: GenerationSetupSystemPreset) => (
    <DropdownMenuItem
      aria-label={translate('applyPreset', { label: preset.label })}
      className="gap-2"
      disabled={isDisabled}
      key={preset.id}
      onSelect={() => onApplySystemPreset?.(preset.id)}
    >
      {preset.coverUrl ? (
        <span className="relative size-8 shrink-0 overflow-hidden rounded-md bg-muted">
          <Image
            alt=""
            className="object-cover"
            fill
            sizes="32px"
            src={preset.coverUrl}
            unoptimized
          />
        </span>
      ) : null}
      <span className="min-w-0 flex-1 truncate">{preset.label}</span>
      {preset.aspectRatio ? (
        <span className="text-xs text-muted-foreground">
          {preset.aspectRatio}
        </span>
      ) : null}
      {setup.presetId === preset.id ? (
        <Check aria-hidden="true" className="size-3.5 shrink-0" />
      ) : null}
    </DropdownMenuItem>
  );

  return (
    <>
      {/* The shared label, inset like the rows (mx-1 px-3) so the title lines up with them. */}
      <div className="flex items-center justify-between gap-2 pr-4">
        <DropdownMenuLabel>{translate('presets')}</DropdownMenuLabel>
        <Button
          label={translate('promptGallery')}
          onClick={() => {
            onDone();
            openModal(ModalEnum.PROMPT_GALLERY);
          }}
          size={ButtonSize.XS}
          textTransform="none"
          variant={ButtonVariant.LINK}
          withWrapper={false}
        />
      </div>
      <DropdownMenuSeparator />
      {hasPin ? (
        <DropdownMenuItem
          className="gap-2"
          disabled={isDisabled}
          onSelect={onClearPreset}
        >
          <X aria-hidden="true" className="size-3.5 shrink-0" />
          {translate('unpinPreset')}
        </DropdownMenuItem>
      ) : null}
      {onResetAll ? (
        <DropdownMenuItem
          className="gap-2"
          disabled={isDisabled}
          onSelect={onResetAll}
        >
          <RotateCcw aria-hidden="true" className="size-3.5 shrink-0" />
          {translate('resetToDefaults')}
        </DropdownMenuItem>
      ) : null}
      {hasPin || onResetAll ? <DropdownMenuSeparator /> : null}
      {isPresetsLoading ? (
        <InlineMessage
          as="span"
          className="block px-4 py-2"
          size="xs"
          tone="muted"
        >
          {translate('loadingPresets')}
        </InlineMessage>
      ) : null}
      {systemPresets.map(renderPreset)}
      {seasonalCollections.map((collection) => (
        <DropdownMenuSub key={collection.id}>
          <DropdownMenuSubTrigger>{collection.label}</DropdownMenuSubTrigger>
          <DropdownMenuSubContent>
            <DropdownMenuLabel>{collection.label}</DropdownMenuLabel>
            <DropdownMenuSeparator />
            {collection.presets.map(renderPreset)}
          </DropdownMenuSubContent>
        </DropdownMenuSub>
      ))}
      {presets.length > 0 ? (
        <>
          {hasBoth ? <DropdownMenuSeparator /> : null}
          {hasBoth ? (
            <DropdownMenuLabel>{translate('savedPresets')}</DropdownMenuLabel>
          ) : null}
          {presets.map((preset) => (
            <div className="group relative" key={preset.id}>
              <DropdownMenuItem
                aria-label={translate('applyPreset', { label: preset.label })}
                className="gap-2 pr-9"
                disabled={isDisabled || isPresetsLoading}
                onSelect={() => onApplyPreset(preset)}
              >
                <span className="min-w-0 flex-1 truncate">{preset.label}</span>
                {setup.presetId === preset.id ? (
                  <Check aria-hidden="true" className="size-3.5 shrink-0" />
                ) : null}
              </DropdownMenuItem>
              {onDeletePreset ? (
                <Button
                  ariaLabel={translate('deletePreset', { label: preset.label })}
                  className="absolute right-2 top-1/2 -translate-y-1/2"
                  icon={<Trash2 className="size-3.5" />}
                  isDisabled={isDisabled || isPresetsLoading}
                  onClick={(event) => {
                    event.stopPropagation();
                    onDeletePreset(preset.id);
                  }}
                  size={ButtonSize.MICRO}
                  variant={ButtonVariant.GHOST}
                  withWrapper={false}
                />
              ) : null}
            </div>
          ))}
        </>
      ) : null}
      {/* Typing a name must not reach the menu's typeahead. */}
      <div className="px-2 pb-1" onKeyDown={(event) => event.stopPropagation()}>
        <GenerationSetupSavePresetRow
          isDisabled={isDisabled || isPresetsLoading}
          onSavePreset={(label) => {
            onSavePreset(label);
            onDone();
          }}
        />
      </div>
    </>
  );
}
