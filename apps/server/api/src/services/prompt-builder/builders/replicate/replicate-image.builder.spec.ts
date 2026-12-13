// Mock the helpers module
vi.mock('@genfeedai/helpers', async () => ({
  ...(await vi.importActual('@genfeedai/helpers')),
  getDefaultAspectRatio: vi.fn(() => '16:9'),
  normalizeAspectRatioForModel: vi.fn(
    (_model: string, ratio: string) => ratio || '16:9',
  ),
}));

// Mock schema util — we control schema loading in tests
vi.mock('@api/services/prompt-builder/utils/replicate-schema.util', () => ({
  assertRequiredSchemaInput: vi.fn(),
  detectImageReferenceFields: vi.fn(() => []),
  getArrayImageLimit: vi.fn(() => undefined),
  getSchemaDefault: vi.fn(() => undefined),
  isArrayImageField: vi.fn(() => false),
  resolveModelSchema: vi.fn(() => null),
  replicateModelIdToSlug: vi.fn((modelId: string) => modelId.split('/').pop()),
  schemaHasField: vi.fn(() => false),
}));

import { ReplicateImageBuilder } from '@api/services/prompt-builder/builders/replicate/replicate-image.builder';
import type { PromptBuilderParams } from '@api/services/prompt-builder/interfaces/prompt-builder-params.interface';
import type { ReplicateModelSchema } from '@api/services/prompt-builder/interfaces/replicate-schema.interface';
import {
  detectImageReferenceFields,
  getArrayImageLimit,
  getSchemaDefault,
  isArrayImageField,
  resolveModelSchema,
  schemaHasField,
} from '@api/services/prompt-builder/utils/replicate-schema.util';
import { ModelCategory } from '@genfeedai/contracts';
import { MODEL_KEYS } from '@genfeedai/contracts/constants';
import { getDefaultAspectRatio } from '@genfeedai/helpers';
import { REVIEWED_RATE_SHEET_ENTRIES } from '@genfeedai/pricing';
import type { ConfigService } from '@libs/config/config.service';

const RESOLUTION_PRICED_NANO_BANANA_RATES: Array<[string, unknown[]]> =
  REVIEWED_RATE_SHEET_ENTRIES.filter(
    (entry) =>
      entry.provider === 'replicate' &&
      entry.endpoint.startsWith('google/nano-banana') &&
      entry.rates.some((rate) => 'resolution' in rate.when),
  ).map((entry) => [
    entry.endpoint,
    entry.rates.map((rate) => rate.when.resolution),
  ]);

const createParams = (
  overrides: Partial<PromptBuilderParams> = {},
): PromptBuilderParams => ({
  modelCategory: overrides.modelCategory ?? ModelCategory.IMAGE,
  prompt: overrides.prompt ?? 'Test prompt',
  ...overrides,
});

type TestPromptInput = Record<string, unknown> & {
  aspect_ratio?: string;
  go_fast?: boolean;
  image?: string;
  image_input?: string[];
  input_images?: string[];
  num_outputs?: number;
  output_format?: string;
  prompt?: string;
  resolution?: string;
  safety_filter_level?: string;
  seed?: number;
};

