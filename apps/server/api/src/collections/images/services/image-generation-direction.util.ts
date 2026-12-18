import type { CreateImageDto } from '@api/collections/images/dto/create-image.dto';
import { omitMentionedText } from '@api/services/generation-brief/omit-mentioned-text.util';
import type { MediaCreativeDirection } from '@api/services/prompt-enhancement/media-prompt-output.util';
import type { ImageGenerationBriefReference } from '@genfeedai/contracts/api-types/contracts/generation-brief.contract';
import { QWEN_IMAGE_MODEL_KEY } from '@genfeedai/contracts/api-types/contracts/generation-capability-profile.contract';
import type { ImageStructuredPrompt } from '@genfeedai/contracts/api-types/contracts/structured-asset-prompt.contract';
import type {
  GenerationBrandLayerRequest,
  GenerationHarnessReceipt,
} from '@genfeedai/contracts/interfaces';
import {
  humanizePromptToken,
  normalizeCanonicalStructuredPrompt,
  renderModelWirePrompt,
} from '@genfeedai/harness';

/** The Studio picks that steer a still, as the request carries them. */
export interface ImageDirectionInput {
  action?: string;
  blacklist?: string[];
  camera?: string;
  constraints?: string;
  continuity?: string;
  intent?: string;
  layout?: string;
  lens?: string;
  lighting?: string;
  mood?: string;
  scale?: string;
  scene?: string;
  style?: string;
  subject?: string;
  theme?: string;
}

/** Brief fields a compiler appends after the objective. */
export interface ImageBriefDirection {
  composition: string;
  subjects?: string[];
  visualDirection?: string;
}

export type ImageLockedSlots = Partial<
  Omit<ImageStructuredPrompt, 'assetType'>
>;

function clean(value: string | undefined): string | undefined {
  const trimmed = value?.trim();
  return trimmed ? humanizePromptToken(trimmed) : undefined;
}

function labeled(label: string, ...values: Array<string | undefined>) {
  const parts = values.map(clean).filter((part): part is string => !!part);
  return parts.length > 0 ? `${label}: ${parts.join(', ')}` : undefined;
}

/**
 * Extract explicit user-provided structured image slots (slugs humanized,
 * empty fields omitted) plus binding enhancer direction lines — matching
 * `buildVideoDirection` so Image and Video enhancement honor user picks equally.
 */
export function buildImageDirection(input: ImageDirectionInput): {
  enhancer: MediaCreativeDirection;
  lockedSlots: ImageLockedSlots;
} {
  const normalized = normalizeCanonicalStructuredPrompt({
    action: input.action,
    assetType: 'image',
    avoid: input.blacklist,
    camera: input.camera,
    constraints: input.constraints,
    continuity: input.continuity,
    intent: input.intent,
    layout: input.layout,
    lens: input.lens,
    lighting: input.lighting,
    mood: input.mood,
    scale: input.scale,
    scene: input.scene,
    style: input.style,
    subject: input.subject,
    theme: input.theme,
  });
  const { assetType: _assetType, ...lockedSlots } = normalized;

  const lines = [
    labeled('Subject', input.subject),
    labeled('Action', input.action),
    labeled('Setting', input.scene),
    labeled('Layout', input.layout),
    labeled('Scale', input.scale),
    labeled('Constraints', input.constraints),
    labeled('Continuity', input.continuity),
    labeled('Camera', input.camera, input.lens),
    labeled('Lighting', input.lighting),
    labeled('Style', input.style),
    labeled('Mood', input.mood),
    labeled('Theme', input.theme),
  ].filter((line): line is string => !!line);

  return {
    enhancer: { lines },
    lockedSlots,
  };
}

/**
 * The subject (with what it does) and the look the person picked, minus
 * whatever the objective already says in its own words.
 */
export function buildImageBriefDirection(
  input: ImageDirectionInput,
  objective: string,
): ImageBriefDirection {
  const subject = omitMentionedText(objective, [
    clean(input.subject),
    clean(input.action),
  ])
    .join(' ')
    .trim();
  const mood = omitMentionedText(objective, [clean(input.mood)])[0];
  const visualDirection = [
    clean(input.style),
    mood ? `${mood} mood` : undefined,
  ]
    .filter((part): part is string => !!part)
    .join(', ');

  const composition = [clean(input.camera), clean(input.lens)]
    .filter((part): part is string => !!part)
    .join(', ');

  return {
    composition,
    ...(subject ? { subjects: [subject] } : {}),
    ...(visualDirection ? { visualDirection } : {}),
  };
}

