import { prepareFalVideoDispatch } from '@api/collections/videos/services/providers/fal-video-generation-provider.adapter';
import {
  FAL_HAPPY_WAN_IMAGE_INPUT_SCHEMA,
  FAL_HAPPY_WAN_REFERENCE_INPUT_SCHEMA,
  FAL_HAPPY_WAN_TEXT_INPUT_SCHEMA,
  FLIQ_SEEDANCE_25_INPUT_SCHEMA,
  FLIQ_SEEDANCE_FAST_INPUT_SCHEMA,
  FLIQ_SEEDANCE_INPUT_SCHEMA,
  FLIQ_SEEDANCE_MINI_INPUT_SCHEMA,
  FLIQ_SEEDREAM_INPUT_SCHEMA,
  MEDIA_OFFER_REGISTRATIONS,
  REPLICATE_GPT_IMAGE_2_6_INPUT_SCHEMA,
} from '@api/seeds/model-provider-offers.seed';
import { compileRemainingImageGenerationBrief } from '@api/services/generation-brief/compile-remaining-image-generation-brief';
import { REMAINING_IMAGE_GENERATION_BRIEF_FAMILIES } from '@api/services/generation-brief/remaining-image-generation-brief-families';
import { buildFliqVideoBody } from '@api/services/integrations/fliq/fliq.service';
import { imageGenerationBriefSchema } from '@genfeedai/contracts/api-types/contracts/generation-brief.contract';
import { MODEL_KEYS } from '@genfeedai/contracts/constants';
import { describe, expect, it } from 'vitest';
import falKlingSchemas from './fixtures/fal-kling-v3-input-schemas.json';
import { hasMediaOfferMapping } from './media-offer-input.util';
import { mapProviderOfferInput } from './provider-offer-input.util';

const schema = {
  type: 'object',
  properties: {
    prompt: { type: 'string' },
    sound: { type: 'boolean' },
    duration: { type: 'number', minimum: 3, maximum: 15 },
  },
  required: ['prompt', 'duration', 'sound'],
  additionalProperties: false,
};
describe('provider offer input mapping', () => {
  it('maps provider spellings without changing the requested audio or duration', () => {
    expect(
      mapProviderOfferInput(schema, {
        providerInput: {
          prompt: 'Sunrise',
          generate_audio: false,
          duration: 8,
        },
      }),
    ).toEqual({ prompt: 'Sunrise', sound: false, duration: 8 });
  });
  it('maps a Replicate video quality to the provider resolution only when the values match', () => {
    const resolutionSchema = {
      type: 'object',
      properties: {
        prompt: { type: 'string' },
        resolution: { type: 'string', enum: ['360p', '540p', '720p', '1080p'] },
      },
      required: ['prompt'],
      additionalProperties: false,
    };
    expect(
      mapProviderOfferInput(resolutionSchema, {
        providerInput: { prompt: 'Sunrise', quality: '720p' },
      }),
    ).toEqual({ prompt: 'Sunrise', resolution: '720p' });
    expect(
      mapProviderOfferInput(resolutionSchema, {
        providerInput: { prompt: 'Sunrise', quality: 'high' },
      }),
    ).toBeNull();
  });
  it('refuses missing or unknown fields', () => {
    expect(
      mapProviderOfferInput(schema, {
        providerInput: {
          prompt: 'Sunrise',
          sound: true,
          duration: 8,
          unsupported: 'requested',
        },
      }),
    ).toBeNull();
    expect(
      mapProviderOfferInput(schema, {
        providerInput: { prompt: 'Sunrise', duration: 8 },
      }),
    ).toBeNull();
  });
  it('refuses unsupported quantities and schemas', () => {
    expect(
      mapProviderOfferInput(schema, {
        providerInput: { prompt: 'Sunrise', duration: 20, sound: true },
      }),
    ).toBeNull();
    expect(mapProviderOfferInput(null, {})).toBeNull();
  });
});

