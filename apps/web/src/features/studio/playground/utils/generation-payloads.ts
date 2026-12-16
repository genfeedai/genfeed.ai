import type { PromptTextareaSchema } from '@genfeedai/client/schemas';
import {
  ContentTemplateKey,
  IngredientCategory,
  IngredientFormat,
  RouterPriority,
} from '@genfeedai/contracts';
import {
  isFlux3ImageModel,
  normalizeMusicSettings,
} from '@genfeedai/contracts/constants';
import type { IIngredient, IModel } from '@genfeedai/contracts/interfaces';
import type {
  CrunImageQuoteRequest,
  CrunVideoQuoteRequest,
} from '@genfeedai/contracts/interfaces/billing/crun-generation-quote.interface';
import type {
  AvatarGenerationPayload,
  BaseGenerationPayload,
  ImageGenerationPayload,
  MusicGenerationPayload,
  VideoGenerationPayload,
} from '@genfeedai/contracts/interfaces/content/generation-payload.interface';
import type { StudioPlaygroundSettings } from '@genfeedai/contracts/interfaces/studio/studio-playground.interface';
import { normalizeCrunInput } from '@genfeedai/helpers/crun-input-contract.helper';
import { normalizeCrunVideoDraft } from '@genfeedai/helpers/crun-video-input.helper';
import { isImageQualitySupported } from '@genfeedai/helpers/media/image-quality/image-quality.helper';
import {
  readStoredPromptRow,
  readStoredSlotText,
  type StudioPromptSlotKey,
} from '@/features/studio/playground/utils/studio-playground-prompt-slots';
import type {
  BuildStudioCrunQuoteRequestProps,
  BuildStudioCrunVideoQuoteRequestProps,
} from '@/features/studio/props/studio-playground.props';

/**
 * Also read by `useStudioGenerationSetupLookOptions` to build the Look tab's
 * "Prompt template" option list — the keys here are the only legal
 * `promptTemplate` values Studio ever posts.
 */
export const PRESET_TO_TEMPLATE_MAP: Record<string, ContentTemplateKey> = {
  'article-banner': ContentTemplateKey.IMAGE_BANNER,
  'cinematic-video': ContentTemplateKey.VIDEO_CINEMATIC,
  'influencer-photo': ContentTemplateKey.IMAGE_SUPER_MODEL,
  'influencer-video': ContentTemplateKey.VIDEO_INFLUENCER,
  'podcast-video': ContentTemplateKey.VIDEO_PODCAST,
  'product-ad-video': ContentTemplateKey.VIDEO_PRODUCT,
  'product-photo': ContentTemplateKey.IMAGE_PRODUCT,
  'social-media-video': ContentTemplateKey.VIDEO_SOCIAL,
  'super-model': ContentTemplateKey.IMAGE_SUPER_MODEL,
};

export function buildBaseGenerationPayload(
  promptData: PromptTextareaSchema & { isValid: boolean },
  modelKey: string,
  brandId: string,
): BaseGenerationPayload {
  const effectiveText = promptData.text?.trim() || '';
  const isAutoSelectModel = promptData.autoSelectModel === true;
  const brandingMode =
    promptData.brandingMode || (promptData.isBrandingEnabled ? 'brand' : 'off');

  return {
    action: promptData.action?.trim() || undefined,
    autoSelectModel: isAutoSelectModel,
    blacklist: promptData.blacklist || [],
    brand: brandId,
    brandingMode,
    camera: promptData.camera?.trim() || undefined,
    folder: promptData.folder || undefined,
    height: promptData.height || 1920,
    isBrandingEnabled: brandingMode === 'brand',
    lighting: promptData.lighting?.trim() || undefined,
    model: isAutoSelectModel ? undefined : modelKey,
    mood: promptData.mood?.trim() || undefined,
    outputs: promptData.outputs || 1,
    prioritize: promptData.prioritize ?? RouterPriority.BALANCED,
    promptTemplate: promptData.prompt_template
      ? PRESET_TO_TEMPLATE_MAP[promptData.prompt_template] ||
        promptData.prompt_template
      : undefined,
    references: promptData.references || [],
    scene: promptData.scene?.trim() || undefined,
    style: promptData.style?.trim() || undefined,
    subject: promptData.subject?.trim() || undefined,
    tags: promptData.tags || [],
    text: effectiveText,
    useTemplate: true,
    width: promptData.width || 1080,
  };
}

