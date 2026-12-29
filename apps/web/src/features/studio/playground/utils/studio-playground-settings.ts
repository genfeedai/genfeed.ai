import type { PromptTextareaSchema } from '@genfeedai/client/schemas';
import { IngredientFormat, RouterPriority } from '@genfeedai/contracts';
import {
  AVATAR_VIDEO_ASPECT_RATIOS,
  DEFAULT_AVATAR_DELIVERY,
  DEFAULT_AVATAR_VIDEO_ASPECT_RATIO,
  DEFAULT_IMAGE_EDIT_MODEL_KEY,
  FLUX_3_ASPECT_RATIOS,
  FLUX_3_RESOLUTIONS,
  HEYGEN_AVATAR_6_DEFAULT_RESOLUTION,
  HEYGEN_AVATAR_6_RESOLUTIONS,
  isFlux3ImageModel,
  KLING_45_OFFER,
  MODEL_OUTPUT_CAPABILITIES,
  normalizeMusicSettings,
  resolveMusicSettings,
  resolveStudioAspectDimensions,
  resolveStudioLongEdge,
} from '@genfeedai/contracts/constants';
import type { IModel } from '@genfeedai/contracts/interfaces';
import { getImageQualityOptionsByModel } from '@genfeedai/helpers/media/image-quality/image-quality.helper';
import {
  getDefaultVideoResolution,
  getVideoResolutionsByModel,
  resolveModelDefaultResolution,
  resolveModelResolutionOptions,
} from '@genfeedai/helpers/media/video-resolution/video-resolution.helper';
import { AUTO_MODEL_OPTION_VALUE } from '@ui/dropdowns/model-selector/model-selector.constants';
import type { StudioPlaygroundSettings, StudioPlaygroundType } from '../types';
import { getStudioPlaygroundTypeConfig } from './studio-playground-types';
import { optionalText } from './studio-playground-values';

/** Aspect ladder shown in the settings popover, widest to tallest. */
export const STUDIO_ASPECT_RATIOS = [
  '21:9',
  '16:9',
  '3:2',
  '4:3',
  '5:4',
  '1:1',
  '4:5',
  '3:4',
  '2:3',
  '9:16',
] as const;

const STUDIO_IMAGE_RESOLUTIONS = ['1K', '2K'] as const;
const STUDIO_VIDEO_DURATIONS = [5, 8, 10] as const;

export const STUDIO_MAX_OUTPUTS = 8;

function parseAspectRatio(
  aspectRatio: string,
): { horizontal: number; vertical: number } | null {
  const [rawHorizontal, rawVertical] = aspectRatio.split(':');
  const horizontal = Number(rawHorizontal);
  const vertical = Number(rawVertical);

  if (
    !Number.isFinite(horizontal) ||
    !Number.isFinite(vertical) ||
    horizontal <= 0 ||
    vertical <= 0
  ) {
    return null;
  }

  return { horizontal, vertical };
}

export const resolveAspectDimensions = resolveStudioAspectDimensions;

export function resolveIngredientFormat(aspectRatio: string): IngredientFormat {
  const parsed = parseAspectRatio(aspectRatio);

  if (!parsed || parsed.horizontal === parsed.vertical) {
    return IngredientFormat.SQUARE;
  }

  return parsed.horizontal > parsed.vertical
    ? IngredientFormat.LANDSCAPE
    : IngredientFormat.PORTRAIT;
}

const resolveLongEdge = resolveStudioLongEdge;

export function getStudioAspectRatios(
  type: StudioPlaygroundType,
  modelKey?: string,
): readonly string[] {
  if (modelKey && isFlux3ImageModel(modelKey)) return FLUX_3_ASPECT_RATIOS;
  if (type === 'avatar') return AVATAR_VIDEO_ASPECT_RATIOS;
  return getStudioPlaygroundTypeConfig(type).capabilities.hasAspectRatio
    ? STUDIO_ASPECT_RATIOS
    : [];
}