describe('fal Kling v3 offers', () => {
  const PRO_TEXT = 'fal-ai/kling-video/v3/pro/text-to-video';
  const PRO_IMAGE = 'fal-ai/kling-video/v3/pro/image-to-video';
  const STANDARD_TEXT = 'fal-ai/kling-video/v3/standard/text-to-video';
  const STANDARD_IMAGE = 'fal-ai/kling-video/v3/standard/image-to-video';
  const START = 'https://example.com/start.png';
  const END = 'https://example.com/end.png';

  /** What fal fills in on every request when the field is left unset. */
  const FAL_DEFAULTS = {
    cfg_scale: 0.5,
    enable_safety_checker: true,
    shot_type: 'customize',
  };

  function map(endpoint: string, providerInput: Record<string, unknown>) {
    return mapProviderOfferInput(
      falKlingSchemas[endpoint as keyof typeof falKlingSchemas],
      { providerInput },
      { endpoint },
    );
  }

  it.each([
    [
      'a pro text request (mode left to its default)',
      PRO_TEXT,
      { aspect_ratio: '9:16', duration: 5, prompt: 'Sunrise' },
      {
        ...FAL_DEFAULTS,
        aspect_ratio: '9:16',
        duration: '5',
        generate_audio: false,
        negative_prompt: '',
        prompt: 'Sunrise',
      },
    ],
    [
      'a pro image request with an end frame and audio',
      PRO_IMAGE,
      {
        aspect_ratio: '16:9',
        duration: 10,
        end_image: END,
        generate_audio: true,
        mode: 'pro',
        prompt: 'Sunrise',
        start_image: START,
      },
      {
        ...FAL_DEFAULTS,
        duration: '10',
        end_image_url: END,
        generate_audio: true,
        negative_prompt: '',
        prompt: 'Sunrise',
        start_image_url: START,
      },
    ],
    [
      'a standard text request with a negative prompt',
      STANDARD_TEXT,
      {
        aspect_ratio: '1:1',
        duration: 3,
        mode: 'standard',
        negative_prompt: 'text',
        prompt: 'Sunrise',
      },
      {
        ...FAL_DEFAULTS,
        aspect_ratio: '1:1',
        duration: '3',
        generate_audio: false,
        negative_prompt: 'text',
        prompt: 'Sunrise',
      },
    ],
    [
      'a standard image request',
      STANDARD_IMAGE,
      {
        aspect_ratio: '16:9',
        duration: 15,
        mode: 'standard',
        prompt: 'Sunrise',
        start_image: START,
      },
      {
        ...FAL_DEFAULTS,
        duration: '15',
        generate_audio: false,
        negative_prompt: '',
        prompt: 'Sunrise',
        start_image_url: START,
      },
    ],
  ])('maps %s', (_case, endpoint, providerInput, expected) => {
    expect(map(endpoint, providerInput)).toEqual(expected);
  });

  it.each([
    ['a standard request on a pro endpoint', PRO_TEXT, { mode: 'standard' }],
    ['a pro request on a standard endpoint', STANDARD_TEXT, { mode: 'pro' }],
    ['a 4k request', PRO_TEXT, { mode: '4k' }],
    ['a start image on a text endpoint', PRO_TEXT, { start_image: START }],
    ['no start image on an image endpoint', PRO_IMAGE, {}],
    ['an end frame without a start frame', PRO_IMAGE, { end_image: END }],
    ['a multi-shot prompt', PRO_TEXT, { multi_prompt: '[{"prompt":"a"}]' }],
    ['voice ids', PRO_TEXT, { voice_ids: ['voice-1'] }],
    ['a duration fal does not offer', PRO_TEXT, { duration: 20 }],
  ])('refuses %s', (_case, endpoint, overrides) => {
    expect(
      map(endpoint, { duration: 5, prompt: 'Sunrise', ...overrides }),
    ).toBeNull();
  });

  it('refuses a quote that carries no native input', () => {
    expect(
      mapProviderOfferInput(
        falKlingSchemas[PRO_TEXT],
        { duration: 5 },
        { endpoint: PRO_TEXT },
      ),
    ).toBeNull();
  });
});