export function buildVideoPayload(
  basePayload: BaseGenerationPayload,
  promptData: PromptTextareaSchema & { isValid: boolean },
): VideoGenerationPayload {
  return {
    ...basePayload,
    cameraMovement: promptData.cameraMovement?.trim() || undefined,
    duration: promptData.duration || undefined,
    endFrame: promptData.endFrame?.trim() || undefined,
    fontFamily: promptData.fontFamily?.trim() || undefined,
    format:
      (promptData.format as IngredientFormat) || IngredientFormat.PORTRAIT,
    isAudioEnabled: promptData.isAudioEnabled ?? false,
    lens: promptData.lens?.trim() || undefined,
    resolution: promptData.resolution?.trim() || undefined,
    sounds: promptData.sounds || [],
    speech: promptData.speech?.trim() || undefined,
    videoReferences: promptData.videoReferences,
    audioReferences: promptData.audioReferences,
  };
}

export function buildImagePayload(
  basePayload: BaseGenerationPayload,
  promptData: PromptTextareaSchema & { isValid: boolean },
): ImageGenerationPayload {
  return {
    ...basePayload,
    // Crun images come back from its own quoted pipeline, which refuses a layer.
    ...(promptData.brandLayer && !basePayload.model?.startsWith('crun/')
      ? { brandLayer: promptData.brandLayer }
      : {}),
    format:
      (promptData.format as IngredientFormat) || IngredientFormat.PORTRAIT,
    ...(basePayload.model && isFlux3ImageModel(basePayload.model)
      ? { resolution: promptData.resolution }
      : {}),
    quality:
      basePayload.model &&
      isImageQualitySupported(basePayload.model, promptData.resolution)
        ? promptData.resolution
        : undefined,
  };
}

export function buildMusicPayload(
  promptData: PromptTextareaSchema & {
    instrumental?: boolean;
    isValid: boolean;
    lyrics?: string;
  },
  modelKey: string,
  duration?: number,
): MusicGenerationPayload {
  const effectiveText = promptData.text?.trim() || '';
  const isAutoSelectModel = promptData.autoSelectModel === true;
  const normalized = normalizeMusicSettings(
    isAutoSelectModel ? undefined : modelKey,
    { ...promptData, duration },
  );

  return {
    autoSelectModel: isAutoSelectModel,
    folder: promptData.folder || undefined,
    ...normalized,
    lyrics: normalized.lyrics?.trim() || undefined,
    label: `music-${Date.now()}`,
    model: isAutoSelectModel ? undefined : modelKey,
    outputs: promptData.outputs || 1,
    prioritize: promptData.prioritize ?? RouterPriority.BALANCED,
    style: promptData.style?.trim() || undefined,
    text: effectiveText,
  };
}

export function buildAvatarPayload(
  promptData: PromptTextareaSchema & { isValid: boolean },
  photoUrl?: string,
): AvatarGenerationPayload {
  const effectiveText = promptData.text?.trim() || '';

  return {
    ...(photoUrl ? { photoUrl } : { avatarId: promptData.avatarId }),
    speech: promptData.speech?.trim() || '',
    text: effectiveText,
    voiceId: promptData.voiceId,
  };
}

