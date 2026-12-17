import { describe, expect, it } from 'vitest';
import {
  findInapplicableMediaTransformParameters,
  getMediaTransformOperation,
  isDigitalTwinTransformOperation,
  isFreeMediaTransformOperation,
  isMediaTransformOperation,
  MEDIA_TRANSFORM_OPERATION_PARAMETERS,
  MEDIA_TRANSFORM_OPERATIONS,
  MEDIA_TRANSFORM_RESULT_KINDS,
  MEDIA_TRANSFORM_TOOL_NAME,
} from './media-transform';
import { getToolByName } from './tool-registry';

describe('media transform operation parsing', () => {
  it('names the single transform_media tool and its operations', () => {
    expect(MEDIA_TRANSFORM_TOOL_NAME).toBe('transform_media');
    expect([...MEDIA_TRANSFORM_OPERATIONS]).toEqual([
      'edit',
      'reframe',
      'upscale',
      'upscale_quote',
      'merge',
      'translate',
      'digital_twin',
      'digital_twin_consent',
      'segment_image',
      'segment_video',
      'video_sfx',
      'transform_status',
    ]);
  });

  it.each([
    ['edit', false, false],
    ['reframe', false, false],
    ['upscale', false, false],
    ['upscale_quote', false, true],
    ['merge', false, true],
    ['translate', false, false],
    ['digital_twin', true, true],
    ['digital_twin_consent', true, true],
  ] as const)(
    'operation %s: digital twin %s, free and brandless %s',
    (operation, isTwin, isFree) => {
      expect(isDigitalTwinTransformOperation(operation)).toBe(isTwin);
      expect(isFreeMediaTransformOperation(operation)).toBe(isFree);
    },
  );

  it.each(MEDIA_TRANSFORM_OPERATIONS)(
    'reads operation %s from a transform_media call',
    (operation) => {
      expect(getMediaTransformOperation('transform_media', { operation })).toBe(
        operation,
      );
      expect(isMediaTransformOperation(operation)).toBe(true);
    },
  );

  it.each([
    ['another tool', 'generate', { operation: 'edit' }],
    ['a removed per-operation tool', 'edit_image', { operation: 'edit' }],
    ['an unknown operation', 'transform_media', { operation: 'crop' }],
    ['a missing operation', 'transform_media', {}],
    ['a non-string operation', 'transform_media', { operation: 1 }],
    ['null parameters', 'transform_media', null],
    ['undefined parameters', 'transform_media', undefined],
  ])('returns undefined for %s', (_label, name, parameters) => {
    expect(getMediaTransformOperation(name, parameters)).toBeUndefined();
  });

  it('maps image operations to image cards, merge and translate to video', () => {
    expect(MEDIA_TRANSFORM_RESULT_KINDS).toEqual({
      edit: 'image',
      merge: 'video',
      reframe: 'image',
      translate: 'video',
      upscale: 'image',
    });
  });
});