describe('Fliq Seedance 2.0 offers', () => {
  /** What the Replicate builder sends for a plain text request. */
  const TEXT = {
    aspect_ratio: '9:16',
    duration: 6,
    generate_audio: false,
    prompt: 'Sunrise',
    resolution: '480p',
  };
  const { aspect_ratio: ratio, ...REST } = TEXT;
  const OFFERS = [
    ['dreamina-seedance-2-0-260128', FLIQ_SEEDANCE_INPUT_SCHEMA],
    ['dreamina-seedance-2-0-fast-260128', FLIQ_SEEDANCE_FAST_INPUT_SCHEMA],
    ['dreamina-seedance-2-0-mini-260615', FLIQ_SEEDANCE_MINI_INPUT_SCHEMA],
  ] as const;

  function map(
    offer: (typeof OFFERS)[number],
    providerInput: Record<string, unknown>,
  ) {
    return mapProviderOfferInput(
      offer[1],
      { providerInput },
      { endpoint: offer[0] },
    );
  }

  it.each(OFFERS)('sends a text request to %s with Fliq names', (...offer) => {
    expect(map(offer, TEXT)).toEqual({ ...REST, ratio });
  });

  it.each(OFFERS)(
    'quotes an omitted field at the Replicate default on %s',
    (...offer) => {
      expect(map(offer, { prompt: 'Sunrise' })).toEqual({
        duration: 5,
        generate_audio: true,
        prompt: 'Sunrise',
        ratio: '16:9',
        resolution: '720p',
      });
    },
  );

  it.each(OFFERS)(
    'ignores empty frames and reference lists on %s',
    (...offer) => {
      expect(
        map(offer, {
          ...TEXT,
          image: '',
          last_frame: null,
          reference_audios: [],
          reference_images: [],
          reference_videos: [],
        }),
      ).toEqual({ ...REST, ratio });
    },
  );

  it.each([
    ['a start frame', { image: 'https://example.com/first.png' }],
    ['an end frame', { last_frame: 'https://example.com/last.png' }],
    [
      'too many images',
      { reference_images: Array(10).fill('https://example.com/a.png') },
    ],
    ['reference videos', { reference_videos: ['https://example.com/a.mp4'] }],
    ['reference audio', { reference_audios: ['https://example.com/a.mp3'] }],
    ['a seed', { seed: 7 }],
    ['an intelligent duration', { duration: -1 }],
    ['a ratio Fliq lacks', { aspect_ratio: '9:21' }],
    ['an adaptive ratio', { aspect_ratio: 'adaptive' }],
    ['a 4k resolution', { resolution: '4k' }],
  ])('leaves a request with %s on Replicate', (_name, extra) => {
    for (const offer of OFFERS)
      expect(map(offer, { ...TEXT, ...extra })).toBeNull();
  });

  it.each(OFFERS)('maps reference images on %s', (...offer) => {
    const reference_images = ['https://example.com/a.png'];
    expect(map(offer, { ...TEXT, reference_images })).toEqual({
      ...REST,
      ratio,
      reference_images,
    });
  });

  it('leaves 1080p to the offer that prices it', () => {
    expect(map(OFFERS[0], { ...TEXT, resolution: '1080p' })).toMatchObject({
      resolution: '1080p',
    });
    expect(map(OFFERS[1], { ...TEXT, resolution: '1080p' })).toBeNull();
    expect(map(OFFERS[2], { ...TEXT, resolution: '1080p' })).toBeNull();
  });
});

