import { adaptBeatApiVideoRequest } from '@api/collections/models/utils/beatapi-video-offer.util';
import { adaptFalHappyWanRequest } from '@api/collections/models/utils/fal-happy-wan-offer.util';
import { mapFalImageStandbyInput } from '@api/collections/models/utils/fal-image-standby-offer.util';
import { adaptFalKlingV3Request } from '@api/collections/models/utils/fal-kling-v3-offer.util';
import { adaptFliqSeedanceRequest } from '@api/collections/models/utils/fliq-seedance-offer.util';
import { adaptFliqSeedreamRequest } from '@api/collections/models/utils/fliq-seedream-offer.util';
import { mapHeyGenVideoOffer } from '@api/collections/models/utils/heygen-video-offer.util';
import {
  hasMediaOfferMapping,
  mapMediaOfferInput,
} from '@api/collections/models/utils/media-offer-input.util';
import { adaptReplicateGptImageRequest } from '@api/collections/models/utils/replicate-gpt-image-offer.util';
import type { ModelCreditQuoteInput } from '@api/helpers/utils/credits/model-credit-quote.util';
import {
  HEYGEN_VIDEO_OFFER,
  KLING_45_OFFER,
} from '@genfeedai/contracts/constants';
import { isRecord } from '@genfeedai/utils/data/extract.util';
import { z } from 'zod';

export const KLING_45_FAL_TEXT = 'kling/v4.5-preview/text-to-video';
export const KLING_45_FAL_IMAGE = 'kling/v4.5-preview/image-to-video';

const kling45ReplicateInput = z.strictObject({
  prompt: z.string().min(1),
  duration: z.number().int().min(3).max(45),
  resolution: z.enum(['480p', '1080p']),
  aspect_ratio: z.enum(['16:9', '9:16', '1:1', '21:9']).optional(),
  start_image: z.url().optional(),
  end_image: z.url().optional(),
});

/** The two APIs take sound direction in the prompt. Only fal accepts a last frame alone. */
function mapKling45Input(request: ModelCreditQuoteInput, endpoint: string) {
  const input = request.providerInput;
  if (
    !input ||
    request.selectors?.audio === false ||
    request.selectors?.generate_audio === false
  )
    return null;
  if (endpoint === KLING_45_OFFER.endpoint) {
    // The fal adapter sets its safety checker on by default. An explicit opt-out
    // has no Replicate equivalent. Never forward provider-specific controls.
    const { start_image_url, end_image_url, enable_safety_checker, ...rest } =
      input;
    if (enable_safety_checker !== undefined && enable_safety_checker !== true)
      return null;
    if (end_image_url && !start_image_url) return null;
    const result = kling45ReplicateInput.safeParse({
      ...rest,
      ...(start_image_url !== undefined
        ? { start_image: start_image_url }
        : {}),
      ...(end_image_url !== undefined ? { end_image: end_image_url } : {}),
    });
    return result.success ? result.data : null;
  }
  const parsed = kling45ReplicateInput.safeParse(input);
  if (!parsed.success) return null;
  const { start_image, end_image, aspect_ratio, ...fields } = parsed.data;
  if (end_image && !start_image) return null;
  return {
    ...fields,
    enable_safety_checker: true,
    ...(start_image
      ? {
          start_image_url: start_image,
          ...(end_image ? { end_image_url: end_image } : {}),
        }
      : { aspect_ratio: aspect_ratio ?? '16:9' }),
  };
}

const ALIASES = [
  ['audio', 'generate_audio', 'sound'],
  ['duration', 'seconds'],
  ['image', 'image_url', 'start_image', 'start_image_url'],
  ['end_image', 'end_image_url', 'last_frame', 'end_frame'],
  ['images', 'image_urls', 'input_images'],
  ['num_outputs', 'num_images'],
  ['quality', 'resolution'],
] as const;