describe('ReplicateImageBuilder', () => {
  let builder: ReplicateImageBuilder;

  const mockConfigService = {
    get: vi.fn(() => ''),
    isDevelopment: false,
  };

  beforeEach(() => {
    vi.clearAllMocks();

    (getDefaultAspectRatio as ReturnType<typeof vi.fn>).mockReturnValue('16:9');
    (resolveModelSchema as ReturnType<typeof vi.fn>).mockReturnValue(null);
    (detectImageReferenceFields as ReturnType<typeof vi.fn>).mockReturnValue(
      [],
    );
    (schemaHasField as ReturnType<typeof vi.fn>).mockReturnValue(false);
    (isArrayImageField as ReturnType<typeof vi.fn>).mockReturnValue(false);
    (getArrayImageLimit as ReturnType<typeof vi.fn>).mockReturnValue(undefined);

    builder = new ReplicateImageBuilder(
      mockConfigService as unknown as ConfigService,
    );
  });

  const buildImagePrompt = (
    model: string,
    params: PromptBuilderParams,
    prompt: string,
  ) => builder.buildPrompt(model, params, prompt) as TestPromptInput;

  describe('supportsModel', () => {
    it('should return true for any model (generic fallback)', () => {
      expect(builder.supportsModel(MODEL_KEYS.REPLICATE_GOOGLE_IMAGEN_4)).toBe(
        true,
      );
      expect(builder.supportsModel('some-new/model' as string)).toBe(true);
    });
  });

  describe('getSupportedModels', () => {
    it('should return dedicated models list', () => {
      const models = builder.getSupportedModels();
      expect(models).toContain(MODEL_KEYS.REPLICATE_GOOGLE_IMAGEN_4);
      expect(models).toContain(MODEL_KEYS.REPLICATE_GOOGLE_NANO_BANANA_2_1);
      expect(models).toContain(MODEL_KEYS.REPLICATE_GOOGLE_NANO_BANANA_3);
      expect(models).toContain(MODEL_KEYS.REPLICATE_GOOGLE_NANO_BANANA_2_LITE);
      expect(models).toContain(
        MODEL_KEYS.REPLICATE_BLACK_FOREST_LABS_FLUX_2_PRO,
      );
      expect(models.length).toBeGreaterThan(0);
    });
  });

  describe('buildPrompt - dedicated models', () => {
    it('should send a transparent background to Nano Banana 3 as PNG', () => {
      const result = buildImagePrompt(
        MODEL_KEYS.REPLICATE_GOOGLE_NANO_BANANA_3,
        createParams({ transparentBackground: true }),
        'A product cutout',
      );

      expect(result).toMatchObject({
        output_format: 'png',
        transparent_background: true,
      });
    });

    it.each([
      MODEL_KEYS.REPLICATE_GOOGLE_NANO_BANANA_2,
      MODEL_KEYS.REPLICATE_GOOGLE_NANO_BANANA_2_1,
    ])('should not send a transparent background to %s', (model) => {
      const result = buildImagePrompt(
        model,
        createParams({ transparentBackground: true }),
        'A product cutout',
      );

      expect(result).not.toHaveProperty('transparent_background');
      expect(result).toMatchObject({ output_format: 'jpg' });
    });

    it('serializes a 4:5 FLUX.3 crop from portrait dimensions', () => {
      expect(
        buildImagePrompt(
          MODEL_KEYS.REPLICATE_BLACK_FOREST_LABS_FLUX_3_IMAGE,
          createParams({ height: 1280, width: 1024 }),
          'A portrait',
        ),
      ).toMatchObject({ aspect_ratio: '4:5' });
    });

    it('should derive the FLUX.3 aspect ratio from square dimensions instead of auto', () => {
      const result = buildImagePrompt(
        MODEL_KEYS.REPLICATE_BLACK_FOREST_LABS_FLUX_3_IMAGE,
        createParams({ height: 1024, width: 1024 }),
        'A square image',
      );

      expect(result).toMatchObject({ aspect_ratio: '1:1' });
    });

    it('should keep FLUX.3 on auto without dimensions and prefer an explicit aspect ratio', () => {
      expect(
        buildImagePrompt(
          MODEL_KEYS.REPLICATE_BLACK_FOREST_LABS_FLUX_3_IMAGE,
          createParams({}),
          'No size',
        ),
      ).toMatchObject({ aspect_ratio: 'auto' });
      expect(
        buildImagePrompt(
          MODEL_KEYS.REPLICATE_BLACK_FOREST_LABS_FLUX_3_IMAGE,
          createParams({ aspectRatio: '4:5', height: 1024, width: 1024 }),
          'Explicit',
        ),
      ).toMatchObject({ aspect_ratio: '4:5' });
    });

    it.each([
      MODEL_KEYS.REPLICATE_GOOGLE_NANO_BANANA_2,
      MODEL_KEYS.REPLICATE_GOOGLE_NANO_BANANA_PRO,
      MODEL_KEYS.REPLICATE_BLACK_FOREST_LABS_FLUX_KONTEXT_PRO,
    ])('matches an unsized reference for %s', (model) => {
      expect(
        buildImagePrompt(
          model,
          createParams({
            references: ['https://example.com/image.jpg'],
          }),
          'A portrait',
        ),
      ).toMatchObject({ aspect_ratio: 'match_input_image' });
    });

    it('should build Nano Banana 2 Lite without unsupported resolution fields', () => {
      const references = Array.from(
        { length: 16 },
        (_, index) => `https://example.com/reference-${index + 1}.jpg`,
      );
      const result = buildImagePrompt(
        MODEL_KEYS.REPLICATE_GOOGLE_NANO_BANANA_2_LITE,
        createParams({
          height: 1024,
          outputFormat: 'png',
          references,
          resolution: '2K',
          width: 1024,
        }),
        'A lightweight image',
      );

      expect(result).toMatchObject({
        aspect_ratio: '1:1',
        image_input: references.slice(0, 14),
        output_format: 'png',
        prompt: 'A lightweight image',
      });
      expect(result.resolution).toBeUndefined();
    });

    it.each([
      [MODEL_KEYS.REPLICATE_GOOGLE_NANO_BANANA_2, undefined, '1K'],
      [MODEL_KEYS.REPLICATE_GOOGLE_NANO_BANANA_PRO, undefined, '2K'],
      [MODEL_KEYS.REPLICATE_GOOGLE_NANO_BANANA_2, '4k', '4K'],
      [MODEL_KEYS.REPLICATE_GOOGLE_NANO_BANANA_PRO, '1k', '1K'],
    ])(
      'should send %s with the resolution tier Replicate bills (%s -> %s)',
      (model, resolution, expected) => {
        const result = buildImagePrompt(
          model,
          createParams({ height: 1024, resolution, width: 1024 }),
          'A priced image',
        );

        expect(result.resolution).toBe(expected);
      },
    );

    it('should send the schema default tier over the built-in one for Nano Banana 2.1', () => {
      vi.mocked(resolveModelSchema).mockReturnValueOnce({
        properties: { resolution: { default: '2K', type: 'string' } },
        required: [],
        type: 'object',
      } as unknown as ReplicateModelSchema);
      vi.mocked(getSchemaDefault).mockReturnValueOnce('2K');

      expect(
        buildImagePrompt(
          MODEL_KEYS.REPLICATE_GOOGLE_NANO_BANANA_2_1,
          createParams({ height: 1024, width: 1024 }),
          'A priced image',
        ).resolution,
      ).toBe('2K');
    });

    // API-GENFEED-AI-BE: Nano Banana 2.1 sent no resolution when its model row
    // carried no input schema, so its quote found no reviewed rate and the
    // request failed with "Unpriced or ambiguous variant: output".
    it.each(RESOLUTION_PRICED_NANO_BANANA_RATES)(
      'should send %s a resolution its reviewed rates price when none is requested',
      (model, pricedResolutions) => {
        const result = buildImagePrompt(
          model,
          createParams({ height: 1024, width: 1024 }),
          'A priced image',
        );

        expect(pricedResolutions).toContain(result.resolution);
      },
    );

    it('should route Imagen 4 to dedicated builder', () => {
      const result = buildImagePrompt(
        MODEL_KEYS.REPLICATE_GOOGLE_IMAGEN_4,
        createParams({ height: 1024, width: 1024 }),
        'A beautiful image',
      );

      expect(result.prompt).toBe('A beautiful image');
      expect(result.safety_filter_level).toBe('block_only_high');
    });

    it('should route FLUX Schnell to dedicated builder', () => {
      const result = buildImagePrompt(
        MODEL_KEYS.REPLICATE_BLACK_FOREST_LABS_FLUX_SCHNELL,
        createParams({ height: 1024, outputs: 2, width: 1024 }),
        'Fast image',
      );

      expect(result.go_fast).toBe(true);
      expect(result.num_outputs).toBe(2);
    });
  });

  // =========================================================================
  // buildPrompt - Generic builder (no schema available)
  // =========================================================================
  describe('buildGenericImagePrompt - no schema', () => {
    it('should produce basic input with prompt, aspect_ratio, output_format', () => {
      const result = buildImagePrompt(
        'new-vendor/new-model' as string,
        createParams({ height: 1024, width: 1024 }),
        'A generic prompt',
      );

      expect(result.prompt).toBe('A generic prompt');
      expect(result.aspect_ratio).toBe('1:1');
      expect(result.output_format).toBe('jpg');
    });

    it('should include seed when provided', () => {
      const result = buildImagePrompt(
        'new-vendor/new-model' as string,
        createParams({ seed: 42 }),
        'Seeded prompt',
      );

      expect(result.seed).toBe(42);
    });

    it('should include resolution when provided', () => {
      const result = buildImagePrompt(
        'new-vendor/new-model' as string,
        createParams({ resolution: '2K' }),
        'High res prompt',
      );

      expect(result.resolution).toBe('2K');
    });

    it('should include image_input for references when no schema', () => {
      const result = buildImagePrompt(
        'new-vendor/new-model' as string,
        createParams({
          references: ['https://example.com/img.jpg'],
        }),
        'With reference',
      );

      expect(result.image_input).toEqual(['https://example.com/img.jpg']);
    });

    it('should use match_input_image aspect_ratio when references provided', () => {
      const result = buildImagePrompt(
        'new-vendor/new-model' as string,
        createParams({
          references: ['https://example.com/img.jpg'],
        }),
        'With reference',
      );

      expect(result.aspect_ratio).toBe('match_input_image');
    });

    it('should use custom output format when provided', () => {
      const result = buildImagePrompt(
        'new-vendor/new-model' as string,
        createParams({ outputFormat: 'png' }),
        'PNG output',
      );

      expect(result.output_format).toBe('png');
    });
  });

  // =========================================================================
  // buildPrompt - Schema-driven generic builder
  // =========================================================================
  describe('buildGenericImagePrompt - with schema', () => {
    const fluxLikeSchema: ReplicateModelSchema = {
      properties: {
        aspect_ratio: {
          enum: ['1:1', '16:9', '9:16'],
          type: 'string',
        },
        input_images: {
          description: 'Maximum 8 images',
          items: { format: 'uri', type: 'string' },
          type: 'array',
        },
        output_format: {
          enum: ['jpg', 'png', 'webp'],
          type: 'string',
        },
        output_quality: {
          default: 80,
          maximum: 100,
          minimum: 0,
          type: 'integer',
        },
        prompt: { type: 'string' },
        resolution: {
          enum: ['0.5 MP', '1 MP', '2 MP'],
          type: 'string',
        },
        seed: { type: 'integer' },
      },
      required: ['prompt'],
      type: 'object',
    };

    const autoResolutionSchema: ReplicateModelSchema = {
      properties: {
        prompt: { type: 'string' },
        resolution: {
          default: 'auto',
          enum: ['auto', 'match_first_image', '1MP', '2MP', '4MP'],
          type: 'string',
        },
      },
      required: ['prompt'],
      type: 'object',
    };

    it.each([
      ['an omitted resolution', undefined, '1MP'],
      ['auto', 'auto', '1MP'],
      ['a size the schema lacks', 'hd', '1MP'],
      ['a listed size in another case', '2mp', '2MP'],
      ['a listed size', '4MP', '4MP'],
    ])(
      'sends a concrete size for %s when the schema default is auto',
      (_label, requested, expected) => {
        vi.mocked(resolveModelSchema).mockReturnValue(autoResolutionSchema);
        const result = buildImagePrompt(
          'acme/auto-image',
          createParams({ resolution: requested }),
          'A prompt',
        );
        expect(result.resolution).toBe(expected);
      },
    );

    const imagenLikeSchema: ReplicateModelSchema = {
      properties: {
        aspect_ratio: {
          enum: ['1:1', '16:9', '9:16'],
          type: 'string',
        },
        output_format: {
          enum: ['jpg', 'png'],
          type: 'string',
        },
        prompt: { type: 'string' },
        safety_filter_level: {
          enum: [
            'block_low_and_above',
            'block_medium_and_above',
            'block_only_high',
          ],
          type: 'string',
        },
      },
      required: ['prompt'],
      type: 'object',
    };

    const singleImageSchema: ReplicateModelSchema = {
      properties: {
        aspect_ratio: { type: 'string' },
        image: { format: 'uri', type: 'string' },
        prompt: { type: 'string' },
        seed: { type: 'integer' },
      },
      required: ['prompt'],
      type: 'object',
    };

    it('should map references to schema-detected array field', () => {
      (resolveModelSchema as ReturnType<typeof vi.fn>).mockReturnValue(
        fluxLikeSchema,
      );
      (detectImageReferenceFields as ReturnType<typeof vi.fn>).mockReturnValue([
        'input_images',
      ]);
      (isArrayImageField as ReturnType<typeof vi.fn>).mockReturnValue(true);
      (getArrayImageLimit as ReturnType<typeof vi.fn>).mockReturnValue(8);

      const result = buildImagePrompt(
        'new-vendor/flux-like' as string,
        createParams({
          references: [
            'https://example.com/1.jpg',
            'https://example.com/2.jpg',
          ],
        }),
        'Multi-image prompt',
      );

      expect(result.aspect_ratio).toBe('16:9');
      expect(result.input_images).toEqual([
        'https://example.com/1.jpg',
        'https://example.com/2.jpg',
      ]);
      // Should NOT also have image_input (uses schema-detected field)
      expect(result.image_input).toBeUndefined();
    });

    it('should respect array image limit from schema', () => {
      (resolveModelSchema as ReturnType<typeof vi.fn>).mockReturnValue(
        fluxLikeSchema,
      );
      (detectImageReferenceFields as ReturnType<typeof vi.fn>).mockReturnValue([
        'input_images',
      ]);
      (isArrayImageField as ReturnType<typeof vi.fn>).mockReturnValue(true);
      (getArrayImageLimit as ReturnType<typeof vi.fn>).mockReturnValue(3);

      const references = Array.from(
        { length: 5 },
        (_, i) => `https://example.com/${i}.jpg`,
      );

      const result = buildImagePrompt(
        'new-vendor/limited-model' as string,
        createParams({ references }),
        'Limited images',
      );

      expect(result.input_images).toHaveLength(3);
    });

    it('should map references to single-value field for non-array schemas', () => {
      (resolveModelSchema as ReturnType<typeof vi.fn>).mockReturnValue(
        singleImageSchema,
      );
      (detectImageReferenceFields as ReturnType<typeof vi.fn>).mockReturnValue([
        'image',
      ]);
      (isArrayImageField as ReturnType<typeof vi.fn>).mockReturnValue(false);

      const result = buildImagePrompt(
        'new-vendor/single-image' as string,
        createParams({
          references: [
            'https://example.com/1.jpg',
            'https://example.com/2.jpg',
          ],
        }),
        'Single image ref',
      );

      expect(result.image).toBe('https://example.com/1.jpg');
      expect(result.image_input).toBeUndefined();
      expect(result.input_images).toBeUndefined();
    });

    it('should include safety_filter_level when schema has it', () => {
      (resolveModelSchema as ReturnType<typeof vi.fn>).mockReturnValue(
        imagenLikeSchema,
      );
      (schemaHasField as ReturnType<typeof vi.fn>).mockImplementation(
        (_schema: ReplicateModelSchema, field: string) =>
          field in imagenLikeSchema.properties,
      );

      const result = buildImagePrompt(
        'new-vendor/imagen-like' as string,
        createParams({ height: 1024, width: 1024 }),
        'Safe prompt',
      );

      expect(result.safety_filter_level).toBe('block_only_high');
    });

    it('should omit safety_filter_level when schema lacks it', () => {
      (resolveModelSchema as ReturnType<typeof vi.fn>).mockReturnValue(
        singleImageSchema,
      );
      (schemaHasField as ReturnType<typeof vi.fn>).mockImplementation(
        (_schema: ReplicateModelSchema, field: string) =>
          field in singleImageSchema.properties,
      );

      const result = buildImagePrompt(
        'new-vendor/no-safety' as string,
        createParams({ height: 1024, width: 1024 }),
        'No safety field',
      );

      expect(result.safety_filter_level).toBeUndefined();
    });

    it('should include output_format only when schema has it', () => {
      (resolveModelSchema as ReturnType<typeof vi.fn>).mockReturnValue(
        singleImageSchema,
      );
      (schemaHasField as ReturnType<typeof vi.fn>).mockImplementation(
        (_schema: ReplicateModelSchema, field: string) =>
          field in singleImageSchema.properties,
      );

      const result = buildImagePrompt(
        'new-vendor/no-output-format' as string,
        createParams(),
        'No output format',
      );

      // Schema doesn't have output_format, should not be set
      expect(result.output_format).toBeUndefined();
    });

    it('should include seed only when schema has it and param is provided', () => {
      (resolveModelSchema as ReturnType<typeof vi.fn>).mockReturnValue(
        singleImageSchema,
      );
      (schemaHasField as ReturnType<typeof vi.fn>).mockImplementation(
        (_schema: ReplicateModelSchema, field: string) =>
          field in singleImageSchema.properties,
      );

      const withSeed = buildImagePrompt(
        'new-vendor/with-seed' as string,
        createParams({ seed: 99 }),
        'Seeded',
      );
      expect(withSeed.seed).toBe(99);

      const withoutSeed = buildImagePrompt(
        'new-vendor/no-seed' as string,
        createParams(),
        'No seed',
      );
      expect(withoutSeed.seed).toBeUndefined();
    });

    it('should include resolution only when schema has it', () => {
      (resolveModelSchema as ReturnType<typeof vi.fn>).mockReturnValue(
        fluxLikeSchema,
      );
      (schemaHasField as ReturnType<typeof vi.fn>).mockImplementation(
        (_schema: ReplicateModelSchema, field: string) =>
          field in fluxLikeSchema.properties,
      );

      const result = buildImagePrompt(
        'new-vendor/with-resolution' as string,
        createParams({ resolution: '2 MP' }),
        'High res',
      );

      expect(result.resolution).toBe('2 MP');
    });

    it('should handle schema with no image reference fields gracefully', () => {
      (resolveModelSchema as ReturnType<typeof vi.fn>).mockReturnValue(
        imagenLikeSchema,
      );
      (detectImageReferenceFields as ReturnType<typeof vi.fn>).mockReturnValue(
        [],
      );
      (schemaHasField as ReturnType<typeof vi.fn>).mockImplementation(
        (_schema: ReplicateModelSchema, field: string) =>
          field in imagenLikeSchema.properties,
      );

      const result = buildImagePrompt(
        'new-vendor/no-refs' as string,
        createParams({
          references: ['https://example.com/img.jpg'],
        }),
        'No ref fields in schema',
      );

      // References provided but schema has no image field — should be dropped
      expect(result.image_input).toBeUndefined();
      expect(result.input_images).toBeUndefined();
      expect(result.image).toBeUndefined();
    });
  });
});