describe('Fliq Seedance 2.5', () => {
  const endpoint = 'dreamina-seedance-2-5-260628';
  const first = 'https://example.com/a.png';
  const last = 'https://example.com/b.png';
  const audio = 'https://example.com/a.wav';
  function body(fields: Record<string, unknown>) {
    const input = mapProviderOfferInput(
      FLIQ_SEEDANCE_25_INPUT_SCHEMA,
      { providerInput: { prompt: 'Dawn', ...fields } },
      { endpoint },
    );
    return input && buildFliqVideoBody(endpoint, input);
  }

  it('preserves frame order and the requested duration', () => {
    expect(
      body({
        image: first,
        last_frame_image: last,
        duration: 30,
        resolution: '4k',
        output_format: 'mp4',
        seed: -1,
      }),
    ).toEqual({
      model: endpoint,
      resolution: '4K',
      ratio: 'adaptive',
      duration: 30,
      generate_audio: true,
      content: [
        { type: 'text', text: 'Dawn' },
        { type: 'image_url', image_url: { url: first }, role: 'first_frame' },
        { type: 'image_url', image_url: { url: last }, role: 'last_frame' },
      ],
    });
  });

  it('allows independent audio and preserves each media role', () => {
    const sound = {
      type: 'audio_url',
      audio_url: { url: audio },
      role: 'reference_audio',
    };
    expect(body({ reference_audios: [audio] })?.content[1]).toEqual(sound);
    expect(
      body({ reference_images: [first], reference_audios: [audio] })?.content,
    ).toEqual([
      { type: 'text', text: 'Dawn' },
      { type: 'image_url', image_url: { url: first }, role: 'reference_image' },
      sound,
    ]);
  });

  it.each([
    { image: first, reference_images: [last] },
    { image: 'http://example.com/x.png' },
    { last_frame_image: last },
    { reference_audios: Array(11).fill(audio) },
    { reference_images: Array(31).fill(first) },
    { reference_videos: ['https://example.com/v.mp4'] },
    { duration: 31 },
    { output_format: 'mov' },
  ])('declines incompatible input %j', (fields) => {
    expect(body(fields)).toBeNull();
  });
});

describe('Fliq Seedream 5.5 offer', () => {
  const ENDPOINT = 'dola-seedream-5-5-261028';
  const map = (
    request: Parameters<typeof mapProviderOfferInput>[1],
    endpoint = ENDPOINT,
  ) => mapProviderOfferInput(FLIQ_SEEDREAM_INPUT_SCHEMA, request, { endpoint });

  it.each([
    [2560, 1440, '2736x1536'],
    [2048, 2048, '2048x2048'],
    [1440, 2560, '1536x2736'],
    [2400, 1800, '2368x1776'],
  ])(
    'asks for the 2K tier at the ratio of a %sx%s request',
    (width, height, size) => {
      expect(map({ height, width })).toEqual({ size, resolution: '2K' });
    },
  );

  it('reads the size of a fal image_size and drops the prompt', () => {
    expect(
      map({
        providerInput: {
          image_size: { height: 1440, width: 2560 },
          prompt: 'Sunrise',
        },
      }),
    ).toEqual({ size: '2736x1536', resolution: '2K' });
  });

  it.each([
    ['a thumbnail', { height: 256, width: 256 }],
    ['a size over the 2K tier', { height: 2160, width: 3840 }],
    ['a ratio Fliq does not list', { height: 1250, width: 3000 }],
    ['no size', {}],
    [
      'a reference image',
      {
        height: 1440,
        providerInput: { image_urls: ['https://example.com/a.png'] },
        width: 2560,
      },
    ],
    ['a seed', { height: 1440, providerInput: { seed: 7 }, width: 2560 }],
    [
      'a field the offer does not carry',
      {
        height: 1440,
        providerInput: { enable_safety_checker: true },
        width: 2560,
      },
    ],
  ])('declines %s', (_label, request) => {
    expect(map(request)).toBeNull();
  });
});