/**
 * Raw-mode (`harness: false`) prompt for images: preserves explicit user
 * structured picks cleanly while returning `originalPrompt` unchanged when no
 * picks were supplied.
 */
export function resolveRawImageDispatchPrompt(
  generationHarness: GenerationHarnessReceipt,
): string {
  const prompt = generationHarness.structuredPrompt
    ? renderModelWirePrompt(generationHarness.structuredPrompt, {
        lead: generationHarness.originalPrompt,
        supportsNegativePrompt: false,
      }).prompt
    : generationHarness.originalPrompt;
  return generationHarness.brandLayer
    ? withCleanPictureRule(prompt, generationHarness.brandLayer)
    : prompt;
}

/**
 * Asks the model for a picture the layer can sit on. It never repeats the
 * headline or names a font: a model that reads either tries to draw it.
 */
function withCleanPictureRule(
  prompt: string,
  { headline, logo }: GenerationBrandLayerRequest,
): string {
  const space = headline
    ? 'Keep the lower third calm and free of detail.'
    : 'Keep the corners calm and free of detail.';
  return [
    prompt.trim(),
    'A clean picture with no logos, no lettering and no watermark.',
    headline && logo ? `${space} Keep the top corners calm too.` : space,
  ].join('\n\n');
}

/**
 * Records the layer the request asked for and asks the model for a clean
 * picture. A request for neither a logo nor a headline changes nothing.
 */
export function requestBrandLayer(
  generationHarness: GenerationHarnessReceipt,
  request: GenerationBrandLayerRequest | undefined,
): void {
  const headline = request?.headline?.trim();
  if (!request?.logo && !headline) return;
  const brandLayer = {
    ...(headline ? { headline } : {}),
    ...(request?.logo ? { logo: true } : {}),
  };
  generationHarness.enhancedPrompt = withCleanPictureRule(
    generationHarness.enhancedPrompt,
    brandLayer,
  );
  generationHarness.brandLayer = {
    ...brandLayer,
    status: 'pending',
    version: 1,
  };
}

/** Assemble the canonical brief-compiler input for an image generation request. */
export function buildImageBriefRunInput(params: {
  createImageDto: CreateImageDto;
  generationHarness: GenerationHarnessReceipt;
  height: number;
  model: string;
  referenceIds: string[];
  runReferences?: readonly ImageGenerationBriefReference[];
  style?: string;
  width: number;
}) {
  const avoid = [
    ...(params.createImageDto.blacklist ?? []),
    ...(params.createImageDto.negativePrompt
      ? [params.createImageDto.negativePrompt]
      : []),
    ...(params.generationHarness.negativePrompt &&
    params.model === QWEN_IMAGE_MODEL_KEY
      ? [params.generationHarness.negativePrompt]
      : []),
  ];
  const isStructuredApplied =
    params.generationHarness.status === 'applied' &&
    Boolean(params.generationHarness.structuredPrompt);
  const direction = isStructuredApplied
    ? { composition: '' }
    : buildImageBriefDirection(
        {
          ...params.createImageDto,
          style: params.style || params.createImageDto.style,
        },
        params.generationHarness.enhancedPrompt,
      );

  return {
    avoid,
    brandingMode: params.createImageDto.brandingMode,
    composition: direction.composition,
    fidelityMode: params.createImageDto.fidelityMode,
    height: params.height,
    isBrandingEnabled: params.createImageDto.isBrandingEnabled,
    lighting: isStructuredApplied ? undefined : params.createImageDto.lighting,
    model: params.model,
    objective: params.generationHarness.enhancedPrompt,
    quality: params.createImageDto.quality,
    referenceIds: params.referenceIds,
    references: params.runReferences,
    resolution: params.createImageDto.resolution,
    scene: isStructuredApplied ? undefined : params.createImageDto.scene,
    seed: params.createImageDto.seed,
    subjects: direction.subjects,
    surface: 'studio' as const,
    transparentBackground: params.createImageDto.transparentBackground,
    visualDirection: direction.visualDirection,
    width: params.width,
  };
}
