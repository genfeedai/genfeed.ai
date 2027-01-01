import { resolveStudioAspectDimensions } from '@genfeedai/contracts/constants/generation-dimensions.constant';
import type { ExecutableNode } from '../../types';

export interface MediaGenerationResolverRequest {
  model: string;
  params: Record<string, unknown>;
}

function request(
  config: Record<string, unknown>,
  params: Record<string, unknown>,
): MediaGenerationResolverRequest {
  if (config.model === undefined)
    throw new Error('Missing required config: model');
  return {
    model: config.model as string,
    params: Object.fromEntries(
      Object.entries(params).filter(([, value]) => value !== undefined),
    ),
  };
}

/** The main image first, then extra references, wired as one value or a list. */
function imageReferences(
  config: Record<string, unknown>,
  inputs: ReadonlyMap<string, unknown>,
): unknown[] | undefined {
  const references = [
    inputs.get('image') ?? config.image,
    inputs.get('references') ?? config.references,
  ]
    .flat()
    .filter(Boolean);
  return references.length > 0 ? references : undefined;
}

/** Pure input precedence shared by executor dispatch and financial preparation. */
export function buildImageGenerationResolverRequest(
  node: ExecutableNode,
  inputs: ReadonlyMap<string, unknown>,
): MediaGenerationResolverRequest {
  const config = node.config;
  return request(config, {
    brandId: config.brandId ?? undefined,
    cfg: config.cfg ?? undefined,
    faceImage: inputs.get('faceImage') ?? config.faceImage ?? undefined,
    height: config.height ?? 1024,
    negativePrompt: config.negativePrompt ?? undefined,
    prompt: inputs.get('prompt') ?? config.prompt ?? '',
    references: imageReferences(config, inputs),
    resolution: config.resolution ?? undefined,
    seed: config.seed ?? undefined,
    steps: config.steps ?? undefined,
    strength: config.strength ?? undefined,
    style: config.style ?? undefined,
    width: config.width ?? 1024,
  });
}

const ASPECT_RATIO = /^\d+:\d+$/;
const VIDEO_LONG_EDGE = 1920;

/** The size of the named format. Without one the video is filmed wide. */
function videoDimensions(aspectRatio: unknown): {
  height: number;
  width: number;
} {
  return resolveStudioAspectDimensions(
    typeof aspectRatio === 'string' && ASPECT_RATIO.test(aspectRatio)
      ? aspectRatio
      : '16:9',
    VIDEO_LONG_EDGE,
  );
}

/** Preserve the exact video resolver request, including its optional duration. */
export function buildVideoGenerationResolverRequest(
  node: ExecutableNode,
  inputs: ReadonlyMap<string, unknown>,
): MediaGenerationResolverRequest {
  const config = node.config;
  const image = inputs.get('image') ?? config.image ?? undefined;
  const videoReference =
    inputs.get('videoReference') ?? config.videoReference ?? undefined;
  // Catalog workflows author `aspectRatio`; the provider field is `aspect_ratio`.
  const aspectRatio = config.aspect_ratio ?? config.aspectRatio ?? undefined;
  const dimensions = videoDimensions(aspectRatio);
  return request(config, {
    actionVerb: config.actionVerb ?? undefined,
    brandId: config.brandId ?? undefined,
    duration: config.duration ?? undefined,
    height: config.height ?? dimensions.height,
    identityReferences: config.identityReferences ?? undefined,
    lastFrame: inputs.get('lastFrame') ?? config.lastFrame ?? undefined,
    negativePrompt: config.negativePrompt ?? undefined,
    parentIngredientId: config.parentIngredientId ?? undefined,
    prompt: inputs.get('prompt') ?? config.prompt ?? '',
    references: image ? [image] : undefined,
    seed: config.seed ?? undefined,
    videoReferences: videoReference ? [videoReference] : undefined,
    task: config.task ?? undefined,
    resolution: config.resolution ?? undefined,
    aspect_ratio: aspectRatio,
    generate_audio: config.generate_audio ?? undefined,
    draft: config.draft ?? undefined,
    sourceEvidence: config.sourceEvidence ?? undefined,
    frameIngredientId: config.frameIngredientId ?? undefined,
    width: config.width ?? dimensions.width,
  });
}

/**
 * Motion control moves a character image with the motion of one reference
 * video. Only the fields the provider honors are read, so an authored duration
 * or aspect ratio never reaches preparation as if it were applied.
 */
export function buildMotionControlResolverRequest(
  node: ExecutableNode,
  inputs: ReadonlyMap<string, unknown>,
): MediaGenerationResolverRequest {
  const config = node.config;
  const image = inputs.get('image') ?? config.image ?? undefined;
  const video = inputs.get('video') ?? config.video ?? undefined;
  return request(config, {
    brandId: config.brandId ?? undefined,
    characterOrientation: config.characterOrientation ?? undefined,
    keepOriginalSound: config.keepOriginalSound ?? undefined,
    prompt: inputs.get('prompt') ?? config.prompt ?? '',
    qualityMode: config.qualityMode ?? undefined,
    references: image ? [image] : undefined,
    videoReferences: video ? [video] : undefined,
  });
}