describe('fal HappyWan offers', () => {
  const TEXT = 'alibaba/happy-wan/text-to-video';
  const IMAGE = 'alibaba/happy-wan/image-to-video';
  const REFERENCE = 'alibaba/happy-wan/reference-to-video';
  const FIRST = 'https://example.com/first.png';
  const LAST = 'https://example.com/last.png';

  it('maps a text-to-video request to fal text-to-video and declines other modes', () => {
    const providerInput = {
      aspect_ratio: '16:9',
      duration: 10,
      generate_audio: false,
      prompt: 'City rain at night',
      resolution: '720p',
    };

    expect(
      mapProviderOfferInput(
        FAL_HAPPY_WAN_TEXT_INPUT_SCHEMA,
        { providerInput },
        { endpoint: TEXT },
      ),
    ).toEqual({
      aspect_ratio: '16:9',
      audio: false,
      duration: 10,
      enable_safety_checker: true,
      prompt: 'City rain at night',
      resolution: '720p',
    });
    expect(
      mapProviderOfferInput(
        FAL_HAPPY_WAN_IMAGE_INPUT_SCHEMA,
        { providerInput },
        { endpoint: IMAGE },
      ),
    ).toBeNull();
  });

  it('maps first and last frame images to fal image-to-video', () => {
    const providerInput = {
      aspect_ratio: '9:16',
      duration: 8,
      first_frame_image: FIRST,
      generate_audio: true,
      last_frame_image: LAST,
      prompt: 'Morph smoothly',
      resolution: '1080p',
    };

    expect(
      mapProviderOfferInput(
        FAL_HAPPY_WAN_IMAGE_INPUT_SCHEMA,
        { providerInput },
        { endpoint: IMAGE },
      ),
    ).toEqual({
      aspect_ratio: '9:16',
      audio: true,
      duration: 8,
      enable_safety_checker: true,
      end_image_url: LAST,
      prompt: 'Morph smoothly',
      resolution: '1080p',
      start_image_url: FIRST,
    });
    expect(
      mapProviderOfferInput(
        FAL_HAPPY_WAN_TEXT_INPUT_SCHEMA,
        { providerInput },
        { endpoint: TEXT },
      ),
    ).toBeNull();
  });

  it('maps reference images to fal reference-to-video and drops task_type', () => {
    const providerInput = {
      aspect_ratio: '21:9',
      duration: 15,
      prompt: 'Use Image 1 and Image 2',
      reference_images: [FIRST, LAST],
      resolution: '480p',
      task_type: 'reference',
    };

    expect(
      mapProviderOfferInput(
        FAL_HAPPY_WAN_REFERENCE_INPUT_SCHEMA,
        { providerInput },
        { endpoint: REFERENCE },
      ),
    ).toEqual({
      aspect_ratio: '21:9',
      audio: true,
      duration: 15,
      enable_safety_checker: true,
      prompt: 'Use Image 1 and Image 2',
      reference_image_urls: [FIRST, LAST],
      resolution: '480p',
    });
  });

  it.each([
    ['reference videos', { reference_videos: ['https://example.com/v.mp4'] }],
    ['reference audios', { reference_audios: ['https://example.com/a.mp3'] }],
    ['edit task', { task_type: 'edit' }],
    ['extend task', { task_type: 'extend' }],
    ['auto duration -1', { duration: -1 }],
    ['blank prompt', { prompt: '   ' }],
  ])('leaves a request with %s on Replicate', (_label, extra) => {
    expect(
      mapProviderOfferInput(
        FAL_HAPPY_WAN_TEXT_INPUT_SCHEMA,
        {
          providerInput: {
            aspect_ratio: '16:9',
            duration: 5,
            prompt: 'Sunrise',
            resolution: '1080p',
            ...extra,
          },
        },
        { endpoint: TEXT },
      ),
    ).toBeNull();
  });
});