describe('inapplicable media transform parameters', () => {
  it('flags merge fields on an edit call', () => {
    expect(
      findInapplicableMediaTransformParameters('edit', {
        ids: ['a', 'b'],
        imageId: 'img-1',
        operation: 'edit',
        prompt: 'make it blue',
        transition: 'fade',
      }),
    ).toEqual(['ids', 'transition']);
  });

  it('accepts a video and its languages on translate and flags a model', () => {
    expect(
      findInapplicableMediaTransformParameters('translate', {
        languages: ['de'],
        model: 'topazlabs/video-upscale',
        operation: 'translate',
        videoId: 'video-1',
      }),
    ).toEqual(['model']);
  });

  it('flags an edit prompt on a reframe call', () => {
    expect(
      findInapplicableMediaTransformParameters('reframe', {
        aspectRatio: '16:9',
        imageId: 'img-1',
        operation: 'reframe',
        prompt: 'make it blue',
      }),
    ).toEqual(['prompt']);
  });

  it('flags imageId on an upscale call, which takes imageUrl', () => {
    expect(
      findInapplicableMediaTransformParameters('upscale', {
        imageId: 'img-1',
        imageUrl: 'https://cdn.example.com/a.png',
        operation: 'upscale',
      }),
    ).toEqual(['imageId']);
  });

  it('accepts the video upscale options on upscale and its quote alike', () => {
    const options = {
      model: 'topazlabs/video-upscale',
      targetFps: 30,
      targetResolution: '1080p',
      videoId: 'video-1',
    };
    expect(
      findInapplicableMediaTransformParameters('upscale', {
        ...options,
        operation: 'upscale',
      }),
    ).toEqual([]);
    expect(
      findInapplicableMediaTransformParameters('upscale_quote', {
        ...options,
        operation: 'upscale_quote',
      }),
    ).toEqual([]);
    expect(
      findInapplicableMediaTransformParameters('upscale_quote', {
        imageUrl: 'https://cdn.example.com/a.png',
        operation: 'upscale_quote',
      }),
    ).toEqual(['imageUrl']);
  });

  it('treats zoom fields as inapplicable to merge', () => {
    expect(
      findInapplicableMediaTransformParameters('merge', {
        ids: ['a', 'b'],
        operation: 'merge',
        zoomConfigs: [],
        zoomEaseCurve: 'easyinoutexpo',
      }),
    ).toEqual(['zoomConfigs', 'zoomEaseCurve']);
  });

  it('ignores undefined and null values', () => {
    expect(
      findInapplicableMediaTransformParameters('merge', {
        ids: ['a', 'b'],
        imageId: null,
        operation: 'merge',
        prompt: undefined,
      }),
    ).toEqual([]);
  });

  it('accepts every documented field for its own operation', () => {
    for (const operation of MEDIA_TRANSFORM_OPERATIONS) {
      const parameters = Object.fromEntries(
        [...MEDIA_TRANSFORM_OPERATION_PARAMETERS[operation]].map((key) => [
          key,
          'x',
        ]),
      );
      expect(
        findInapplicableMediaTransformParameters(operation, parameters),
      ).toEqual([]);
    }
  });
});

describe('transform_media tool definition', () => {
  const tool = getToolByName('transform_media');

  it('is one agent and MCP generation tool with a flat schema', () => {
    expect(tool?.surfaces).toMatchObject({ agent: true, mcp: true });
    expect(tool?.toolset).toBe('generation');
    expect(tool?.mutationPolicy).toBe('direct');
    expect(tool?.parameters.required).toEqual(['operation']);
    expect(tool?.parameters).not.toHaveProperty('oneOf');
    expect(tool?.parameters.properties.operation).toMatchObject({
      enum: [
        'edit',
        'reframe',
        'upscale',
        'upscale_quote',
        'merge',
        'translate',
        'digital_twin',
        'digital_twin_consent',
        'segment_image',
        'segment_video',
        'video_sfx',
        'transform_status',
      ],
    });
  });

  it('is open-world and not read-only', () => {
    expect(tool?.annotations).toMatchObject({
      destructiveHint: false,
      openWorldHint: true,
      readOnlyHint: false,
    });
  });

  it('does not declare the unsupported merge zoom fields', () => {
    expect(tool?.parameters.properties).not.toHaveProperty('zoomEaseCurve');
    expect(tool?.parameters.properties).not.toHaveProperty('zoomConfigs');
  });

  it('prefixes every operation-specific field with the operations it applies to', () => {
    const shared = new Set(['operation', 'brandId']);
    for (const [key, schema] of Object.entries(
      tool?.parameters.properties ?? {},
    )) {
      if (shared.has(key)) continue;
      const description = String(
        (schema as { description?: string }).description,
      );
      expect(description, key).toMatch(
        /^(edit|reframe|upscale|upscale_quote|merge|translate|digital_twin|digital_twin_consent|segment_image|segment_video|video_sfx|transform_status)[,.:]/,
      );
    }
  });

  it('documents each declared field under an operation that accepts it', () => {
    for (const [key, schema] of Object.entries(
      tool?.parameters.properties ?? {},
    )) {
      if (key === 'operation' || key === 'brandId') continue;
      const owners = MEDIA_TRANSFORM_OPERATIONS.filter((operation) =>
        MEDIA_TRANSFORM_OPERATION_PARAMETERS[operation].has(key),
      );
      expect(owners.length, key).toBeGreaterThan(0);
      const description = String(
        (schema as { description?: string }).description,
      );
      for (const owner of owners) {
        expect(description, `${key} mentions ${owner}`).toContain(owner);
      }
    }
  });
});