export function buildRepromptData(
  ingredient: IIngredient,
  categoryType: IngredientCategory,
  brandId: string,
  currentModels: IModel[],
): PromptTextareaSchema & { isValid: boolean } {
  const metadata: Record<string, unknown> =
    typeof ingredient.metadata === 'object' && ingredient.metadata !== null
      ? (ingredient.metadata as unknown as Record<string, unknown>)
      : {};

  const getMetadataValue = <T>(key: string, defaultValue: T): T => {
    const value = metadata[key];
    return typeof value === typeof defaultValue ? (value as T) : defaultValue;
  };

  /**
   * Optional string fields cannot go through `getMetadataValue` — a default of
   * `undefined` makes its `typeof` guard reject every stored string, silently
   * dropping the value on reprompt.
   */
  const getOptionalString = (key: string): string | undefined => {
    const value = metadata[key];
    return typeof value === 'string' && value ? value : undefined;
  };

  // Slots are stored on the prompt row (#8161); metadata only holds what older
  // generations recorded, so it wins and the prompt row fills in the rest.
  const storedPrompt = readStoredPromptRow(ingredient);
  const getSlot = (key: StudioPromptSlotKey): string | undefined =>
    getOptionalString(key) ?? readStoredSlotText(storedPrompt, key);
  const metadataSounds = Array.isArray(metadata.sounds)
    ? metadata.sounds.filter(
        (sound: unknown): sound is string => typeof sound === 'string',
      )
    : [];
  const metadataBlacklist = Array.isArray(metadata.blacklist)
    ? metadata.blacklist.filter(
        (item: unknown): item is string => typeof item === 'string',
      )
    : [];
  const storedList = (value: unknown): string[] =>
    Array.isArray(value)
      ? value.filter((entry): entry is string => typeof entry === 'string')
      : [];

  const isImageOrVideo =
    categoryType === IngredientCategory.IMAGE ||
    categoryType === IngredientCategory.VIDEO;

  const modelKey =
    ingredient.metadataModel ||
    getMetadataValue('model', '') ||
    currentModels[0]?.key ||
    '';

  return {
    action: getSlot('action'),
    blacklist:
      metadataBlacklist.length > 0
        ? metadataBlacklist
        : storedList(storedPrompt?.blacklists),
    brand: brandId,
    camera: getSlot('camera'),
    cameraMovement: getSlot('cameraMovement'),
    category: String(categoryType),
    duration:
      typeof metadata.duration === 'number' ? metadata.duration : undefined,
    fontFamily: getMetadataValue('fontFamily', ''),
    format:
      ingredient.ingredientFormat ||
      (isImageOrVideo ? IngredientFormat.PORTRAIT : ''),
    height: ingredient.metadataHeight || ingredient.height || 1920,
    isAudioEnabled: Boolean(metadata.isAudioEnabled),
    isValid: true,
    lens: getSlot('lens'),
    lighting: getSlot('lighting'),
    models: [modelKey],
    mood: getSlot('mood'),
    outputs: 1,
    quality: 'premium',
    references: Array.isArray(ingredient.references)
      ? ingredient.references.filter(
          (ref): ref is string => typeof ref === 'string',
        )
      : [],
    resolution: getOptionalString('resolution'),
    scene: getSlot('scene'),
    sounds:
      metadataSounds.length > 0
        ? metadataSounds
        : storedList(storedPrompt?.sounds),
    speech: getSlot('speech'),
    style: getOptionalString('style') ?? getSlot('style') ?? '',
    subject: getSlot('subject'),
    tags: Array.isArray(ingredient.tags)
      ? ingredient.tags
          .map((tag) => tag.key || tag.label || tag.id)
          .filter((key): key is string => typeof key === 'string')
      : [],
    text: ingredient.promptText || '',
    width: ingredient.metadataWidth || ingredient.width || 1080,
  };
}

/** Sends only the reviewed canonical input; legacy dimensions/seed/audio never leak. */
export function buildStudioCrunQuoteRequest({
  model,
  settings,
  promptText,
  references,
  brandId,
  requestedSkillSlugs,
  knowledge,
  harness = false,
}: BuildStudioCrunQuoteRequestProps): CrunImageQuoteRequest | null {
  const controls = model?.provider === 'crun' ? model.inputControls : undefined;
  if (
    !model ||
    !controls ||
    controls.mediaKind !== 'image' ||
    !settings.crunControls
  )
    return null;
  if (
    !controls ||
    settings.crunControls?.modelKey !== model?.key ||
    settings.crunControls.contractVersion !== controls.version ||
    !Number.isInteger(settings.outputs) ||
    settings.outputs < 1 ||
    settings.outputs > controls.maxOutputs ||
    new Set(references).size !== references.length ||
    (settings.crunControls.aspectRatio &&
      settings.crunControls.aspectRatio !== settings.aspectRatio)
  )
    return null;
  const clientControls = {
    ...controls,
    fields: Object.fromEntries(
      Object.entries(controls.fields).map(([key, field]) => [
        key,
        controls.referenceRoles[key] ? { ...field, format: undefined } : field,
      ]),
    ),
  };
  const values: Record<string, unknown> = {
    prompt: promptText.trim(),
    aspect_ratio: settings.aspectRatio,
    resolution: settings.resolution,
  };
  for (const field of Object.keys(controls.referenceRoles))
    values[field] = references;
  if (settings.crunControls.outputFormat)
    values.output_format = settings.crunControls.outputFormat;
  const normalized = normalizeCrunInput(clientControls, values);
  if (!normalized.isValid) return null;
  const resolution = normalized.input.resolution;
  const outputFormat = normalized.input.output_format;
  if (resolution !== '1K' && resolution !== '2K' && resolution !== '4K')
    return null;
  if (
    outputFormat !== undefined &&
    outputFormat !== 'png' &&
    outputFormat !== 'jpg'
  )
    return null;
  return {
    model: model.key,
    text: promptText.trim(),
    brandId,
    outputs: settings.outputs,
    references,
    crunControls: {
      contractVersion: controls.version,
      aspectRatio: settings.aspectRatio,
      resolution,
      ...(outputFormat ? { outputFormat } : {}),
    },
    brandingMode: settings.brandingMode,
    isBrandingEnabled: settings.brandingMode === 'brand',
    blacklist: settings.blacklist,
    useTemplate: true,
    harness,
    ...(settings.folder ? { folderId: settings.folder } : {}),
    ...(settings.promptTemplate
      ? {
          promptTemplate:
            PRESET_TO_TEMPLATE_MAP[settings.promptTemplate] ??
            settings.promptTemplate,
        }
      : {}),
    ...Object.fromEntries(
      [
        'camera',
        'style',
        'scene',
        'lighting',
        'mood',
        'lens',
        'subject',
        'action',
      ].flatMap((field) => {
        const value = settings[field as keyof StudioPlaygroundSettings];
        return typeof value === 'string' && value.trim()
          ? [[field, value.trim()]]
          : [];
      }),
    ),
    ...(requestedSkillSlugs?.length ? { requestedSkillSlugs } : {}),
    ...(knowledge ? { knowledge } : {}),
  };
}