describe('additional media offers', () => {
  const frame = 'https://example.org/still.jpg';
  const text = { prompt: 'Make waves', aspect_ratio: '9:16', duration: 10 };
  function map(endpoint: string, providerInput: Record<string, unknown>) {
    const row = MEDIA_OFFER_REGISTRATIONS.find(
      (item) => item.endpoint === endpoint,
    );
    if (!row) throw new Error('registration missing');
    return mapProviderOfferInput(row.schema, { providerInput }, row);
  }
  it('registers no text or edit route for the retired image model', () => {
    expect(hasMediaOfferMapping('fal-ai/nano-banana')).toBe(false);
    expect(MEDIA_OFFER_REGISTRATIONS.map((row) => row.endpoint)).not.toContain(
      'fal-ai/nano-banana',
    );
    expect(MEDIA_OFFER_REGISTRATIONS.map((row) => row.endpoint)).not.toContain(
      'fal-ai/nano-banana/edit',
    );
  });
  it.each([
    ['kling/v4', '1080p'],
    ['kling/v4/flash', '720p'],
  ])(
    'routes %s to the correct task and rejects video inputs',
    (path, resolution) => {
      const image = { ...text, start_image: frame };
      expect(map(`${path}/text-to-video`, text)).toEqual({
        ...text,
        resolution,
      });
      expect(map(`${path}/image-to-video`, image)).toEqual({
        start_image_url: frame,
        prompt: text.prompt,
        duration: 10,
        resolution,
      });
      expect(map(`${path}/text-to-video`, image)).toBeNull();
      expect(map(`${path}/image-to-video`, text)).toBeNull();
      expect(
        map(`${path}/text-to-video`, { ...text, reference_videos: [frame] }),
      ).toBeNull();
    },
  );
  it('rejects Flash end frames and durations above twenty seconds', () => {
    const input = { ...text, start_image: frame, end_image: frame };
    expect(map('kling/v4/image-to-video', input)).toMatchObject({
      start_image_url: frame,
      end_image_url: frame,
    });
    expect(map('kling/v4/flash/image-to-video', input)).toBeNull();
    expect(
      map('kling/v4/flash/text-to-video', { ...text, duration: 21 }),
    ).toBeNull();
  });
  it('refuses a request whose fields would overwrite each other', () => {
    expect(
      map('kling/v4/image-to-video', {
        ...text,
        start_image: frame,
        start_image_url: 'https://example.org/other.jpg',
      }),
    ).toBeNull();
  });
  it('uses H3 adaptive frame sizing, never replacing reference audio with a soundtrack', () => {
    const input = {
      prompt: text.prompt,
      duration: 10,
      ratio: '9:16',
      resolution: '768P',
      reference_image_urls: [],
      reference_audio_urls: [],
      reference_video_urls: [],
    };
    expect(map('minimax/h3/text-to-video', input)).toEqual({
      ...text,
      resolution: '768P',
    });
    expect(
      map('minimax/h3/image-to-video', {
        ...input,
        ratio: 'adaptive',
        first_frame_image: frame,
        last_frame_image: frame,
      }),
    ).toEqual({
      prompt: text.prompt,
      duration: 10,
      resolution: '768P',
      image_url: frame,
      end_image_url: frame,
    });
    expect(
      map('minimax/h3/text-to-video', { ...input, duration: 4 }),
    ).toBeNull();
    expect(
      map('minimax/h3/text-to-video', {
        ...input,
        reference_audio_urls: [frame],
      }),
    ).toBeNull();
  });
  it('only offers Gemini Omni Flash 1.2 with explicit duration and no image controls', () => {
    const key = 'google/gemini-omni-1.2-flash';
    const input = { ...text, resolution: '720p' };
    expect(map(key, input)).toEqual(input);
    expect(map(key, { ...input, image_url: frame })).toBeNull();
    expect(map(key, { ...input, duration: undefined })).toBeNull();
  });

  describe('Seedance 2.6 on Replicate', () => {
    const key = 'bytedance/seedance-2.6';
    /** Mapped from the request Genfeed really prepares for fal. */
    const fromFal = (
      promptParams: Record<string, unknown>,
      prompt = 'Make waves',
    ) =>
      map(
        key,
        prepareFalVideoDispatch({
          duration: 8,
          height: 1280,
          model: MODEL_KEYS.FAL_BYTEDANCE_SEEDANCE_2_6,
          modelEndpoint: 'bytedance/seedance-2.6/text-to-video',
          prompt,
          promptParams: { resolution: '720p', ...promptParams },
          width: 720,
        } as Parameters<typeof prepareFalVideoDispatch>[0]).input,
      );

    it('keeps the length, shape, resolution and sound of a text request', () => {
      expect(
        fromFal({ aspect_ratio: '9:16', audio: false, resolution: '4k' }),
      ).toEqual({
        aspect_ratio: '9:16',
        duration: 8,
        generate_audio: false,
        prompt: 'Make waves',
        resolution: '4k',
      });
    });

    it('starts and ends on the same frames', () => {
      const end = 'https://example.org/end.jpg';
      expect(fromFal({ end_image_url: end, image_url: frame })).toMatchObject({
        aspect_ratio: 'adaptive',
        image: frame,
        last_frame_image: end,
      });
    });

    it('sends reference pictures and names them the way Replicate reads', () => {
      const other = 'https://example.org/other.jpg';
      expect(
        fromFal(
          { reference_images: [frame, other] },
          '@Image2 walks behind @Image1',
        ),
      ).toMatchObject({
        prompt: '[Image2] walks behind [Image1]',
        reference_images: [frame, other],
      });
    });

    it('leaves 1080p and unknown controls on fal', () => {
      expect(fromFal({ resolution: '1080p' })).toBeNull();
      expect(
        map(key, {
          aspect_ratio: '9:16',
          duration: '8',
          generate_audio: true,
          prompt: 'x',
          resolution: '720p',
          video_urls: [frame],
        }),
      ).toBeNull();
    });
  });
});

