import { describe, expect, it } from 'vitest';
import {
  findInapplicableMediaGenerationParameters,
  getMediaGenerationCreditFloor,
  getMediaGenerationType,
  getVisualMediaGenerationType,
  isMediaGenerationType,
  MEDIA_GENERATION_CREDIT_FLOORS,
  MEDIA_GENERATION_TOOL_NAME,
  MEDIA_GENERATION_TYPE_PARAMETERS,
  MEDIA_GENERATION_TYPES,
} from './media-generation';
import { getToolByName, getToolsForSurface } from './tool-registry';

describe('draft applicability (#7727)', () => {
  it('accepts isDraft on a video', () => {
    expect(
      findInapplicableMediaGenerationParameters('video', { isDraft: false }),
    ).toEqual([]);
  });

  it.each(['image', 'voice', 'music', 'avatar'] as const)(
    'rejects isDraft on %s, which has no draft render',
    (type) => {
      expect(
        findInapplicableMediaGenerationParameters(type, { isDraft: true }),
      ).toEqual(['isDraft']);
    },
  );

  it('tells the model that a video starts as a draft and how to skip it', () => {
    const generate = getToolByName(MEDIA_GENERATION_TOOL_NAME);
    expect(generate?.parameters.properties).toHaveProperty('isDraft');
    expect(generate?.description).toContain('starts as a draft');
    expect(generate?.description).toContain('isDraft false');
  });
});

describe('brand mode and structured prompt applicability', () => {
  it.each(['image', 'video', 'music', 'voice'] as const)(
    'accepts brandMode, harness, and structuredPrompt on %s',
    (type) => {
      expect(
        findInapplicableMediaGenerationParameters(type, {
          brandMode: 'raw',
          harness: false,
          structuredPrompt: { intent: 'Test goal' },
        }),
      ).toEqual([]);
    },
  );

  it('rejects brandMode and structuredPrompt on avatar', () => {
    expect(
      findInapplicableMediaGenerationParameters('avatar', {
        brandMode: 'raw',
        structuredPrompt: { intent: 'Test goal' },
      }),
    ).toEqual(['brandMode', 'structuredPrompt']);
  });

  it.each(['voice', 'avatar'] as const)('accepts isVerbatim on %s', (type) => {
    expect(
      findInapplicableMediaGenerationParameters(type, { isVerbatim: true }),
    ).toEqual([]);
  });
});

describe('media generation type parsing', () => {
  it('names the single generate tool and its five types', () => {
    expect(MEDIA_GENERATION_TOOL_NAME).toBe('generate');
    expect([...MEDIA_GENERATION_TYPES]).toEqual([
      'image',
      'video',
      'voice',
      'music',
      'avatar',
    ]);
  });

  it.each(MEDIA_GENERATION_TYPES)(
    'reads type %s from a generate call',
    (type) => {
      expect(getMediaGenerationType('generate', { type })).toBe(type);
      expect(isMediaGenerationType(type)).toBe(true);
    },
  );

  it.each([
    ['another tool', 'generate_as_identity', { type: 'image' }],
    ['a removed per-kind tool', 'generate_image', { type: 'image' }],
    ['an unknown type', 'generate', { type: 'gif' }],
    ['a missing type', 'generate', {}],
    ['a non-string type', 'generate', { type: 1 }],
    ['null parameters', 'generate', null],
    ['string parameters', 'generate', 'image'],
    ['undefined parameters', 'generate', undefined],
  ])('returns undefined for %s', (_label, name, parameters) => {
    expect(getMediaGenerationType(name, parameters)).toBeUndefined();
  });

  it('rejects values that are not media generation types', () => {
    expect(isMediaGenerationType('IMAGE')).toBe(false);
    expect(isMediaGenerationType(undefined)).toBe(false);
    expect(isMediaGenerationType(null)).toBe(false);
  });

  it('narrows to visual types for image and video only', () => {
    expect(getVisualMediaGenerationType('generate', { type: 'image' })).toBe(
      'image',
    );
    expect(getVisualMediaGenerationType('generate', { type: 'video' })).toBe(
      'video',
    );
    expect(
      getVisualMediaGenerationType('generate', { type: 'voice' }),
    ).toBeUndefined();
    expect(
      getVisualMediaGenerationType('generate', { type: 'music' }),
    ).toBeUndefined();
    expect(
      getVisualMediaGenerationType('transform_media', { type: 'image' }),
    ).toBeUndefined();
  });
});

describe('media generation credit floors', () => {
  it.each(MEDIA_GENERATION_TYPES)(
    'uses the %s floor for a typed call',
    (type) => {
      expect(getMediaGenerationCreditFloor({ type })).toBe(
        MEDIA_GENERATION_CREDIT_FLOORS[type],
      );
    },
  );

  it.each([
    ['an unknown type', { type: 'gif' }],
    ['a missing type', {}],
    ['null parameters', null],
    ['undefined parameters', undefined],
  ])('falls back to the highest floor for %s', (_label, parameters) => {
    expect(getMediaGenerationCreditFloor(parameters)).toBe(
      Math.max(...Object.values(MEDIA_GENERATION_CREDIT_FLOORS)),
    );
    expect(getMediaGenerationCreditFloor(parameters)).toBe(
      MEDIA_GENERATION_CREDIT_FLOORS.video,
    );
  });

  it('keeps the generate tool credit cost at the cheapest floor', () => {
    const floors = Object.values(MEDIA_GENERATION_CREDIT_FLOORS);
    const tool = getToolByName('generate');
    expect(tool?.creditCost).toBe(Math.min(...floors));
    expect(tool?.creditPricing).toEqual({
      maximum: Math.max(...floors),
      minimum: Math.min(...floors),
      mode: 'variable',
      unit: 'generation',
    });
  });
});

