import {
  mapReviewedOfferInput,
  type ReviewedOfferMapping,
} from '@api/collections/models/utils/reviewed-offer-mapping.util';
import {
  FAL_IMAGE_STANDBY_OFFERS,
  FLUX_3_ASPECT_RATIOS,
  FLUX_3_RESOLUTIONS,
} from '@genfeedai/contracts/constants';
import { z } from 'zod';

const url = z.url({ protocol: /^https$/ });

const jpegName = (value: unknown) => (value === 'jpg' ? 'jpeg' : value);

const nanoBananaRatio = z.enum([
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
]);
const nanoBananaPro = {
  prompt: z.string().min(3).max(50000),
  resolution: z.enum(['1K', '2K', '4K']),
  output_format: z.enum(['jpeg', 'png']),
  safety_tolerance: z.literal('1'),
};
const nanoBananaProMapping = {
  convert: { output_format: jpegName },
  // Google's filter names have no published fal number, so the backup always
  // runs fal's strictest level. It can refuse more, never less.
  defaults: { safety_tolerance: '1' },
  implied: {
    safety_filter_level: z.enum([
      'block_low_and_above',
      'block_medium_and_above',
      'block_only_high',
    ]),
  },
};

const flux3 = {
  prompt: z.string().min(1),
  // fal has no 9:21.
  aspect_ratio: z.enum(FLUX_3_ASPECT_RATIOS).exclude(['9:21']),
  resolution: z.enum(FLUX_3_RESOLUTIONS),
  output_format: z.literal('jpeg'),
  safety_tolerance: z.literal(2),
  enable_prompt_expansion: z.literal(false),
};
const flux3Mapping = {
  convert: { output_format: jpegName },
  // Replicate's own default on the same 0 (strictest) to 4 scale.
  defaults: { safety_tolerance: 2, enable_prompt_expansion: false },
  implied: {
    // fal has no web research to switch on.
    grounding: z.literal(false),
    // fal picks its own JPEG compression.
    output_quality: z.literal(80),
  },
};

type FalImageStandbyEndpoint =
  (typeof FAL_IMAGE_STANDBY_OFFERS)[keyof typeof FAL_IMAGE_STANDBY_OFFERS]['endpoint'];

/** Closed, reviewed inputs. The seed registers the same limits. */
export const FAL_IMAGE_STANDBY_MAPPINGS = {
  [FAL_IMAGE_STANDBY_OFFERS.NANO_BANANA_PRO_TEXT.endpoint]: {
    ...nanoBananaProMapping,
    schema: z.strictObject({ ...nanoBananaPro, aspect_ratio: nanoBananaRatio }),
  },
  [FAL_IMAGE_STANDBY_OFFERS.NANO_BANANA_PRO_EDIT.endpoint]: {
    ...nanoBananaProMapping,
    schema: z.strictObject({
      ...nanoBananaPro,
      aspect_ratio: nanoBananaRatio.or(z.literal('auto')),
      image_urls: z.array(url).min(1).max(14),
    }),
    rename: { image_input: 'image_urls' },
    convert: {
      ...nanoBananaProMapping.convert,
      // Both take the shape from the source picture, under another name.
      aspect_ratio: (value) => (value === 'match_input_image' ? 'auto' : value),
    },
  },
  [FAL_IMAGE_STANDBY_OFFERS.FLUX_3_TEXT.endpoint]: {
    ...flux3Mapping,
    schema: z.strictObject(flux3),
    implied: { ...flux3Mapping.implied, images: z.tuple([]) },
  },
  [FAL_IMAGE_STANDBY_OFFERS.FLUX_3_EDIT.endpoint]: {
    ...flux3Mapping,
    schema: z.strictObject({
      ...flux3,
      image_urls: z.array(url).min(1).max(10),
    }),
    rename: { images: 'image_urls' },
  },
} satisfies Record<FalImageStandbyEndpoint, ReviewedOfferMapping>;

/**
 * Translate a Replicate image request for the same model on fal. Returns
 * `undefined` for any other endpoint, and `null` when fal cannot draw it.
 */
export function mapFalImageStandbyInput(
  endpoint: string | null | undefined,
  native: Readonly<Record<string, unknown>> | undefined,
): Record<string, unknown> | null | undefined {
  if (!endpoint || !Object.hasOwn(FAL_IMAGE_STANDBY_MAPPINGS, endpoint))
    return undefined;
  if (!native) return null;
  return mapReviewedOfferInput(
    FAL_IMAGE_STANDBY_MAPPINGS[endpoint as FalImageStandbyEndpoint],
    native,
  );
}
