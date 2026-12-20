'use client';

import {
  IngredientFormat,
  ModelCategory,
  RouterPriority,
} from '@genfeedai/contracts';
import {
  isGenerationChoiceType,
  resolveGenerationChoice,
} from '@genfeedai/contracts/constants';
import { isAspectRatioSupported } from '@genfeedai/helpers/aspect-ratio.helper';
import {
  filterModelsByAspectRatio,
  getAspectRatioForFormat,
} from '@genfeedai/helpers/generation-controls.helper';
import type { PromptBarModelControlsProps } from '@genfeedai/props/studio/prompt-bar.props';
import type { ModelChoiceSelection } from '@genfeedai/props/ui/model-selector/model-selector.props';
import ModelChoicePicker from '@ui/dropdowns/model-selector/ModelChoicePicker';
import { toModelChoiceSelection } from '@ui/dropdowns/model-selector/model-selector.utils';
import { useModelFavorites } from '@ui/dropdowns/model-selector/useModelFavorites';
import { Cpu } from 'lucide-react';
import { memo, useState } from 'react';

const PromptBarModelControls = memo(function PromptBarModelControls({
  isAdvancedMode,
  hasModelButton,
  models,
  watchedFormat,
  watchedModels,
  modelDropdownRef,
  isModelNotSet,
  controlClass,
  form,
  getModelDefaultDuration,
  getDefaultVideoResolution,
  triggerConfigChange,
  currentModelCategory,
}: PromptBarModelControlsProps) {
  const { favoriteModelKeys, onFavoriteToggle } = useModelFavorites();
  const [choiceId, setChoiceId] = useState('');

  if (!isAdvancedMode || !hasModelButton || models.length === 0) {
    return null;
  }

  const isAutoSelectModel = form.watch('autoSelectModel') === true;
  const type = currentModelCategory ?? '';
  // This bar turns a picture into a video, so a video model must accept one.
  const hasImageInput = type === ModelCategory.VIDEO;

  const visibleModels = filterModelsByAspectRatio(
    models,
    getAspectRatioForFormat(watchedFormat),
    currentModelCategory ?? undefined,
  );

  if (visibleModels.length === 0) {
    return (
      <span className="inline-flex h-10 items-center gap-1.5 border border-border bg-tertiary px-3 text-sm text-muted-foreground">
        <Cpu className="size-4" />
        No models for this format
      </span>
    );
  }

  function resolveChoiceKey(id: string): string | undefined {
    return isGenerationChoiceType(type)
      ? resolveGenerationChoice(type, id, visibleModels, { hasImageInput })?.key
      : undefined;
  }

  const modelKey = isAutoSelectModel ? '' : (watchedModels[0] ?? '');
  // The form keeps the model that runs. The choice only names it while it
  // still is that model, for example until the format rules it out.
  const isChoiceInEffect =
    modelKey !== '' && resolveChoiceKey(choiceId) === modelKey;

  function handleChange(selection: ModelChoiceSelection): void {
    const nextModelKey =
      selection.modelKey || resolveChoiceKey(selection.choiceId);
    setChoiceId(selection.choiceId);
    form.setValue('autoSelectModel', !nextModelKey, { shouldValidate: true });
    form.setValue('models', nextModelKey ? [nextModelKey] : [], {
      shouldDirty: false,
      shouldValidate: false,
    });

    if (!nextModelKey) {
      form.setValue('prioritize', RouterPriority.BALANCED, {
        shouldValidate: true,
      });
      triggerConfigChange();
      return;
    }

    const defaultDuration = getModelDefaultDuration(nextModelKey);
    if (defaultDuration) {
      form.setValue('duration', defaultDuration, { shouldValidate: true });
    }

    const defaultResolution = getDefaultVideoResolution(nextModelKey);
    if (defaultResolution) {
      form.setValue('resolution', defaultResolution, { shouldValidate: true });
    }

    if (
      !isAspectRatioSupported(nextModelKey, '1:1') &&
      form.getValues('format') === IngredientFormat.SQUARE
    ) {
      form.setValue('format', IngredientFormat.PORTRAIT, {
        shouldValidate: true,
      });
      form.setValue('width', 1080, { shouldValidate: true });
      form.setValue('height', 1920, { shouldValidate: true });
    }
    triggerConfigChange();
  }

  return (
    <ModelChoicePicker
      className={controlClass}
      favoriteModelKeys={favoriteModelKeys}
      hasImageInput={hasImageInput}
      models={visibleModels}
      onChange={handleChange}
      onFavoriteToggle={onFavoriteToggle}
      selection={toModelChoiceSelection({
        choiceId: isChoiceInEffect ? choiceId : '',
        hasImageInput,
        modelKey,
        models: visibleModels,
        type,
      })}
      shouldFlash={isModelNotSet && !isAutoSelectModel}
      triggerRef={modelDropdownRef}
      type={type}
    />
  );
});

export default PromptBarModelControls;