/**
 * Refuse an offer rather than silently dropping a feature the user requested.
 * `offer.endpoint` selects a hand-reviewed adapter for providers that split
 * one model across several endpoints (fal Kling v3).
 */
export function mapProviderOfferInput(
  schema: unknown,
  request: ModelCreditQuoteInput,
  offer?: { endpoint?: string | null; provider?: string },
): Record<string, unknown> | null {
  if (offer?.endpoint === KLING_45_FAL_TEXT)
    return mapKling45Input(request, offer.endpoint);
  if (offer?.endpoint === KLING_45_OFFER.endpoint) {
    const mapped = mapKling45Input(request, offer.endpoint);
    if (!mapped) return null;
    request = { ...request, providerInput: mapped };
  }
  if (!isRecord(schema) || !isRecord(schema.properties)) return null;
  if (offer?.endpoint && hasMediaOfferMapping(offer.endpoint)) {
    const mapped = mapMediaOfferInput(offer.endpoint, request);
    if (!mapped) return null;
    request = { ...request, providerInput: mapped };
  }
  const falImage = mapFalImageStandbyInput(
    offer?.endpoint,
    request.providerInput,
  );
  if (falImage === null) return null;
  if (falImage) request = { ...request, providerInput: falImage };
  if (offer?.provider === 'heygen') {
    if (offer.endpoint !== HEYGEN_VIDEO_OFFER.endpoint) return null;
    const mapped = mapHeyGenVideoOffer(request.providerInput);
    if (!mapped) return null;
    request = { ...request, providerInput: mapped };
  }
  if (offer?.provider === 'beatapi') {
    const adapted = adaptBeatApiVideoRequest(offer.endpoint, request);
    if (!adapted) return null;
    request = adapted;
  }
  const falHappyWan = adaptFalHappyWanRequest(offer?.endpoint, request);
  if (falHappyWan === null) return null;
  if (falHappyWan) request = falHappyWan;
  const falKling = adaptFalKlingV3Request(offer?.endpoint, request);
  if (falKling === null) return null;
  if (falKling) request = falKling;
  const fliqSeedance = adaptFliqSeedanceRequest(offer?.endpoint, request);
  if (fliqSeedance === null) return null;
  if (fliqSeedance) request = fliqSeedance;
  const fliqSeedream = adaptFliqSeedreamRequest(offer?.endpoint, request);
  if (fliqSeedream === null) return null;
  if (fliqSeedream) request = fliqSeedream;
  const replicateGptImage = adaptReplicateGptImageRequest(
    offer?.endpoint,
    request,
  );
  if (replicateGptImage === null) return null;
  if (replicateGptImage) request = replicateGptImage;
  const properties = schema.properties;
  const input: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(request.providerInput ?? {})) {
    const aliases = ALIASES.find((group) =>
      group.some((field) => field === key),
    );
    const target = Object.hasOwn(properties, key)
      ? key
      : aliases?.find((field) => Object.hasOwn(properties, field));
    if (!target) return null;
    input[target] = value;
  }
  for (const [key, value] of Object.entries({
    duration: request.duration,
    width: request.width,
    height: request.height,
    ...request.selectors,
  })) {
    if (value === undefined) continue;
    const aliases = ALIASES.find((group) =>
      group.some((field) => field === key),
    );
    const target = Object.hasOwn(properties, key)
      ? key
      : aliases?.find((field) => Object.hasOwn(properties, field));
    if (target && input[target] === undefined) input[target] = value;
  }
  for (const [key, property] of Object.entries(properties)) {
    if (isRecord(property) && input[key] === undefined) {
      if (property.const !== undefined) input[key] = property.const;
      else if (property.default !== undefined) input[key] = property.default;
    }
  }
  try {
    const result = z.fromJSONSchema(schema).safeParse(input);
    if (!result.success || !isRecord(result.data)) return null;
    if (offer?.endpoint === KLING_45_OFFER.endpoint && result.data.start_image)
      delete result.data.aspect_ratio;
    return result.data;
  } catch {
    return null;
  }
}
