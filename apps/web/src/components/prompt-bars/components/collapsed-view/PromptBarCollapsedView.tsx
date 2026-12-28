'use client';

import {
  ButtonSize,
  ButtonVariant,
  IngredientCategory,
  IngredientFormat,
} from '@genfeedai/contracts';
import { SPEECH_TO_TEXT_PRICE_VALUES } from '@genfeedai/contracts/constants';
import { cn } from '@genfeedai/helpers/formatting/cn/cn.util';
import { Button } from '@ui/primitives/button';
import PromptBarSendButton from '@ui/prompt-bars/components/toolbar/PromptBarSendButton';
import PromptEditor from '@ui/prompt-editor/PromptEditor';
import { ChevronUp, LayoutGrid, Mic, Square, X } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { memo, useCallback, useMemo } from 'react';
import { useWatch } from 'react-hook-form';
import PromptBarDivider from '@/components/prompt-bars/components/divider/PromptBarDivider';
import PromptBarGenerationMeter from '@/components/prompt-bars/components/generation-meter/PromptBarGenerationMeter';
import PromptBarReferenceThumbnail from '@/components/prompt-bars/components/reference-thumbnail/PromptBarReferenceThumbnail';
import { getVoiceTooltip } from '@/components/prompt-bars/components/voice-tooltip';
import type { PromptBarCollapsedViewProps } from '@/props/prompt-bars/prompt-bar-layout.props';

