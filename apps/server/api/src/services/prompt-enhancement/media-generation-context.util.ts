import type { MediaGenerationContext } from '@api/services/prompt-enhancement/media-prompt-output.util';

function gcd(a: number, b: number): number {
  return b === 0 ? a : gcd(b, a % b);
}

function ratioFromSize(width?: number, height?: number): string | undefined {
  if (!width || !height || width <= 0 || height <= 0) return undefined;
  const divisor = gcd(Math.round(width), Math.round(height));
  return `${Math.round(width) / divisor}:${Math.round(height) / divisor}`;
}

/** The request fields that say what is attached to a video generation. */
export interface VideoGenerationContextSource {
  duration?: number;
  endFrame?: string;
  height?: number;
  references?: readonly string[];
  referenceUse?: 'identity' | 'start_frame';
  videoReferences?: readonly string[];
  width?: number;
}

/**
 * What a video request attaches, for the enhancer (#12697). A single request
 * carries no per-image role, so the first reference is the start frame unless
 * the request says the images are identity references, and the others are
 * plain references.
 */
export function buildVideoGenerationContext(
  source: VideoGenerationContextSource,
): MediaGenerationContext {
  const references = source.references ?? [];
  const isIdentity = source.referenceUse === 'identity';
  const hasStartFrame = references.length > 0 && !isIdentity;
  const sent = hasStartFrame ? references.slice(1) : references;
  const aspectRatio = ratioFromSize(source.width, source.height);
  return {
    ...(sent.length > 0
      ? {
          references: sent.map(() => ({
            role: isIdentity
              ? 'a character or style reference'
              : 'a reference image',
          })),
        }
      : {}),
    ...(hasStartFrame ? { hasStartFrame } : {}),
    ...(source.endFrame ? { hasEndFrame: true } : {}),
    ...(source.videoReferences?.length
      ? { referenceVideoCount: source.videoReferences.length }
      : {}),
    ...(source.duration ? { durationSeconds: source.duration } : {}),
    ...(aspectRatio ? { aspectRatio } : {}),
  };
}

/** The request fields that say what is attached to an image generation. */
export interface ImageGenerationContextSource {
  aspectRatio?: string;
  references?: readonly string[];
}

export function buildImageGenerationContext(
  source: ImageGenerationContextSource,
): MediaGenerationContext {
  const references = source.references ?? [];
  return {
    ...(references.length > 0
      ? {
          references: references.map(() => ({ role: 'a reference image' })),
        }
      : {}),
    ...(source.aspectRatio?.trim()
      ? { aspectRatio: source.aspectRatio.trim() }
      : {}),
  };
}
