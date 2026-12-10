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
  'different person, altered face, changed facial features, plastic or airbrushed skin, 3d render, cgi look, HDR glow, serious expression, neutral expression, frown, sad face, closed mouth, extra fingers, deformed hands, distorted anatomy, text, watermark, logo';

export const EVENT_LOOK_GENERATION: Record<
  EventSlug,
  Record<string, EventLookGeneration>
> = {
  christmas: {
    'christmas-card': {
      model: EVENT_LOOK_MODEL,
      prompt:
        'A Christmas card portrait of this exact person in a red and gold studio setting: deep red backdrop, warm golden key light, soft glitter bokeh and a few gold ornaments at the edges. Elegant festive styling, shoulders-up framing, looking at the camera. Shot on an iPhone, HD but natural: a real phone-camera photo with natural light for the scene, true-to-life skin texture with visible pores, subtle grain, honest colours, slightly imperfect framing, no portrait-mode blur, no retouched plastic skin, no glow or HDR sheen. The person looks genuinely happy: a big warm natural smile and laughing eyes. A light flattering touch is fine (good light, tidy hair, clear skin) but the face must stay theirs. Keep the face, hair colour, skin tone and age of the person in the photo clearly recognisable as the same person. Natural anatomy, correct hands, no text, watermark or logos.',
      negativePrompt: EVENT_LOOK_NEGATIVE_PROMPT,
    },
    'christmas-fireside': {
      model: EVENT_LOOK_MODEL,
      prompt:
        'This exact person relaxing by a crackling fireplace on Christmas Eve, wrapped in a chunky cream knit blanket, warm amber firelight on their face, a decorated tree glowing softly behind them. Cozy, intimate, natural candid mood. Shot on an iPhone, HD but natural: a real phone-camera photo with natural light for the scene, true-to-life skin texture with visible pores, subtle grain, honest colours, slightly imperfect framing, no portrait-mode blur, no retouched plastic skin, no glow or HDR sheen. The person looks genuinely happy: a big warm natural smile and laughing eyes. A light flattering touch is fine (good light, tidy hair, clear skin) but the face must stay theirs. Keep the face, hair colour, skin tone and age of the person in the photo clearly recognisable as the same person. Natural anatomy, correct hands, no text, watermark or logos.',
      negativePrompt: EVENT_LOOK_NEGATIVE_PROMPT,
    },
    'christmas-santa-hat-selfie': {
      model: EVENT_LOOK_MODEL,
      prompt:
        "A bright, playful selfie of this exact person wearing a red Santa hat, smiling, arm's-length phone-camera framing, festive string lights and a small Christmas tree behind them, cheerful holiday colors, soft daylight from a window. Shot on an iPhone, HD but natural: a real phone-camera photo with natural light for the scene, true-to-life skin texture with visible pores, subtle grain, honest colours, slightly imperfect framing, no portrait-mode blur, no retouched plastic skin, no glow or HDR sheen. The person looks genuinely happy: a big warm natural smile and laughing eyes. A light flattering touch is fine (good light, tidy hair, clear skin) but the face must stay theirs. Keep the face, hair colour, skin tone and age of the person in the photo clearly recognisable as the same person. Natural anatomy, correct hands, no text, watermark or logos.",
      negativePrompt: EVENT_LOOK_NEGATIVE_PROMPT,
    },
    'christmas-snow-globe': {
      model: EVENT_LOOK_MODEL,
      prompt:
        'This exact person holding a real glass snow globe up beside their face in a cosy living room, a tiny winter village with pine trees inside it, window light reflecting on the glass, their face large and clearly visible. Shot on an iPhone, HD but natural: a real phone-camera photo with natural light for the scene, true-to-life skin texture with visible pores, subtle grain, honest colours, slightly imperfect framing, no portrait-mode blur, no retouched plastic skin, no glow or HDR sheen. The person looks genuinely happy: a big warm natural smile and laughing eyes. A light flattering touch is fine (good light, tidy hair, clear skin) but the face must stay theirs. Keep the face, hair colour, skin tone and age of the person in the photo clearly recognisable as the same person. Natural anatomy, correct hands, no text, watermark or logos.',
      negativePrompt: EVENT_LOOK_NEGATIVE_PROMPT,
    },
    'christmas-ugly-sweater': {
      model: EVENT_LOOK_MODEL,
      prompt:
        'This exact person in a hilariously over-the-top knitted Christmas sweater with reindeer, snowflakes and pom-poms, grinning at the camera in a cozy living room with a tree and stockings, warm party-photo lighting, fun and shareable. Shot on an iPhone, HD but natural: a real phone-camera photo with natural light for the scene, true-to-life skin texture with visible pores, subtle grain, honest colours, slightly imperfect framing, no portrait-mode blur, no retouched plastic skin, no glow or HDR sheen. The person looks genuinely happy: a big warm natural smile and laughing eyes. A light flattering touch is fine (good light, tidy hair, clear skin) but the face must stay theirs. Keep the face, hair colour, skin tone and age of the person in the photo clearly recognisable as the same person. Natural anatomy, correct hands, no text, watermark or logos.',
      negativePrompt: EVENT_LOOK_NEGATIVE_PROMPT,
    },
    'christmas-winter-walk': {
      model: EVENT_LOOK_MODEL,
      prompt:
        'This exact person walking on a snowy city street at dusk, wool coat and scarf, snowflakes in the air, glowing shop windows and Christmas lights in the background, cool blue twilight with warm window highlights, natural candid pose. Shot on an iPhone, HD but natural: a real phone-camera photo with natural light for the scene, true-to-life skin texture with visible pores, subtle grain, honest colours, slightly imperfect framing, no portrait-mode blur, no retouched plastic skin, no glow or HDR sheen. The person looks genuinely happy: a big warm natural smile and laughing eyes. A light flattering touch is fine (good light, tidy hair, clear skin) but the face must stay theirs. Keep the face, hair colour, skin tone and age of the person in the photo clearly recognisable as the same person. Natural anatomy, correct hands, no text, watermark or logos.',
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