const PromptBarCollapsedView = memo(function PromptBarCollapsedView({
  collapsedInputRef: _collapsedInputRef,
  form,
  placeholder,
  isDisabled,
  isGenerateBlocked,
  isGenerateDisabled,
  isGenerating,
  generationMeter,
  onSubmit,
  onCancel,
  generateLabel,
  activeGenerationsCount,
  onExpand,
  isFormValid,
  isInternalUpdateRef,
  formatIcon,
  references,
  referenceSource,
  outputs,
  onOutputsChange,
  categoryType,
  onFormatChange,
  onClearReferences,
  watchedFormat,
  onTextChange,
  isSupported,
  toggleVoice,
  isRecording,
  isProcessing,
  extraExtensions,
  onDocumentChange,
}: PromptBarCollapsedViewProps) {
  const iconTranslate = useTranslations('ui.iconLabels');
  const submitTranslate = useTranslations('ui.promptBarSubmitSlot');
  const watchedText = useWatch({
    control: form.control,
    name: 'text',
  });

  const watchedTextTrimmed = useMemo(
    () => (watchedText as string)?.trim() || '',
    [watchedText],
  );

  const updatePromptBarCollapsedView = useCallback(
    (plainText: string) => {
      isInternalUpdateRef.current = true;
      form.setValue('text', plainText, { shouldValidate: true });
      onTextChange?.();
      isInternalUpdateRef.current = false;
    },
    [form, isInternalUpdateRef, onTextChange],
  );

  const submitCollapsedPrompt = useCallback(() => {
    onSubmit();
  }, [onSubmit]);

  const hasReferences = references && references.length > 0;
  const firstReference = hasReferences ? references[0] : null;

  return (
    <div className="animate-fade-in">
      <div className="flex items-center gap-1.5 bg-composer-inset p-1.5 shadow-border-strong backdrop-blur-xl">
        {hasReferences && firstReference && (
          <>
            <Button
              tooltip={
                references.length > 1
                  ? `${references.length} references`
                  : 'Reference'
              }
              tooltipPosition="top"
              variant={ButtonVariant.GHOST}
              size={ButtonSize.ICON}
              className="size-10"
              icon={
                <div className="relative size-8 overflow-hidden rounded">
                  <PromptBarReferenceThumbnail
                    alt="Reference"
                    className="size-full object-cover outline-media"
                    reference={firstReference}
                    referenceSource={referenceSource}
                    size={32}
                  />

                  {references.length > 1 && (
                    <div
                      className={
                        'absolute inset-0 flex items-center justify-center text-xs font-semibold text-black tabular-nums' /* design-system-allow-content-color -- media overlay */
                      }
                    >
                      {references.length}
                    </div>
                  )}
                </div>
              }
            />

            {onClearReferences && (
              <Button
                tooltip={iconTranslate('clearReference')}
                tooltipPosition="top"
                variant={ButtonVariant.GHOST}
                size={ButtonSize.ICON}
                className="size-10"
                ariaLabel={iconTranslate('clearReference')}
                icon={<X className="size-4" />}
                onClick={onClearReferences}
                data-testid="clear-reference-button"
              />
            )}

            <PromptBarDivider className="h-5 bg-border" />
          </>
        )}

        <div className="relative flex-1">
          <PromptEditor
            ariaLabel="Prompt"
            className="h-10 w-full pl-3 pr-12"
            editorClassName="py-2"
            extraExtensions={extraExtensions}
            isDisabled={isDisabled}
            onDocumentChange={onDocumentChange}
            onSubmit={submitCollapsedPrompt}
            onValueChange={updatePromptBarCollapsedView}
            placeholder={placeholder}
            testId="prompt-input"
            value={typeof watchedText === 'string' ? watchedText : ''}
          />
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
              className={cn(
                'absolute right-11 top-1/2 -translate-y-1/2 size-8 p-0 transition-colors duration-300',
              )}
              data-testid="stop-generation-button"
            />
          ) : null}
          <PromptBarSendButton
            ariaLabel={
              activeGenerationsCount > 0
                ? `${generateLabel} (Queue)`
                : generateLabel
            }
            className={cn(
              'absolute right-1.5 top-1/2 -translate-y-1/2',
              activeGenerationsCount > 0 && 'bg-warning hover:bg-warning/90',
            )}
            isDisabled={
              isGenerateBlocked ||
              isGenerateDisabled ||
              !isFormValid ||
              !watchedTextTrimmed
            }
            // A generation that cannot be cancelled shows as loading; one
            // that can has Stop beside the send.
            isLoading={isGenerating && !onCancel}
            onClick={() => onSubmit()}
            testId="generate-button"
            tooltip={
              activeGenerationsCount > 0
                ? `${generateLabel} (Queue)`
                : generateLabel
            }
          />
        </div>

        {formatIcon &&
          onFormatChange &&
          watchedFormat &&
          (categoryType === IngredientCategory.IMAGE ||
            categoryType === IngredientCategory.VIDEO) && (
            <Button
              tooltipPosition="left"
              variant={ButtonVariant.GHOST}
              size={ButtonSize.ICON}
              className="size-10"
              icon={formatIcon}
              tooltip={
                {
                  [IngredientFormat.LANDSCAPE]: 'Landscape (16:9)',
                  [IngredientFormat.PORTRAIT]: 'Portrait (9:16)',
                  [IngredientFormat.SQUARE]: 'Square (1:1)',
                }[watchedFormat] || 'Landscape (16:9)'
              }
              onClick={() => {
                const formatCycle: Record<IngredientFormat, IngredientFormat> =
                  {
                    [IngredientFormat.PORTRAIT]: IngredientFormat.SQUARE,
                    [IngredientFormat.SQUARE]: IngredientFormat.LANDSCAPE,
                    [IngredientFormat.LANDSCAPE]: IngredientFormat.PORTRAIT,
                  };
                onFormatChange(formatCycle[watchedFormat]);
              }}
              data-testid="format-button"
            />
          )}

        {outputs !== undefined && onOutputsChange && (
          <>
            <PromptBarDivider className="h-5 bg-border" />
            <Button
              label={`${outputs}x`}
              variant={ButtonVariant.GHOST}
              size={ButtonSize.XS}
              className="h-10 tabular-nums"
              tooltip="Outputs"
              tooltipPosition="left"
              icon={<LayoutGrid className="size-4" />}
              onClick={() => {
                const next = outputs >= 4 ? 1 : outputs + 1;
                onOutputsChange(next);
              }}
              data-testid="outputs-button"
            />
          </>
        )}

        {isSupported && !watchedTextTrimmed && (
          <Button
            onClick={toggleVoice}
            variant={
              isRecording ? ButtonVariant.DESTRUCTIVE : ButtonVariant.GHOST
            }
            size={ButtonSize.ICON}
            className="size-10 transition-colors duration-300 flex-shrink-0"
            isPulsing={isRecording}
            isDisabled={isGenerateBlocked || isProcessing}
            tooltip={getVoiceTooltip(
              isRecording ?? false,
              isProcessing ?? false,
              submitTranslate('voiceInput', SPEECH_TO_TEXT_PRICE_VALUES),
            )}
            tooltipPosition="top"
            icon={
              <Mic
                className={cn('size-4', isRecording && 'text-destructive')}
                color={isRecording ? 'currentColor' : undefined}
              />
            }
          >
            Voice
          </Button>
        )}

        {generationMeter ? (
          <PromptBarGenerationMeter meter={generationMeter} />
        ) : null}

        <PromptBarDivider className="h-5 bg-border" />

        <Button
          onClick={onExpand}
          tooltip="Expand prompt bar"
          tooltipPosition="top"
          variant={ButtonVariant.GHOST}
          size={ButtonSize.ICON}
          className="size-10"
          icon={<ChevronUp className="transition-transform size-4" />}
          data-testid="expand-button"
        />
      </div>
    </div>
  );
});

export default PromptBarCollapsedView;