export function buildStudioCrunVideoQuoteRequest({
  model,
  settings,
  promptText,
  references,
  endFrameId,
  parentId,
  brandId,
  requestedSkillSlugs,
  knowledge,
  harness = false,
}: BuildStudioCrunVideoQuoteRequestProps): CrunVideoQuoteRequest | null {
  const controls = model?.provider === 'crun' ? model.inputControls : undefined;
  const residual = settings.crunControls;
  if (
    !model ||
    !controls ||
    controls.mediaKind !== 'video' ||
    !residual ||
    references.length > 1 ||
    !Number.isInteger(settings.outputs) ||
    settings.outputs < 1 ||
    settings.outputs > controls.maxOutputs ||
    (parentId && parentId !== references[0])
  )
    return null;
  if (
    model.key !== 'crun/kling/v2-5-turbo-pro' &&
    model.key !== 'crun/google/veo3-1-fast-t2v'
  )
    return null;
  const normalized = normalizeCrunVideoDraft(controls, {
    modelKey: residual.modelKey,
    contractVersion: residual.contractVersion,
    prompt: promptText,
    duration: settings.duration,
    aspectRatio: settings.aspectRatio || undefined,
    resolution: settings.resolution || undefined,
    negativePrompt: residual.negativePrompt,
    guidanceScale: residual.guidanceScale,
    translatePrompt: residual.translatePrompt,
    startFrameId: references[0],
    endFrameId,
  });
  if (!normalized.isValid) return null;
  const {
    duration,
    resolution,
    aspect_ratio,
    negative_prompt,
    cfg_scale,
    translate_prompt,
  } = normalized.input;
  if (
    duration !== 5 &&
    duration !== 10 &&
    duration !== 4 &&
    duration !== 6 &&
    duration !== 8
  )
    return null;
  if (
    resolution !== undefined &&
    resolution !== '720p' &&
    resolution !== '1080p' &&
    resolution !== '4k'
  )
    return null;
  return {
    model: model.key,
    text: promptText.trim(),
    brandId,
    outputs: settings.outputs,
    references,
    ...(endFrameId ? { endFrame: endFrameId } : {}),
    ...(parentId ? { parentId } : {}),
    crunControls: {
      contractVersion: controls.version,
      duration,
      ...(typeof aspect_ratio === 'string'
        ? { aspectRatio: aspect_ratio }
        : {}),
      ...(resolution ? { resolution } : {}),
      ...(typeof negative_prompt === 'string'
        ? { negativePrompt: negative_prompt }
        : {}),
      ...(typeof cfg_scale === 'number' ? { guidanceScale: cfg_scale } : {}),
      ...(typeof translate_prompt === 'boolean'
        ? { translatePrompt: translate_prompt }
        : {}),
    },
    brandingMode: settings.brandingMode,
    isBrandingEnabled: settings.brandingMode === 'brand',
    blacklist: settings.blacklist,
    useTemplate: true,
    harness,
    ...(settings.folder ? { folderId: settings.folder } : {}),
    ...(settings.promptTemplate
      ? {
          promptTemplate:
            PRESET_TO_TEMPLATE_MAP[settings.promptTemplate] ??
            settings.promptTemplate,
        }
      : {}),
    ...Object.fromEntries(
      [
        'camera',
        'style',
        'scene',
        'lighting',
        'mood',
        'lens',
        'subject',
        'action',
      ].flatMap((field) => {
        const value = settings[field as keyof StudioPlaygroundSettings];
        return typeof value === 'string' && value.trim()
          ? [[field, value.trim()]]
          : [];
      }),
    ),
    ...(requestedSkillSlugs?.length ? { requestedSkillSlugs } : {}),
    ...(knowledge ? { knowledge } : {}),
  };
}
