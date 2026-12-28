import type { ModelCreditQuoteInput } from '@api/helpers/utils/credits/model-credit-quote.util';
import { MEDIA_OFFERS } from '@genfeedai/contracts/constants';
import { z } from 'zod';

const url = z.url({ protocol: /^https$/ });
const ratio = z.enum(['16:9', '9:16', '1:1', '21:9']);
const kling = {
  prompt: z.string().min(1).max(26000),
  duration: z.int().min(3).max(30),
  resolution: z.enum(['720p', '1080p']),
};
const flash = {
  ...kling,
  duration: z.int().min(3).max(20),
  resolution: z.literal('720p'),
};
const h3 = {
  prompt: z.string().min(1).max(50000),
  duration: z.int().min(5).max(15),
  resolution: z.enum(['768P', '2K']),
};

// Closed, reviewed intersections. Persist the same limits used at quote time,
// even when discovery later replaces a provider's full input schema.
export const MEDIA_OFFER_INPUTS = {
  [MEDIA_OFFERS.KLING_V4_TEXT.endpoint]: z.strictObject({
    ...kling,
    aspect_ratio: ratio,
  }),
  [MEDIA_OFFERS.KLING_V4_IMAGE.endpoint]: z.strictObject({
    ...kling,
    start_image_url: url,
    end_image_url: url.optional(),
  }),
  [MEDIA_OFFERS.KLING_V4_FLASH_TEXT.endpoint]: z.strictObject({
    ...flash,
    aspect_ratio: ratio,
  }),
  [MEDIA_OFFERS.KLING_V4_FLASH_IMAGE.endpoint]: z.strictObject({
    ...flash,
    start_image_url: url,
  }),
  [MEDIA_OFFERS.H3_TEXT.endpoint]: z.strictObject({
    ...h3,
    aspect_ratio: ratio.or(z.enum(['4:3', '3:4'])),
  }),
  [MEDIA_OFFERS.H3_IMAGE.endpoint]: z.strictObject({
    ...h3,
    image_url: url,
    end_image_url: url.optional(),
  }),
  [MEDIA_OFFERS.GEMINI_OMNI_FLASH.endpoint]: z.strictObject({
    prompt: z.string().min(1).max(20000),
    duration: z.int().min(3).max(15),
    resolution: z.enum(['360p', '720p', '1080p', '4k']),
    aspect_ratio: z.enum(['16:9', '9:16']),
  }),
  [MEDIA_OFFERS.SEEDANCE_2_6.endpoint]: z.strictObject({
    prompt: z.string().min(1),
    duration: z.int().min(4).max(30),
    resolution: z.enum(['720p', '4k']),
    aspect_ratio: ratio.or(z.enum(['4:3', '3:4', 'adaptive'])),
    generate_audio: z.boolean(),
    image: url.optional(),
    last_frame_image: url.optional(),
    reference_images: z.array(url).min(1).max(30).optional(),
  }),
};

const WHOLE_SECONDS = /^\d+$/;
/** How fal prompts name a reference picture; Replicate reads `[Image1]`. */
const FAL_IMAGE_MENTION = /@Image(\d+)\b/g;

/** The request `prepareFalVideoDispatch` builds for Seedance 2.6 on fal. */
function mapSeedance26(input: Record<string, unknown>) {
  const { image_url, end_image_url, image_urls, ...fields } = input;
  const { aspect_ratio, duration, prompt } = fields;
  return {
    ...fields,
    // Both take the shape from the first frame, under another name.
    aspect_ratio: aspect_ratio === 'auto' ? 'adaptive' : aspect_ratio,
    duration:
      typeof duration === 'string' && WHOLE_SECONDS.test(duration)
        ? Number(duration)
        : duration,
    prompt:
      image_urls !== undefined && typeof prompt === 'string'
        ? prompt.replace(FAL_IMAGE_MENTION, '[Image$1]')
        : prompt,
    ...(image_url !== undefined ? { image: image_url } : {}),
    ...(end_image_url !== undefined ? { last_frame_image: end_image_url } : {}),
    ...(image_urls !== undefined ? { reference_images: image_urls } : {}),
  };
}

export function mapMediaOfferInput(
  endpoint: string,
  request: ModelCreditQuoteInput,
) {
  const input = request.providerInput;
  if (input && endpoint === MEDIA_OFFERS.SEEDANCE_2_6.endpoint) {
    if (request.inputDuration) return null;
    const parsed = MEDIA_OFFER_INPUTS[endpoint].safeParse(mapSeedance26(input));
    return parsed.success ? parsed.data : null;
  }
  if (
    !input ||
    request.inputDuration ||
    request.selectors?.audio === false ||
    request.selectors?.generate_audio === false
  )
    return null;
  const schema =
    MEDIA_OFFER_INPUTS[endpoint as keyof typeof MEDIA_OFFER_INPUTS];
  if (!schema) return null;
  let mapped: Record<string, unknown>;
  if (endpoint.startsWith('kling/')) {
    const { start_image, end_image, aspect_ratio, resolution, ...fields } =
      input;
    if (request.references && !start_image) return null;
    // Replicate ignores the text aspect ratio on a start frame. Both image
    // endpoints take the canvas from that frame.
    mapped = {
      ...fields,
      resolution:
        resolution ?? (endpoint.includes('/flash/') ? '720p' : '1080p'),
      ...(start_image !== undefined
        ? { start_image_url: start_image }
        : { aspect_ratio }),
      ...(end_image !== undefined ? { end_image_url: end_image } : {}),
    };
  } else if (endpoint.startsWith('minimax/')) {
    const {
      first_frame_image,
      last_frame_image,
      ratio,
      resolution,
      ...fields
    } = input;
    for (const field of [
      'reference_audio_urls',
      'reference_video_urls',
      'reference_image_urls',
    ]) {
      if (Array.isArray(fields[field]) && !fields[field].length)
        delete fields[field];
    }
    if (request.references && !first_frame_image) return null;
    if (first_frame_image && ratio !== undefined && ratio !== 'adaptive')
      return null;
    mapped = {
      ...fields,
      resolution: resolution ?? '2K',
      ...(first_frame_image !== undefined
        ? { image_url: first_frame_image }
        : { aspect_ratio: ratio }),
      ...(last_frame_image !== undefined
        ? { end_image_url: last_frame_image }
        : {}),
    };
  } else {
    if (request.references) return null;
    mapped = { aspect_ratio: '16:9', ...input };
  }
  const parsed = schema.safeParse(mapped);
  return parsed.success ? parsed.data : null;
}