export function getStudioResolutions(
  type: StudioPlaygroundType,
  modelKey?: string,
  model?: Pick<IModel, 'defaultResolution' | 'key' | 'resolutions'>,
): ReadonlyArray<{ isDraft?: boolean; label: string; value: string }> {
  if (modelKey && isFlux3ImageModel(modelKey))
    return FLUX_3_RESOLUTIONS.map((value) => ({
      label: value.toUpperCase(),
      value,
    }));
  if (type === 'avatar')
    return HEYGEN_AVATAR_6_RESOLUTIONS.map((value) => ({
      label: value === '2k' ? '2K' : value,
      value,
    }));
  if (type === 'video') {
    // A model approved from the provider list has no curated table: its row
    // carries the resolutions its provider schema offers.
    if (model && model.key === modelKey) {
      return resolveModelResolutionOptions(model);
    }
    return modelKey ? getVideoResolutionsByModel(modelKey) : [];
  }

  if (!getStudioPlaygroundTypeConfig(type).capabilities.hasAspectRatio) {
    return [];
  }

  if (modelKey) {
    const qualityOptions = getImageQualityOptionsByModel(modelKey);
    if (qualityOptions.length > 0) {
      return qualityOptions;
    }
  }

  return STUDIO_IMAGE_RESOLUTIONS.map((resolution) => ({
    label: resolution,
    value: resolution,
  }));
}

const DEFAULT_ASPECT_RATIO_BY_TYPE: Partial<
  Record<StudioPlaygroundType, string>
> = {
  avatar: DEFAULT_AVATAR_VIDEO_ASPECT_RATIO,
  image: '1:1',
  video: '16:9',
};

const DEFAULT_RESOLUTION_BY_TYPE: Partial<
  Record<StudioPlaygroundType, string>
> = {
  avatar: HEYGEN_AVATAR_6_DEFAULT_RESOLUTION,
  image: '1K',
  video: '720p',
};

export function getStudioDurations(
  type: StudioPlaygroundType,
  modelKey?: string,
): readonly number[] {
  if (type === 'video') {
    return STUDIO_VIDEO_DURATIONS;
  }

  if (type === 'music') {
    return resolveMusicSettings(modelKey).durations;
  }

  return [];
}

const DEFAULT_DURATION_BY_TYPE: Partial<Record<StudioPlaygroundType, number>> =
  {
    video: STUDIO_VIDEO_DURATIONS[0],
  };

/**
 * Brand enrichment is on by default — the whole point of generating inside
 * Studio rather than hitting a raw provider playground.
 */
export function getDefaultStudioPlaygroundSettings(
  type: StudioPlaygroundType,
): StudioPlaygroundSettings {
  return {
    aspectRatio: DEFAULT_ASPECT_RATIO_BY_TYPE[type] ?? '1:1',
    ...(type === 'avatar' ? { avatarDelivery: DEFAULT_AVATAR_DELIVERY } : {}),
    blacklist: [],
    brandingMode: 'brand',
    duration: DEFAULT_DURATION_BY_TYPE[type],
    instrumental: undefined,
    isAudioEnabled: false,
    modelKey:
      type === 'image-edit'
        ? DEFAULT_IMAGE_EDIT_MODEL_KEY
        : AUTO_MODEL_OPTION_VALUE,
    outputs: 1,
    prioritize: RouterPriority.BALANCED,
    resolution: DEFAULT_RESOLUTION_BY_TYPE[type] ?? '1K',
    tags: [],
  };
}

function resolveBrandLayer({
  brandLayerHeadline,
  brandLayerLogo,
}: StudioPlaygroundSettings): PromptTextareaSchema['brandLayer'] {
  const headline = optionalText(brandLayerHeadline);

  return headline || brandLayerLogo
    ? {
        ...(headline ? { headline } : {}),
        ...(brandLayerLogo ? { logo: true } : {}),
      }
    : undefined;
}

/**
 * Turns composer + settings state into the full `PromptTextareaSchema` the
 * generation payload builders consume. This is where Studio regains the
 * Genfeed enrichment the agent card path never sends: branding mode, preset
 * template, folder targeting, and every Look element.
 */