describe('inapplicable media generation parameters', () => {
  it('flags a voice id on an image call', () => {
    expect(
      findInapplicableMediaGenerationParameters('image', {
        prompt: 'a cat',
        type: 'image',
        voiceId: 'voice-1',
      }),
    ).toEqual(['voiceId']);
  });

  it('flags image-only outputs on a video call', () => {
    expect(
      findInapplicableMediaGenerationParameters('video', {
        outputs: 2,
        prompt: 'a cat',
        type: 'video',
      }),
    ).toEqual(['outputs']);
  });

  it('takes a brand layer on an image only', () => {
    const brandLayer = { logo: true };
    expect(
      findInapplicableMediaGenerationParameters('image', { brandLayer }),
    ).toEqual([]);
    expect(
      findInapplicableMediaGenerationParameters('video', { brandLayer }),
    ).toEqual(['brandLayer']);
  });

  it('returns every offender sorted', () => {
    expect(
      findInapplicableMediaGenerationParameters('voice', {
        prompt: 'hello',
        type: 'voice',
        voiceId: 'voice-1',
        resolution: '1k',
        aspectRatio: '1:1',
        duration: 5,
      }),
    ).toEqual(['aspectRatio', 'duration', 'resolution']);
  });

  it('accepts a model for music but not for voice', () => {
    expect(
      findInapplicableMediaGenerationParameters('music', {
        model: 'music-model-1',
        prompt: 'calm piano',
        type: 'music',
      }),
    ).toEqual([]);
    expect(
      findInapplicableMediaGenerationParameters('voice', {
        model: 'voice-model-1',
        prompt: 'hello',
        type: 'voice',
      }),
    ).toEqual(['model']);
  });

  it('ignores null and undefined values', () => {
    expect(
      findInapplicableMediaGenerationParameters('music', {
        outputs: null,
        prompt: 'calm piano',
        type: 'music',
        voiceId: undefined,
      }),
    ).toEqual([]);
  });

  it.each([
    ['image', { aspectRatio: '1:1', outputs: 2, prompt: 'a cat' }],
    ['video', { duration: 5, imageUrl: 'https://x.test/a.png', prompt: 'p' }],
    ['voice', { prompt: 'hello', voiceId: 'voice-1' }],
    ['music', { duration: 60, prompt: 'calm piano' }],
  ] as const)('accepts the declared %s parameters', (type, parameters) => {
    expect(
      findInapplicableMediaGenerationParameters(type, { ...parameters, type }),
    ).toEqual([]);
  });
});

describe('generate tool schema', () => {
  const tool = getToolByName('generate');

  it('allows saved avatar narration instead of a prompt', () => {
    expect(tool?.parameters.required).toEqual(['type']);
    expect(tool?.parameters.oneOf).toHaveLength(2);
    const media = getToolsForSurface('mcp').find(
      (tool) => tool.name === 'generate_media',
    );
    expect(media?.parameters.properties.input).toMatchObject({
      anyOf: expect.arrayContaining([
        expect.objectContaining({
          properties: expect.objectContaining({
            photoIngredientId: expect.objectContaining({ type: 'string' }),
            audioIngredientId: expect.objectContaining({ type: 'string' }),
            motion: expect.objectContaining({ type: 'object' }),
          }),
        }),
      ]),
    });
    expect(tool?.parameters.properties.type).toMatchObject({
      enum: [...MEDIA_GENERATION_TYPES],
    });
  });

  it('declares every parameter in MEDIA_GENERATION_TYPE_PARAMETERS and nothing else', () => {
    const declared = new Set(Object.keys(tool?.parameters.properties ?? {}));
    const accepted = new Set(
      MEDIA_GENERATION_TYPES.flatMap((type) => [
        ...MEDIA_GENERATION_TYPE_PARAMETERS[type],
      ]),
    );

    expect([...declared].sort()).toEqual([...accepted].sort());
  });
});

describe('source-video edit surface', () => {
  it('exposes an explicit source on the connected MCP media action', () => {
    const media = getToolsForSurface('mcp').find(
      (tool) => tool.name === 'generate_media',
    );
    expect(media?.parameters.properties.input).toMatchObject({
      anyOf: expect.arrayContaining([
        expect.objectContaining({
          properties: expect.objectContaining({
            sourceVideoId: expect.objectContaining({
              type: 'string',
              description: expect.stringContaining('Owned Library video'),
            }),
          }),
        }),
      ]),
    });
    expect(
      getToolByName('generate')?.parameters.properties.videoReferences,
    ).toMatchObject({ description: expect.stringContaining('reference') });
    expect(
      findInapplicableMediaGenerationParameters('video', {
        sourceVideoId: 'owned-source',
      }),
    ).toEqual([]);
    expect(
      findInapplicableMediaGenerationParameters('image', {
        sourceVideoId: 'owned-source',
      }),
    ).toEqual(['sourceVideoId']);
  });
});
