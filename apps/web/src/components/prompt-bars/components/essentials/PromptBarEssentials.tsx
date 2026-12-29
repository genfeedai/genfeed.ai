'use client';

import {
  ButtonSize,
  ButtonVariant,
  IngredientCategory,
} from '@genfeedai/contracts';
import { SPEECH_TO_TEXT_PRICE_VALUES } from '@genfeedai/contracts/constants';
import { cn } from '@genfeedai/helpers/formatting/cn/cn.util';
import type { PromptBarSuggestionItem } from '@genfeedai/props/prompt-bars/prompt-bar-suggestion-item.props';
import { Button } from '@ui/primitives/button';
import { OptionSelect } from '@ui/primitives/option-select';
import PromptBarSuggestions from '@ui/prompt-bars/components/suggestions/PromptBarSuggestions';
import PromptBarSendButton from '@ui/prompt-bars/components/toolbar/PromptBarSendButton';
import PromptEditor from '@ui/prompt-editor/PromptEditor';
import {
  ChevronUp,
  Clipboard,
  Clock,
  Mic,
  PanelLeft,
  Square,
} from 'lucide-react';
import { useTranslations } from 'next-intl';
import { memo, useCallback } from 'react';
import PromptBarDivider from '@/components/prompt-bars/components/divider/PromptBarDivider';
import PromptBarFormatControls from '@/components/prompt-bars/components/format-controls/PromptBarFormatControls';
import PromptBarGenerationMeter from '@/components/prompt-bars/components/generation-meter/PromptBarGenerationMeter';
import PromptBarModelControls from '@/components/prompt-bars/components/model-controls/PromptBarModelControls';
import { toOptionSelectOptions } from '@/components/prompt-bars/components/option-select-options';
import PromptBarQualityControls from '@/components/prompt-bars/components/quality-controls/PromptBarQualityControls';
import PromptBarReferenceThumbnail from '@/components/prompt-bars/components/reference-thumbnail/PromptBarReferenceThumbnail';
import { getVoiceTooltip } from '@/components/prompt-bars/components/voice-tooltip';
import type { PromptBarEssentialsProps } from '@/props/prompt-bars/prompt-bar-tiers.props';

type PromptOutputsButtonProps = Pick<
  PromptBarEssentialsProps,
  'form' | 'getMinFromAllModels' | 'getModelMaxOutputs' | 'triggerConfigChange'
> & {
  isDisabledState: boolean;
};

const PromptOutputsButton = memo(function PromptOutputsButton({
  form,
  getMinFromAllModels,
  getModelMaxOutputs,
  isDisabledState,
  triggerConfigChange,
}: PromptOutputsButtonProps) {
  return (
    <Button
      label={`${form.watch('outputs') || 1}x`}
      variant={ButtonVariant.GHOST}
      size={ButtonSize.XS}
      className="tabular-nums"
      tooltip="Number of outputs"
      tooltipPosition="top"
      icon={
        <span className="size-4 flex items-center justify-center text-xs font-medium">
          #
        </span>
      }
      isDisabled={isDisabledState}
      onClick={() => {
        const current = form.getValues('outputs') ?? 1;
        const max = getMinFromAllModels(getModelMaxOutputs);
        const next = current >= max ? 1 : current + 1;

        form.setValue('outputs', next, { shouldValidate: true });
        triggerConfigChange();
      }}
      data-testid="outputs-button"
    />
  );
});

