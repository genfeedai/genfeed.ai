import type { GenerationModel } from '@genfeedai/agent/services/agent-api.service';
import {
  FLUX_3_RESOLUTIONS,
  type GenerationChoiceType,
  getModelMaxVideoReferences,
  hasEndFrame,
  hasInterpolation,
  isFlux3ImageModel,
  MODEL_KEYS,
  requiresFirstFrame,
} from '@genfeedai/contracts/constants';
import {
  getDefaultVideoResolution,
  getVideoResolutionsByModel,
} from '@genfeedai/helpers/media/video-resolution/video-resolution.helper';
import { resolveGenerationModelControls } from '@helpers/generation-controls.helper';

const MAX_OUTPUTS = 8;
const DEFAULT_MAX_OUTPUTS = 4;

export interface GenerationResolutionOption {
  label: string;
  value: string;
}

/** The media a request is made from; a model that cannot use it drops it. */
export interface GenerationInputs {
  endFrameId: string | null;
  startFrameId: string | null;
  videoReferenceIds: readonly string[];
}

interface GenerationModelSettings {
  duration: number;
  outputs: number;
  resolution: string;
}

/** The resolutions a picked model renders at; none for one without a choice. */
export function getGenerationResolutionOptions(
  generationType: GenerationChoiceType,
  modelKey: string,
): GenerationResolutionOption[] {
  if (generationType === 'image' && isFlux3ImageModel(modelKey)) {
    return FLUX_3_RESOLUTIONS.map((value) => ({
      label: value.toUpperCase(),
      value,
    }));
  }
  return generationType === 'video' && modelKey
    ? getVideoResolutionsByModel(modelKey).map(({ label, value }) => ({
        label,
        value,
      }))
    : [];
}

/** Where a model's resolution starts, or '' when it has none to choose. */
export function getDefaultGenerationResolution(
  modelKey: string,
  options: readonly GenerationResolutionOption[],
): string {
  if (options.length === 0) {
    return '';
  }
  return (
    (isFlux3ImageModel(modelKey)
      ? '1k'
      : getDefaultVideoResolution(modelKey)) ??
    options[0]?.value ??
    ''
  );
}

export function getGenerationMaxOutputs(
  model: Pick<GenerationModel, 'maxOutputs'> | null,
): number {
  const maxOutputs = model?.maxOutputs;
  return typeof maxOutputs === 'number' &&
    Number.isFinite(maxOutputs) &&
    maxOutputs >= 1
    ? Math.min(MAX_OUTPUTS, Math.round(maxOutputs))
    : DEFAULT_MAX_OUTPUTS;
}

/** Why a picked video model cannot run on these inputs, or null when it can. */
export function getGenerationBlockReason({
  endFrameId,
  modelKey,
  resolution,
  startFrameId,
  videoReferenceIds,
}: GenerationInputs & { modelKey: string; resolution: string }): string | null {
  if (requiresFirstFrame(modelKey) && !startFrameId) {
    return 'Start Frame is required for the selected model.';
  }
  if (videoReferenceIds.length === 0) {
    return null;
  }
  if (
    modelKey === MODEL_KEYS.REPLICATE_KWAIVGI_KLING_V3_OMNI_VIDEO &&
    resolution === '4k'
  ) {
    return 'Kling Omni video references require Pro quality, not 4K.';
  }
  if (
    modelKey === MODEL_KEYS.REPLICATE_BYTEDANCE_SEEDANCE_2_5 &&
    (startFrameId !== null || endFrameId !== null)
  ) {
    return 'Seedance 2.5 accepts first/last frames or a video reference, not both.';
  }
  return null;
}

/** Whether a video model uses every input, so that none is silently dropped. */
function isUsingEveryInput(
  modelKey: string,
  { endFrameId, startFrameId, videoReferenceIds }: GenerationInputs,
): boolean {
  if (videoReferenceIds.length > getModelMaxVideoReferences(modelKey)) {
    return false;
  }
  if (!endFrameId) {
    return true;
  }
  return (
    hasEndFrame(modelKey) &&
    hasInterpolation(modelKey) === (startFrameId !== null)
  );
}

/**
 * The settings another model makes the same request with, or null when it
 * would have to change the request: its shape or the media it is made from.
 * The length is kept when the model offers it.
 */
export function resolveSameRequestSettings({
  aspectRatio,
  duration,
  generationType,
  inputs,
  model,
  outputs,
}: {
  aspectRatio: string;
  duration: number;
  generationType: 'image' | 'video';
  inputs: GenerationInputs;
  model: GenerationModel;
  outputs: number;
}): GenerationModelSettings | null {
  const resolution = getDefaultGenerationResolution(
    model.key,
    getGenerationResolutionOptions(generationType, model.key),
  );
  const { availableAspectRatios, defaultDuration, durationOptions } =
    resolveGenerationModelControls(model, generationType, resolution || null);
  if (
    availableAspectRatios.length > 0 &&
    !availableAspectRatios.includes(aspectRatio)
  ) {
    return null;
  }
  if (
    generationType === 'video' &&
    (!isUsingEveryInput(model.key, inputs) ||
      getGenerationBlockReason({
        ...inputs,
        modelKey: model.key,
        resolution,
      }) !== null)
  ) {
    return null;
  }
  return {
    duration:
      durationOptions.length === 0 || durationOptions.includes(duration)
        ? duration
        : (defaultDuration ?? durationOptions[0] ?? duration),
    outputs: Math.min(outputs, getGenerationMaxOutputs(model)),
    resolution,
  };
}
