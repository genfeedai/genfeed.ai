import { type EventSlug, MODEL_KEYS } from '@genfeedai/contracts/constants';

/**
 * Server-only half of the event pages: what each look asks the image model to do
 * with the buyer's photo. The public half (keys, labels, prices) is
 * `EVENT_PAGES` in `@genfeedai/contracts`. The prompts match the presets in
 * genfeedai/catalog (group `seasonal`); change both together.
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
  'different person, altered face, changed facial features, beautified skin, serious expression, neutral expression, frown, sad face, closed mouth, extra fingers, deformed hands, distorted anatomy, text, watermark, logo';

export const EVENT_LOOK_GENERATION: Record<
  EventSlug,
  Record<string, EventLookGeneration>
> = {
  christmas: {
    'christmas-card': {
      model: EVENT_LOOK_MODEL,
      prompt:
        'A Christmas card portrait of this exact person in a red and gold studio setting: deep red backdrop, warm golden key light, soft glitter bokeh and a few gold ornaments at the edges. Elegant festive styling, shoulders-up framing, looking at the camera. Keep the face, hair, skin tone and age of the person in the photo exactly recognisable: same facial features and proportions, nothing altered or beautified. The person looks genuinely happy: a big, warm, joyful smile with bright, laughing eyes, clearly visible and natural, full of holiday cheer. Natural anatomy, correct hands, no text or logos.',
      negativePrompt: EVENT_LOOK_NEGATIVE_PROMPT,
    },
    'christmas-fireside': {
      model: EVENT_LOOK_MODEL,
      prompt:
        'This exact person relaxing by a crackling fireplace on Christmas Eve, wrapped in a chunky cream knit blanket, warm amber firelight on their face, a decorated tree glowing softly behind them. Cozy, intimate, natural candid mood. Keep the face, hair, skin tone and age of the person in the photo exactly recognisable: same facial features and proportions, nothing altered or beautified. The person looks genuinely happy: a big, warm, joyful smile with bright, laughing eyes, clearly visible and natural, full of holiday cheer. Natural anatomy, correct hands, no text or logos.',
      negativePrompt: EVENT_LOOK_NEGATIVE_PROMPT,
    },
    'christmas-santa-hat-selfie': {
      model: EVENT_LOOK_MODEL,
      prompt:
        "A bright, playful selfie of this exact person wearing a red Santa hat, smiling, arm's-length phone-camera framing, festive string lights and a small Christmas tree behind them, cheerful holiday colors, crisp flash-lit look. Keep the face, hair, skin tone and age of the person in the photo exactly recognisable: same facial features and proportions, nothing altered or beautified. The person looks genuinely happy: a big, warm, joyful smile with bright, laughing eyes, clearly visible and natural, full of holiday cheer. Natural anatomy, correct hands, no text or logos.",
      negativePrompt: EVENT_LOOK_NEGATIVE_PROMPT,
    },
    'christmas-snow-globe': {
      model: EVENT_LOOK_MODEL,
      prompt:
        'This exact person standing inside a glass snow globe, a tiny winter village with pine trees and falling snow around them, glass dome reflections and a wooden base visible, magical soft blue and gold light, whimsical but photographic. Keep the face, hair, skin tone and age of the person in the photo exactly recognisable: same facial features and proportions, nothing altered or beautified. The person looks genuinely happy: a big, warm, joyful smile with bright, laughing eyes, clearly visible and natural, full of holiday cheer. Natural anatomy, correct hands, no text or logos.',
      negativePrompt: EVENT_LOOK_NEGATIVE_PROMPT,
    },
    'christmas-ugly-sweater': {
      model: EVENT_LOOK_MODEL,
      prompt:
        'This exact person in a hilariously over-the-top knitted Christmas sweater with reindeer, snowflakes and pom-poms, grinning at the camera in a cozy living room with a tree and stockings, warm party-photo lighting, fun and shareable. Keep the face, hair, skin tone and age of the person in the photo exactly recognisable: same facial features and proportions, nothing altered or beautified. The person looks genuinely happy: a big, warm, joyful smile with bright, laughing eyes, clearly visible and natural, full of holiday cheer. Natural anatomy, correct hands, no text or logos.',
      negativePrompt: EVENT_LOOK_NEGATIVE_PROMPT,
    },
    'christmas-winter-walk': {
      model: EVENT_LOOK_MODEL,
      prompt:
        'This exact person walking on a snowy city street at dusk, wool coat and scarf, snowflakes in the air, glowing shop windows and Christmas lights in soft bokeh, cinematic cool blue twilight with warm window highlights, natural candid pose. Keep the face, hair, skin tone and age of the person in the photo exactly recognisable: same facial features and proportions, nothing altered or beautified. The person looks genuinely happy: a big, warm, joyful smile with bright, laughing eyes, clearly visible and natural, full of holiday cheer. Natural anatomy, correct hands, no text or logos.',
      negativePrompt: EVENT_LOOK_NEGATIVE_PROMPT,
    },
  },
};

export function findEventLookGeneration(
  slug: EventSlug,
  lookKey: string,
): EventLookGeneration | undefined {
  const looks = EVENT_LOOK_GENERATION[slug];
  return Object.hasOwn(looks, lookKey) ? looks[lookKey] : undefined;
}