export function buildStudioPromptData({
  brandId,
  promptText,
  references = [],
  settings,
  type,
  models = [],
}: {
  brandId: string;
  promptText: string;
  references?: string[];
  settings: StudioPlaygroundSettings;
  type: StudioPlaygroundType;
  /** Model rows, for choices a row carries and no code table does. */
  models?: readonly (Pick<
    IModel,
    'defaultResolution' | 'key' | 'resolutions' | 'hasAudioToggle' | 'hasSpeech'
  > &
    Partial<Pick<IModel, 'provider'>>)[];
}): PromptTextareaSchema & { isValid: boolean } {
  const config = getStudioPlaygroundTypeConfig(type);
  const model = models.find((row) => row.key === settings.modelKey);
  const { capabilities } = config;

  const nativeSound =
    type === 'video' &&
    (settings.modelKey === KLING_45_OFFER.modelKey ||
      settings.modelKey === KLING_45_OFFER.executionModelKey ||
      (model?.provider === 'replicate' &&
        !(model.key in MODEL_OUTPUT_CAPABILITIES) &&
        model.hasSpeech &&
        model.hasAudioToggle === false));
  const text = promptText.trim();
  const speech = optionalText(settings.speech);
  const isAutoSelectModel =
    !capabilities.hasModelSelection ||
    settings.modelKey === AUTO_MODEL_OPTION_VALUE ||
    settings.modelKey === '';

  const { height, width } = resolveAspectDimensions(
    settings.aspectRatio,
    resolveLongEdge(settings.resolution),
  );

  const videoResolutionOptions =
    type === 'video' && !isAutoSelectModel
      ? getStudioResolutions(type, settings.modelKey, model)
      : [];
  const requestedVideoResolution = videoResolutionOptions.some(
    (option) => option.value === settings.resolution,
  )
    ? settings.resolution
    : model
      ? resolveModelDefaultResolution(model)
      : getDefaultVideoResolution(settings.modelKey);

  // Avatar and voice are driven by the spoken script, so speech alone is a
  // valid submission there.
  const isValid = capabilities.hasSpeech
    ? Boolean(text || speech)
    : Boolean(text);

  return {
    crunControls: settings.crunControls,
    action: capabilities.hasLook ? optionalText(settings.action) : undefined,
    autoSelectModel: isAutoSelectModel,
    // Studio posts the portrait as `photoUrl`; `avatarId` on the shared
    // schema means a HeyGen catalog id we never hold here.
    avatarId: undefined,
    blacklist: settings.blacklist,
    brand: brandId,
    // Only a still can carry the logo and headline; the renderer works on a
    // copy, so the clean picture stays in the Library.
    brandLayer: type === 'image' ? resolveBrandLayer(settings) : undefined,
    brandingMode: settings.brandingMode,
    camera: capabilities.hasLook ? optionalText(settings.camera) : undefined,
    cameraMovement: capabilities.hasLook
      ? optionalText(settings.cameraMovement)
      : undefined,
    category: config.ingredientCategory,
    duration:
      type === 'music'
        ? normalizeMusicSettings(settings.modelKey, settings).duration
        : capabilities.hasDuration
          ? settings.duration
          : undefined,
    folder: optionalText(settings.folder),
    fontFamily: '',
    format: resolveIngredientFormat(settings.aspectRatio),
    height,
    isAudioEnabled: nativeSound || settings.isAudioEnabled,
    isBrandingEnabled:
      capabilities.hasBrandEnrichment && settings.brandingMode === 'brand',
    isValid,
    lens: capabilities.hasLook ? optionalText(settings.lens) : undefined,
    lighting: capabilities.hasLook
      ? optionalText(settings.lighting)
      : undefined,
    models:
      isAutoSelectModel || !capabilities.hasModelSelection
        ? []
        : [settings.modelKey],
    mood: capabilities.hasLook ? optionalText(settings.mood) : undefined,
    outputs: capabilities.hasOutputs ? settings.outputs : 1,
    prioritize: settings.prioritize,
    prompt_template: capabilities.hasLook
      ? optionalText(settings.promptTemplate)
      : undefined,
    quality: 'standard',
    references: capabilities.hasReferences ? references : [],
    resolution:
      type === 'video'
        ? isAutoSelectModel
          ? undefined
          : requestedVideoResolution
        : settings.resolution,
    scene: capabilities.hasLook ? optionalText(settings.scene) : undefined,
    sounds: [],
    speech: capabilities.hasSpeech || nativeSound ? speech : undefined,
    style: (capabilities.hasLook && optionalText(settings.style)) || '',
    subject: capabilities.hasLook ? optionalText(settings.subject) : undefined,
    tags: settings.tags,
    text,
    voiceId: capabilities.hasIdentity ? settings.voiceId : undefined,
    width,
  };
}

/**
 * Resolves the model key actually sent to the API. Auto routing and avatar
 * both let the backend pick, so they submit an empty key.
 */
export function resolveModelKey(
  settings: StudioPlaygroundSettings,
  models: readonly IModel[],
  hasModelSelection: boolean,
): string {
  if (!hasModelSelection || settings.modelKey === AUTO_MODEL_OPTION_VALUE) {
    return '';
  }

  // The execution row is hidden after association. Replay its original key
  // only when the logical model is available to this workspace.
  if (
    settings.modelKey === KLING_45_OFFER.executionModelKey &&
    models.some((model) => model.key === KLING_45_OFFER.modelKey)
  )
    return settings.modelKey;
  if (models.some((model) => model.key === settings.modelKey)) {
    return settings.modelKey;
  }

  return models[0]?.key ?? '';
}
