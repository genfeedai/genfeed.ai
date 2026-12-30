import {
  EVENT_PAGES,
  EVENT_SLUGS,
  type EventSlug,
  MODEL_KEYS,
} from '@genfeedai/contracts/constants';
import { SEASONAL_PRESET_DATA } from '@genfeedai/contracts/constants/generated/preset-catalog';

/**
 * Server-only half of the event pages: what each look asks the image model to do
 * with the buyer's photo. The public half (keys, labels, prices) is
 * `EVENT_PAGES` in `@genfeedai/contracts`. Prompts come from the pinned
 * `seasonal` group in genfeedai/catalog (`SEASONAL_PRESET_DATA`); model and
 * negative prompt stay server-only here.
 *
 * The model is a starting value until the face-recognisability test on real
 * photos picks one.
 */

/**
 * What one generated photo costs us, in cents: the reviewed Replicate rate for
 * `google/nano-banana-3` at 2K, $0.0504 (packages/pricing reviewed rate sheet),
 * rounded to the nearest cent.
 */
export const EVENT_IMAGE_COST_CENTS = 5;

export interface EventImageRequest {
  aspectRatio?: '16:9' | '9:16' | 'match_input_image';
  negativePrompt?: string;
  prompt: string;
  /** The pictures the model works from, the most binding one first. */
  sourceUrls: string[];
}

/** The image model input of an event photo; 2K keeps a phone photo sharp. */
export function eventImageInput({
  aspectRatio = 'match_input_image',
  negativePrompt,
  prompt,
  sourceUrls,
}: EventImageRequest): Record<string, unknown> {
  return {
    aspect_ratio: aspectRatio,
    ...(sourceUrls.length ? { image_input: sourceUrls } : {}),
    output_format: 'jpg',
    prompt: negativePrompt ? `${prompt}\n\nAvoid: ${negativePrompt}.` : prompt,
    resolution: '2K',
  };
}

export interface EventLookGeneration {
  model: string;
  prompt: string;
  negativePrompt?: string;
}

export const EVENT_IMAGE_MODEL = MODEL_KEYS.REPLICATE_GOOGLE_NANO_BANANA_3;

const EVENT_LOOK_NEGATIVE_PROMPT =
  'different person, altered face, changed facial features, plastic or airbrushed skin, 3d render, cgi look, HDR glow, serious expression, neutral expression, frown, sad face, closed mouth, extra fingers, deformed hands, distorted anatomy, text, watermark, logo';

const SEASONAL_PROMPTS = new Map<string, string>(
  SEASONAL_PRESET_DATA.map((preset) => [preset.key, preset.prompt]),
);

function buildEventLooks(slug: EventSlug): Record<string, EventLookGeneration> {
  const looks: Record<string, EventLookGeneration> = {};
  for (const look of EVENT_PAGES[slug].looks) {
    const prompt = SEASONAL_PROMPTS.get(look.key);
    if (!prompt) {
      throw new Error(
        `Missing pinned seasonal preset "${look.key}" for event "${slug}"`,
      );
    }
    looks[look.key] = {
      model: EVENT_IMAGE_MODEL,
      negativePrompt: EVENT_LOOK_NEGATIVE_PROMPT,
      prompt,
    };
  }
  return looks;
}

export const EVENT_LOOK_GENERATION = Object.fromEntries(
  EVENT_SLUGS.map((slug) => [slug, buildEventLooks(slug)]),
) as Record<EventSlug, Record<string, EventLookGeneration>>;

export function findEventLookGeneration(
  slug: EventSlug,
  lookKey: string,
): EventLookGeneration | undefined {
  const looks = EVENT_LOOK_GENERATION[slug];
  return Object.hasOwn(looks, lookKey) ? looks[lookKey] : undefined;
}