describe('GPT Image 2.6 on Replicate', () => {
  const offer = {
    endpoint: 'openai/gpt-image-2.6-flare',
    provider: 'replicate',
  };
  const map = (request: Parameters<typeof mapProviderOfferInput>[1]) =>
    mapProviderOfferInput(REPLICATE_GPT_IMAGE_2_6_INPUT_SCHEMA, request, offer);

  it('asks for the same prompt, shape and quality', () => {
    expect(
      map({
        height: 1920,
        width: 1080,
        providerInput: {
          aspect_ratio: '9:16',
          prompt: 'a lighthouse',
          quality: 'medium',
        },
      }),
    ).toEqual({
      aspect_ratio: '9:16',
      number_of_images: 1,
      output_format: 'png',
      prompt: 'a lighthouse',
      quality: 'medium',
    });
  });

  it('accepts the request Genfeed really compiles for the fal model', () => {
    const modelKey = MODEL_KEYS.FAL_GPT_IMAGE_2_6_FLARE;
    const family = REMAINING_IMAGE_GENERATION_BRIEF_FAMILIES.find((entry) =>
      entry.profiles.some((profile) => profile.modelKey === modelKey),
    );
    if (!family) throw new Error(`No image family for ${modelKey}`);
    const { dispatch } = compileRemainingImageGenerationBrief({
      brief: imageGenerationBriefSchema.parse({
        constraints: [],
        fidelityMode: 'off',
        intent: { objective: 'a lighthouse' },
        mediaKind: 'image',
        output: { aspectRatio: '16:9' },
        version: 1,
      }),
      family,
      modelKey,
    });

    expect(map({ providerInput: dispatch })).toMatchObject({
      aspect_ratio: '16:9',
      prompt: 'a lighthouse',
      quality: 'high',
    });
  });

  it('reads the shape and quality from a price request without a prompt', () => {
    expect(
      map({ height: 1080, width: 1920, selectors: { quality: 'low' } }),
    ).toMatchObject({ aspect_ratio: '16:9', quality: 'low' });
  });

  it.each([undefined, 'auto'])(
    'sends quality %s as the high tier the customer pays for',
    (quality) => {
      expect(
        map({ providerInput: { aspect_ratio: '1:1', prompt: 'x', quality } }),
      ).toMatchObject({ quality: 'high' });
    },
  );

  it.each([
    ['an unlisted shape', { aspect_ratio: '4:5', prompt: 'x' }],
    ['a source image', { aspect_ratio: '1:1', input_images: ['a'] }],
    [
      'a quality without a reviewed price',
      { aspect_ratio: '1:1', quality: 'max' },
    ],
  ])('declines %s', (_label, providerInput) => {
    expect(map({ providerInput })).toBeNull();
  });
});
