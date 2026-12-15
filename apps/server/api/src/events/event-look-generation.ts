import {
  EVENT_PAGES,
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

export interface EventLookGeneration {
  model: string;
  prompt: string;
  negativePrompt?: string;
}

const EVENT_LOOK_MODEL = MODEL_KEYS.REPLICATE_GOOGLE_NANO_BANANA_3;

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
      model: EVENT_LOOK_MODEL,
      negativePrompt: EVENT_LOOK_NEGATIVE_PROMPT,
      prompt,
    };
  }
  return looks;
}

export const EVENT_LOOK_GENERATION: Record<
  EventSlug,
  Record<string, EventLookGeneration>
> = {
  christmas: buildEventLooks('christmas'),
  'valentines-day': buildEventLooks('valentines-day'),
};

export function findEventLookGeneration(
  slug: EventSlug,
  lookKey: string,
): EventLookGeneration | undefined {
  const looks = EVENT_LOOK_GENERATION[slug];
  return Object.hasOwn(looks, lookKey) ? looks[lookKey] : undefined;
}