const PromptBarEssentials = memo(function PromptBarEssentials({
  currentConfig,
  categoryType,
  currentModelCategory,
  features = {},
  form,
  isDisabledState,
  isGenerateBlocked,
  controlClass,
  iconButtonClass,
  isAdvancedMode,
  isAdvancedControlsEnabled,
  models,
  selectedModels,
  normalizedWatchedModels,
  watchedModels,
  watchedModel,
  watchedFormat,
  watchedQuality,
  subscriptionTier,
  isModelNotSet,
  hasModelWithoutDurationEditingValue,
  formatIcon,
  videoDurations,
  references,
  referenceSource,
  setReferences,
  setReferenceSource,
  triggerConfigChange,
  handleTextareaChange,
  onTextChange,
  onToggleQuickOptions,
  isQuickOptionsOpen,
  handleCopy,
  handleSubmitForm,
  onCancel,
  onToggleCollapse,
  secondaryContent,
  suggestions = [],
  onSuggestionSelect,
  showSuggestionsWhenEmpty = true,
  textareaRef: _textareaRef,
  textareaRegister: _textareaRegister,
  modelDropdownRef,
  promptBarHeight,
  getModelDefaultDuration,
  getDefaultVideoResolution,
  getMinFromAllModels,
  getModelMaxOutputs,
  setTextValue,
  isSupported,
  toggleVoice,
  isRecording,
  isProcessing,
  isGenerating,
  isGenerateDisabled,
  generationMeter,
  activeGenerations,
  generateLabel,
  avatars = [],
  voices = [],
  extraExtensions,
  onDocumentChange,
}: PromptBarEssentialsProps) {
  const translate = useTranslations('ui.promptBarControls');
  const submitTranslate = useTranslations('ui.promptBarSubmitSlot');
  const getDefaultLabel = (label: string) =>
    translate('defaultOption', { label });
  const isCollapsible = features.collapsible ?? true;
  // Simple mode (Advanced Mode off) strips the bar to its essentials: type,
  // speak, generate. Model, quality, format, and output choices are
  // auto-selected by the backend from the prompt.
  const isMinimalBar = !isAdvancedMode;
  const watchedTextTrimmed = form.watch('text')?.trim();
  const hasVisibleReferences = references.length > 0;
  const firstReference = hasVisibleReferences ? references[0] : null;
  const shouldShowSuggestions =
    showSuggestionsWhenEmpty && !watchedTextTrimmed && suggestions.length > 0;

  const handleSuggestionSelect = (item: PromptBarSuggestionItem) => {
    if (onSuggestionSelect) {
      onSuggestionSelect(item);
      return;
    }

    form.setValue('text', item.prompt, {
      shouldDirty: true,
      shouldTouch: true,
      shouldValidate: true,
    });
    setTextValue(item.prompt);
    onTextChange?.(item.prompt);
    triggerConfigChange();
  };

  const handleEditorValueChange = useCallback(
    (plainText: string) => {
      form.setValue('text', plainText, {
        shouldDirty: true,
        shouldTouch: true,
        shouldValidate: true,
      });
      handleTextareaChange();
    },
    [form, handleTextareaChange],
  );

  return (
    <div className="flex flex-col gap-1 w-full">
      <div className="relative p-2">
        {onToggleCollapse && !isMinimalBar && (
          <Button
            onClick={onToggleCollapse}
            tooltip="Collapse"
            tooltipPosition="left"
            variant={ButtonVariant.SECONDARY}
            size={ButtonSize.ICON}
            className="absolute right-2 top-2 backdrop-blur-sm"
            icon={<ChevronUp className="size-4" />}
            data-testid="collapse-button"
          />
        )}

        <PromptEditor
          ariaLabel="Prompt"
          className={cn(
            'min-h-9 w-full px-2 py-2',
            isMinimalBar ? 'pr-4' : isCollapsible ? 'pr-24' : 'pr-12',
          )}
          extraExtensions={extraExtensions}
          isDisabled={isDisabledState}
          onDocumentChange={onDocumentChange}
          onSubmit={handleSubmitForm}
          onValueChange={handleEditorValueChange}
          placeholder={currentConfig.placeholder}
          testId="prompt-textarea"
          value={form.watch('text') ?? ''}
        />

        {shouldShowSuggestions && (
          <div className="mt-3">
            <PromptBarSuggestions
              suggestions={suggestions}
              onSuggestionSelect={handleSuggestionSelect}
              isDisabled={isDisabledState}
            />
          </div>
        )}

        {secondaryContent && (
          <div className="mt-2 border-t border-border pt-2">
            {secondaryContent}
          </div>
        )}

        <div className="mt-2 flex flex-wrap items-center gap-2 border-t border-border pt-2">
          <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5 overflow-visible">
            {!isMinimalBar &&
              (isAdvancedMode &&
              currentConfig.buttons?.model &&
              models.length > 0 ? (
                <PromptBarModelControls
                  isAdvancedMode={isAdvancedMode}
                  hasModelButton={Boolean(currentConfig.buttons?.model)}
                  models={models}
                  watchedFormat={watchedFormat}
                  normalizedWatchedModels={normalizedWatchedModels}
                  selectedModels={selectedModels}
                  watchedModels={watchedModels}
                  modelDropdownRef={modelDropdownRef}
                  promptBarHeight={promptBarHeight}
                  isModelNotSet={isModelNotSet}
                  controlClass={controlClass}
                  form={form}
                  getModelDefaultDuration={getModelDefaultDuration}
                  getDefaultVideoResolution={getDefaultVideoResolution}
                  triggerConfigChange={triggerConfigChange}
                  currentModelCategory={currentModelCategory}
                />
              ) : (
                <PromptBarQualityControls
                  watchedQuality={watchedQuality}
                  controlClass={controlClass}
                  isDisabled={isDisabledState}
                  form={form}
                  triggerConfigChange={triggerConfigChange}
                  subscriptionTier={subscriptionTier}
                />
              ))}

            {!isMinimalBar && (
              <PromptBarFormatControls
                currentConfig={currentConfig}
                formatIcon={formatIcon}
                form={form}
                normalizedWatchedModels={normalizedWatchedModels}
                watchedModel={watchedModel}
                references={references}
                setReferences={setReferences}
                setReferenceSource={setReferenceSource}
                triggerConfigChange={triggerConfigChange}
                isDisabledState={isDisabledState}
                controlClass={controlClass}
              />
            )}

            {categoryType === IngredientCategory.AVATAR &&
              avatars.length > 0 && (
                <OptionSelect
                  ariaLabel={translate('avatar')}
                  className={controlClass}
                  isDisabled={isDisabledState}
                  onValueChange={(value) => {
                    form.setValue('avatarId', value, {
                      shouldValidate: true,
                    });
                    triggerConfigChange();
                  }}
                  options={toOptionSelectOptions(avatars, getDefaultLabel)}
                  placeholder={translate('selectAvatar')}
                  value={form.watch('avatarId') || ''}
                />
              )}

            {categoryType === IngredientCategory.AVATAR &&
              voices.length > 0 && (
                <OptionSelect
                  ariaLabel={translate('voice')}
                  className={controlClass}
                  isDisabled={isDisabledState}
                  onValueChange={(value) => {
                    form.setValue('voiceId', value, {
                      shouldValidate: true,
                    });
                    triggerConfigChange();
                  }}
                  options={toOptionSelectOptions(voices, getDefaultLabel)}
                  placeholder={translate('selectVoice')}
                  value={form.watch('voiceId') || ''}
                />
              )}

            {isAdvancedControlsEnabled &&
              (categoryType === IngredientCategory.VIDEO ||
                categoryType === IngredientCategory.MUSIC) &&
              videoDurations.length > 0 && (
                <OptionSelect
                  key="duration"
                  ariaLabel={translate('duration')}
                  className={controlClass}
                  icon={<Clock className="size-4" />}
                  isDisabled={
                    isDisabledState || hasModelWithoutDurationEditingValue
                  }
                  onValueChange={(value) => {
                    form.setValue('duration', parseInt(value, 10), {
                      shouldDirty: false,
                      shouldValidate: false,
                    });
                    triggerConfigChange();
                  }}
                  options={videoDurations.map((duration) => ({
                    label: `${duration}s`,
                    value: duration.toString(),
                  }))}
                  value={form.getValues('duration')?.toString() ?? ''}
                />
              )}

            {isCollapsible && !isMinimalBar ? (
              <PromptBarDivider className="h-5 bg-border" />
            ) : null}

            {!isCollapsible && hasVisibleReferences && firstReference && (
              <Button
                onClick={onToggleQuickOptions}
                variant={ButtonVariant.GHOST}
                size={ButtonSize.XS}
                tooltip={
                  references.length > 1
                    ? `${references.length} references selected`
                    : 'Reference selected'
                }
                tooltipPosition="top"
                ariaLabel="Open reference controls"
              >
                <span className="relative size-5 overflow-hidden rounded">
                  <PromptBarReferenceThumbnail
                    alt="Reference preview"
                    className="size-full object-cover outline-media"
                    reference={firstReference}
                    referenceSource={referenceSource}
                    size={20}
                  />
                </span>
                <span className="text-xs">
                  {references.length > 1 ? `${references.length} refs` : 'Ref'}
                </span>
              </Button>
            )}

            {!isMinimalBar && (
              <Button
                onClick={onToggleQuickOptions}
                variant={ButtonVariant.GHOST}
                className={cn(
                  iconButtonClass,
                  isQuickOptionsOpen && 'bg-hover text-foreground',
                )}
                tooltip={isQuickOptionsOpen ? 'Hide settings' : 'Show settings'}
                tooltipPosition="top"
                ariaLabel={
                  isQuickOptionsOpen ? 'Hide settings' : 'Show settings'
                }
                icon={
                  <PanelLeft
                    aria-hidden="true"
                    className="size-4 stroke-[1.75]"
                  />
                }
              />
            )}

            {!isMinimalBar && watchedTextTrimmed && (
              <Button
                onClick={() => handleCopy(form.getValues('text'))}
                isDisabled={isDisabledState}
                tooltip="Copy prompt"
                tooltipPosition="top"
                variant={ButtonVariant.GHOST}
                className={iconButtonClass}
                icon={<Clipboard className="size-4" />}
              />
            )}
          </div>

          <div className="ml-auto flex items-center gap-1.5">
            {generationMeter ? (
              <PromptBarGenerationMeter meter={generationMeter} />
            ) : null}

            {!isMinimalBar && !isCollapsible && (
              <PromptOutputsButton
                form={form}
                getMinFromAllModels={getMinFromAllModels}
                getModelMaxOutputs={getModelMaxOutputs}
                isDisabledState={isDisabledState}
                triggerConfigChange={triggerConfigChange}
              />
            )}

            {!isMinimalBar && isCollapsible && (
              <>
                <PromptOutputsButton
                  form={form}
                  getMinFromAllModels={getMinFromAllModels}
                  getModelMaxOutputs={getModelMaxOutputs}
                  isDisabledState={isDisabledState}
                  triggerConfigChange={triggerConfigChange}
                />

                <PromptBarDivider className="h-5 bg-border" />
              </>
            )}

            {isSupported && (!isCollapsible || !watchedTextTrimmed) ? (
              <Button
                onClick={toggleVoice}
                variant={
                  isRecording ? ButtonVariant.DESTRUCTIVE : ButtonVariant.GHOST
                }
                size={ButtonSize.SM}
                className="transition-colors duration-300 flex-shrink-0"
                isPulsing={isRecording}
                isDisabled={isGenerateBlocked || isProcessing}
                tooltip={getVoiceTooltip(
                  isRecording,
                  isProcessing,
                  submitTranslate('voiceInput', SPEECH_TO_TEXT_PRICE_VALUES),
                )}
                tooltipPosition="top"
                icon={<Mic className="size-4" />}
              >
                {isCollapsible ? 'Voice' : null}
              </Button>
            ) : null}

            {isGenerating && onCancel ? (
              <Button
                variant={ButtonVariant.DESTRUCTIVE}
                icon={
                  <Square
                    aria-hidden
                    className="size-2.5 fill-current stroke-none"
                  />
                }
                onClick={onCancel}
                tooltip="Stop"
                tooltipPosition="top"
                ariaLabel="Stop generation"
                size={ButtonSize.ICON}
                className="transition-colors duration-300"
                data-testid="stop-generation-button"
              />
            ) : null}

            <PromptBarSendButton
              ariaLabel={
                activeGenerations.length > 0
                  ? `${generateLabel} (Queue)`
                  : generateLabel
              }
              isDisabled={
                isGenerateBlocked ||
                isGenerateDisabled ||
                !form.formState.isValid ||
                !watchedTextTrimmed
              }
              // A generation that cannot be cancelled shows as loading; one
              // that can has Stop beside the send.
              isLoading={isGenerating && !onCancel}
              onClick={() => handleSubmitForm()}
              testId="generate-button"
              tooltip={
                activeGenerations.length > 0
                  ? `${generateLabel} (Queue)`
                  : generateLabel
              }
            />
          </div>
        </div>
      </div>

      {selectedModels.length > 0 && selectedModels.some((m) => m.trigger) && (
        <p className="text-xs text-foreground/60">
          Tip: Include trigger words:{' '}
          {selectedModels
            .reduce<string[]>((acc, m) => {
              if (m.trigger) acc.push(`"${m.trigger}"`);
              return acc;
            }, [])
            .join(', ')}
        </p>
      )}
    </div>
  );
});

export default PromptBarEssentials;
