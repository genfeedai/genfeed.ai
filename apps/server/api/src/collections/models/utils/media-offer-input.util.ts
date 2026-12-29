import {
  mapReviewedOfferInput,
  type ReviewedOfferMapping,
} from '@api/collections/models/utils/reviewed-offer-mapping.util';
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

const noReferences = {
  reference_audio_urls: z.tuple([]),
  reference_image_urls: z.tuple([]),
  reference_video_urls: z.tuple([]),
};
// Both providers take the canvas from the start frame, not from the ratio.
const frameSetsRatio = { aspect_ratio: z.unknown() };

const WHOLE_SECONDS = /^\d+$/;
/** How fal prompts name a reference picture; Replicate reads `[Image1]`. */
const FAL_IMAGE_MENTION = /@Image(\d+)\b/g;

type MediaEndpoint =
  (typeof MEDIA_OFFERS)[keyof typeof MEDIA_OFFERS]['endpoint'];
type MediaOfferMapping = ReviewedOfferMapping & {
  /** The endpoint always adds sound, so a silent request cannot use it. */
  isAlwaysWithSound?: boolean;
  /** Pictures counted by the quote have a field on this endpoint. */
  hasReferences?: boolean;
};

// Closed, reviewed intersections. Persist the same limits used at quote time,
// even when discovery later replaces a provider's full input schema.
export const MEDIA_OFFER_MAPPINGS = {
  [MEDIA_OFFERS.KLING_V4_TEXT.endpoint]: {
    schema: z.strictObject({ ...kling, aspect_ratio: ratio }),
    defaults: { resolution: '1080p' },
    isAlwaysWithSound: true,
  },
  [MEDIA_OFFERS.KLING_V4_IMAGE.endpoint]: {
    schema: z.strictObject({
      ...kling,
      start_image_url: url,
      end_image_url: url.optional(),
    }),
    rename: { start_image: 'start_image_url', end_image: 'end_image_url' },
    defaults: { resolution: '1080p' },
    implied: frameSetsRatio,
    isAlwaysWithSound: true,
    hasReferences: true,
  },
  [MEDIA_OFFERS.KLING_V4_FLASH_TEXT.endpoint]: {
    schema: z.strictObject({ ...flash, aspect_ratio: ratio }),
    defaults: { resolution: '720p' },
    isAlwaysWithSound: true,
  },
  [MEDIA_OFFERS.KLING_V4_FLASH_IMAGE.endpoint]: {
    schema: z.strictObject({ ...flash, start_image_url: url }),
    rename: { start_image: 'start_image_url' },
    defaults: { resolution: '720p' },
    implied: frameSetsRatio,
    isAlwaysWithSound: true,
    hasReferences: true,
  },
  [MEDIA_OFFERS.H3_TEXT.endpoint]: {
    schema: z.strictObject({
      ...h3,
      aspect_ratio: ratio.or(z.enum(['4:3', '3:4'])),
    }),
    rename: { ratio: 'aspect_ratio' },
    defaults: { resolution: '2K' },
    implied: noReferences,
    isAlwaysWithSound: true,
  },
  [MEDIA_OFFERS.H3_IMAGE.endpoint]: {
    schema: z.strictObject({
      ...h3,
      image_url: url,
      end_image_url: url.optional(),
    }),
    rename: {
      first_frame_image: 'image_url',
      last_frame_image: 'end_image_url',
    },
    defaults: { resolution: '2K' },
    implied: { ...noReferences, ratio: z.literal('adaptive') },
    isAlwaysWithSound: true,
    hasReferences: true,
  },
  [MEDIA_OFFERS.GEMINI_OMNI_FLASH.endpoint]: {
    schema: z.strictObject({
      prompt: z.string().min(1).max(20000),
      duration: z.int().min(3).max(15),
      resolution: z.enum(['360p', '720p', '1080p', '4k']),
      aspect_ratio: z.enum(['16:9', '9:16']),
    }),
    defaults: { aspect_ratio: '16:9' },
    isAlwaysWithSound: true,
  },
  // Reads the request `prepareFalVideoDispatch` builds for Seedance 2.6.
  [MEDIA_OFFERS.SEEDANCE_2_6.endpoint]: {
    schema: z.strictObject({
      prompt: z.string().min(1),
      duration: z.int().min(4).max(30),
      resolution: z.enum(['720p', '4k']),
      aspect_ratio: ratio.or(z.enum(['4:3', '3:4', 'adaptive'])),
      generate_audio: z.boolean(),
      image: url.optional(),
      last_frame_image: url.optional(),
      reference_images: z.array(url).min(1).max(30).optional(),
    }),
    rename: {
      image_url: 'image',
      end_image_url: 'last_frame_image',
      image_urls: 'reference_images',
    },
    convert: {
      // Both take the shape from the first frame, under another name.
      aspect_ratio: (value) => (value === 'auto' ? 'adaptive' : value),
      duration: (value) =>
        typeof value === 'string' && WHOLE_SECONDS.test(value)
          ? Number(value)
          : value,
      prompt: (value, native) =>
        native.image_urls !== undefined && typeof value === 'string'
          ? value.replace(FAL_IMAGE_MENTION, '[Image$1]')
          : value,
    },
    hasReferences: true,
  },
} satisfies Record<MediaEndpoint, MediaOfferMapping>;

export function hasMediaOfferMapping(
  endpoint: string,
): endpoint is MediaEndpoint {
  return Object.hasOwn(MEDIA_OFFER_MAPPINGS, endpoint);
}

/**
 * The native input is what the customer asked for. Quote selectors are not
 * compared with it: some only name a price tier (`model_variant`), and others
 * hold the value from before the native builder adjusted it.
 */
export function mapMediaOfferInput(
  endpoint: MediaEndpoint,
  request: ModelCreditQuoteInput,
) {
  const mapping: MediaOfferMapping = MEDIA_OFFER_MAPPINGS[endpoint];
  if (
    !request.providerInput ||
    request.inputDuration ||
    (request.references && !mapping.hasReferences) ||
    (mapping.isAlwaysWithSound &&
      (request.selectors?.audio === false ||
        request.selectors?.generate_audio === false))
  )
    return null;
  return mapReviewedOfferInput(mapping, request.providerInput);
}
