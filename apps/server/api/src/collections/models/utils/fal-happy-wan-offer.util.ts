import type { ModelCreditQuoteInput } from '@api/helpers/utils/credits/model-credit-quote.util';

type HappyWanMode = 'image' | 'reference' | 'text';

/**
 * The fal endpoints that serve Replicate's `alibaba/happywan`, keyed by
 * endpoint. Reviewed equivalence against fal's live OpenAPI and Replicate's
 * schema (2026-12-08), never inferred from endpoint names.
 */
const FAL_HAPPY_WAN_OFFERS: Readonly<Record<string, HappyWanMode>> = {
  'alibaba/happy-wan/image-to-video': 'image',
  'alibaba/happy-wan/reference-to-video': 'reference',
  'alibaba/happy-wan/text-to-video': 'text',
};

function hasNonEmptyString(value: unknown): boolean {
  return typeof value === 'string' && value.trim().length > 0;
}

function hasNonEmptyArray(value: unknown): boolean {
  return Array.isArray(value) && value.length > 0;
}

/**
 * Translate a Replicate `alibaba/happywan` request for one fal Happy Wan
 * endpoint.
 *
 * Returns `undefined` when the endpoint is not a fal Happy Wan offer (the
 * generic mapper applies), `null` when this endpoint cannot serve the request
 * (wrong mode, unsupported video/audio references, edit/extend task, or blank
 * prompt), and the adapted request otherwise.
 */
export function adaptFalHappyWanRequest(
  endpoint: string | null | undefined,
  request: ModelCreditQuoteInput,
): ModelCreditQuoteInput | null | undefined {
  const offerMode = endpoint ? FAL_HAPPY_WAN_OFFERS[endpoint] : undefined;
  if (!offerMode) return undefined;
  if (!request.providerInput) return null;

  const native: Record<string, unknown> = { ...request.providerInput };

  // fal requires a non-blank prompt on every Happy Wan endpoint.
  if (!hasNonEmptyString(native.prompt)) return null;

  // Input video and audio references (and edit/extend) are not offered on
  // these fal routes so input-video billing stays excluded.
  if (
    hasNonEmptyArray(native.reference_videos) ||
    hasNonEmptyArray(native.reference_audios)
  )
    return null;
  if (native.task_type === 'edit' || native.task_type === 'extend') return null;

  const hasFirstFrame = hasNonEmptyString(native.first_frame_image);
  const hasLastFrame = hasNonEmptyString(native.last_frame_image);
  const hasFrames = hasFirstFrame || hasLastFrame;
  const hasReferenceImages = hasNonEmptyArray(native.reference_images);

  if (hasFrames && hasReferenceImages) return null;

  const requestMode: HappyWanMode = hasReferenceImages
    ? 'reference'
    : hasFrames
      ? 'image'
      : 'text';
  if (requestMode !== offerMode) return null;

  delete native.task_type;
  delete native.reference_videos;
  delete native.reference_audios;

  if (native.first_frame_image !== undefined) {
    if (hasFirstFrame) native.start_image_url = native.first_frame_image;
    delete native.first_frame_image;
  }
  if (native.last_frame_image !== undefined) {
    if (hasLastFrame) native.end_image_url = native.last_frame_image;
    delete native.last_frame_image;
  }
  if (native.reference_images !== undefined) {
    if (hasReferenceImages)
      native.reference_image_urls = native.reference_images;
    delete native.reference_images;
  }

  // Replicate uses -1 for auto-duration; fal accepts integer 2..45 or null.
  // Reject auto-duration because quoting needs a known output length.
  if (native.duration === -1 || native.duration === null) return null;

  if (native.generate_audio !== undefined) {
    native.audio = native.generate_audio;
    delete native.generate_audio;
  } else if (native.audio === undefined) {
    native.audio = true;
  }

  return { ...request, providerInput: native };
}
