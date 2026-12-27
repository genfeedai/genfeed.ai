vi.mock('@genfeedai/config', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@genfeedai/config')>();

  return {
    ...actual,
    isCloudDeployment: vi.fn(() => false),
  };
});

import type { ModelDocument } from '@api/collections/models/schemas/model.schema';
import { ModelsService } from '@api/collections/models/services/models.service';
import { OrganizationSettingsService } from '@api/collections/organization-settings/services/organization-settings.service';
import { billableProfile } from '@api/helpers/utils/credits/model-billable-quote.fixture';
import type { ModelSelectionOptions } from '@api/services/router/interfaces/router.interfaces';
import { RouterService } from '@api/services/router/router.service';
import { isCloudDeployment } from '@genfeedai/config';
import { ModelCategory, ModelLifecycle } from '@genfeedai/contracts';
import {
  CURATED_MEDIA_MODELS,
  DEFAULT_CONTEXT_EMBEDDING_MODEL,
  getModelCatalogForDeployment,
  hasEndFrame,
  LOWEST_COST_AGENT_CHAT_MODEL_KEY,
  MODEL_KEYS,
} from '@genfeedai/contracts/constants';
import { testId } from '@helpers/testing/test-id.helper';
import { LoggerService } from '@libs/logger/logger.service';
import {
  ForbiddenException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { Test, type TestingModule } from '@nestjs/testing';

const defaultModelId = testId('model');

describe('RouterService', () => {
  let service: RouterService;
  let modelsService: vi.Mocked<ModelsService>;
  let loggerService: vi.Mocked<LoggerService>;
  let orgSettingsService: {
    resolveEnabledModelIds: ReturnType<typeof vi.fn>;
  };

  const createMockModel = (overrides: Record<string, unknown> = {}) =>
    ({
      id: defaultModelId,
      capabilities: [],
      category: ModelCategory.IMAGE,
      cost: 50,
      costTier: 'medium' as const,
      isActive: true,
      isDefault: false,
      isDeleted: false,
      isDiscovered: false,
      isFree: false,
      isHighlighted: false,
      key: 'test-model',
      label: 'Test Model',
      lifecycle: ModelLifecycle.RECOMMENDED,
      maxDimensions: { height: 2048, width: 2048 },
      provider: 'test-provider',
      qualityTier: 'standard' as const,
      recommendedFor: [],
      speedTier: 'medium' as const,
      supportsFeatures: [],
      organizationId: null,
      ...overrides,
    }) as unknown as ModelDocument;

  beforeEach(async () => {
    const mockModelsService = {
      findAllActive: vi.fn(),
      findBillablePricingProfile: vi.fn(async (key: string) =>
        billableProfile({ key }),
      ),
      findOne: vi.fn(),
    };

    const mockLoggerService = {
      debug: vi.fn(),
      error: vi.fn(),
      log: vi.fn(),
      warn: vi.fn(),
    };

    const mockOrgSettingsService = {
      resolveEnabledModelIds: vi.fn().mockResolvedValue([]),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        RouterService,
        {
          provide: ModelsService,
          useValue: mockModelsService,
        },
        {
          provide: LoggerService,
          useValue: mockLoggerService,
        },
        {
          provide: OrganizationSettingsService,
          useValue: mockOrgSettingsService,
        },
      ],
    }).compile();

    service = module.get<RouterService>(RouterService);
    modelsService = module.get(ModelsService);
    loggerService = module.get(LoggerService);
    orgSettingsService = mockOrgSettingsService;
  });

  afterEach(() => {
    vi.mocked(isCloudDeployment).mockReturnValue(false);
    vi.unstubAllEnvs();
    vi.clearAllMocks();
  });

  describe('service definition', () => {
    it('should be defined', () => {
      expect(service).toBeDefined();
    });
  });

  describe('selectModel', () => {
    it('never routes writing to an image-reading model', async () => {
      modelsService.findAllActive.mockResolvedValue([
        createMockModel({
          capabilities: ['brand-ocr'],
          category: ModelCategory.TEXT,
          key: 'fal-ai/florence-2-large',
          qualityTier: 'ultra',
        }),
        createMockModel({
          category: ModelCategory.TEXT,
          key: 'writer',
          qualityTier: 'basic',
        }),
      ]);

      const result = await service.selectModel({
        category: ModelCategory.TEXT,
        prioritize: 'quality',
        prompt: 'Write a post',
      });

      expect(result.selectedModel).toBe('writer');
      expect(result.alternatives.map((row) => row.model)).not.toContain(
        'fal-ai/florence-2-large',
      );
    });

    describe('video requests', () => {
      const shortOnly = {
        category: ModelCategory.VIDEO,
        costTier: 'low',
        durations: [5, 10],
        key: 'short-only',
        qualityTier: 'basic',
        speedTier: 'fast',
      };
      const videoDefault = {
        category: ModelCategory.VIDEO,
        durations: [5, 10, 15],
        isDefault: true,
        key: 'video-default',
        qualityTier: 'high',
      };
      const longest = {
        category: ModelCategory.VIDEO,
        costTier: 'high',
        durations: [5, 10, 15, 30, 45],
        key: 'longest',
        qualityTier: 'high',
      };
      const selectVideo = async (
        models: Record<string, unknown>[],
        options: Partial<ModelSelectionOptions> = {},
      ) => {
        modelsService.findAllActive.mockResolvedValue(
          models.map(createMockModel),
        );
        orgSettingsService.resolveEnabledModelIds.mockResolvedValue([
          defaultModelId,
        ]);
        const { selectedModel } = await service.selectModel({
          category: ModelCategory.VIDEO,
          prompt: 'a cat jumps off a sofa',
          ...options,
        });
        return selectedModel;
      };

      it('keeps the default model for a short prompt', async () => {
        await expect(selectVideo([shortOnly, videoDefault])).resolves.toBe(
          'video-default',
        );
      });

      it.each([
        ['cost', 10, 'short-only'],
        ['cost', 15, 'video-default'],
        ['balanced', 30, 'longest'],
      ] as const)(
        'picks a %s model that can run %i seconds',
        async (prioritize, duration, expected) => {
          await expect(
            selectVideo([shortOnly, videoDefault, longest], {
              duration,
              prioritize,
            }),
          ).resolves.toBe(expected);
        },
      );

      it('refuses a length no model reaches and names the longest', async () => {
        await expect(
          selectVideo([shortOnly, videoDefault, longest], { duration: 60 }),
        ).rejects.toThrow(
          'The longest single clip available is 45 seconds, and 60 seconds were requested.',
        );
        // Asking for too much is not a fault to alert on.
        expect(loggerService.error).not.toHaveBeenCalled();
      });

      it('still rounds an ordinary length when only shorter models exist', async () => {
        await expect(
          selectVideo([{ ...shortOnly, durations: [4, 8] }], { duration: 10 }),
        ).resolves.toBe('short-only');
      });

      it('picks a model with sound when the request has speech', async () => {
        await expect(
          selectVideo(
            [
              { ...videoDefault, hasSpeech: false },
              { ...longest, hasSpeech: true },
            ],
            { speech: 'Hello there' },
          ),
        ).resolves.toBe('longest');
      });

      it.each([
        [false, 'longest'],
        [true, MODEL_KEYS.REPLICATE_WAN_VIDEO_WAN_2_2_I2V_FAST],
        [undefined, MODEL_KEYS.REPLICATE_WAN_VIDEO_WAN_2_2_I2V_FAST],
      ])(
        'uses a model that needs an image unless there is none (image: %s)',
        async (hasImageInput, expected) => {
          await expect(
            selectVideo(
              [
                {
                  ...videoDefault,
                  key: MODEL_KEYS.REPLICATE_WAN_VIDEO_WAN_2_2_I2V_FAST,
                },
                longest,
              ],
              { hasImageInput },
            ),
          ).resolves.toBe(expected);
        },
      );

      it.each([
        ['768p', 10, MODEL_KEYS.REPLICATE_MINIMAX_HAILUO_2_3],
        ['1080p', 6, MODEL_KEYS.REPLICATE_MINIMAX_HAILUO_2_3],
        ['1080p', 10, MODEL_KEYS.REPLICATE_KWAIVGI_KLING_V4],
        // Neither offers it, so the resolution does not narrow the choice.
        ['4320p', 10, MODEL_KEYS.REPLICATE_MINIMAX_HAILUO_2_3],
      ])(
        'picks a model that runs %s for %i seconds',
        async (resolution, duration, expected) => {
          await expect(
            selectVideo(
              [
                {
                  ...videoDefault,
                  durations: [6, 10],
                  key: MODEL_KEYS.REPLICATE_MINIMAX_HAILUO_2_3,
                },
                {
                  ...shortOnly,
                  key: MODEL_KEYS.REPLICATE_KWAIVGI_KLING_V4,
                },
              ],
              { duration, resolution },
            ),
          ).resolves.toBe(expected);
        },
      );

      it('edits a video with the recommended model that can, from the shipped catalog', async () => {
        await expect(
          selectVideo(
            getModelCatalogForDeployment(true)
              .filter(
                (entry) =>
                  entry.category === ModelCategory.VIDEO &&
                  entry.lifecycle === ModelLifecycle.RECOMMENDED,
              )
              .map((entry) => ({ ...entry, id: defaultModelId })),
            { requiresSourceVideoEdit: true, task: 'edit' },
          ),
        ).resolves.toBe(MODEL_KEYS.FAL_META_MUSE_VIDEO_2);
      });
    });

    it('ranks and offers alternatives only inside the admitted set, with no fallback for an empty set', async () => {
      modelsService.findAllActive.mockResolvedValue([
        createMockModel({
          key: 'incompatible',
          qualityTier: 'ultra',
          costTier: 'low',
        }),
        createMockModel({
          key: 'compatible-quality',
          qualityTier: 'ultra',
          costTier: 'high',
          speedTier: 'slow',
        }),
        createMockModel({
          key: 'compatible-cheap',
          qualityTier: 'basic',
          costTier: 'low',
          speedTier: 'fast',
        }),
      ]);
      const options: ModelSelectionOptions = {
        category: ModelCategory.IMAGE_EDIT,
        prompt: 'Edit the image',
        eligibleModelKeys: ['compatible-quality', 'compatible-cheap'],
      };
      const quality = await service.selectModel({
        ...options,
        prioritize: 'quality',
      });
      expect(quality.selectedModel).toBe('compatible-quality');
      expect(quality.alternatives.map((row) => row.model)).not.toContain(
        'incompatible',
      );
      const cheap = await service.selectModel({
        ...options,
        prioritize: 'cost',
      });
      expect(cheap.selectedModel).toBe('compatible-cheap');
      await expect(
        service.selectModel({ ...options, eligibleModelKeys: [] }),
      ).rejects.toThrow(ForbiddenException);
    });
    it('skips models the caller excluded and still ranks the rest', async () => {
      modelsService.findAllActive.mockResolvedValue([
        createMockModel({ key: 'unpriced-best', qualityTier: 'ultra' }),
        createMockModel({ key: 'priced-basic', qualityTier: 'basic' }),
      ]);
      const options: ModelSelectionOptions = {
        category: ModelCategory.IMAGE_EDIT,
        prioritize: 'quality',
        prompt: 'Edit the image',
      };
      expect((await service.selectModel(options)).selectedModel).toBe(
        'unpriced-best',
      );
      const rerouted = await service.selectModel({
        ...options,
        excludedModelKeys: ['unpriced-best'],
      });
      expect(rerouted.selectedModel).toBe('priced-basic');
      expect(rerouted.alternatives.map((row) => row.model)).not.toContain(
        'unpriced-best',
      );
    });
    it('routes an attached end frame only to models that accept one', async () => {
      const videoKeys = Object.values(MODEL_KEYS) as string[];
      const withEndFrame = videoKeys.find((key) => hasEndFrame(key));
      const withoutEndFrame = MODEL_KEYS.REPLICATE_GOOGLE_VEO_2;
      expect(withEndFrame).toBeDefined();
      modelsService.findAllActive.mockResolvedValue([
        createMockModel({
          category: ModelCategory.VIDEO,
          key: withoutEndFrame,
          qualityTier: 'ultra',
        }),
        createMockModel({
          category: ModelCategory.VIDEO,
          key: withEndFrame,
          qualityTier: 'basic',
        }),
      ]);
      const options: ModelSelectionOptions = {
        category: ModelCategory.VIDEO,
        prioritize: 'quality',
        prompt: 'A slow dolly shot',
      };

      expect((await service.selectModel(options)).selectedModel).toBe(
        withoutEndFrame,
      );
      expect(
        (await service.selectModel({ ...options, requiresEndFrame: true }))
          .selectedModel,
      ).toBe(withEndFrame);
    });
    describe('admission quote filter', () => {
      it('skips an Auto candidate whose tariff admission would refuse', async () => {
        const unpriced = createMockModel({
          key: 'google/nano-banana-2-lite',
          qualityTier: 'ultra',
        });
        const priced = createMockModel({ key: 'google/imagen-4' });
        modelsService.findAllActive.mockResolvedValue([unpriced, priced]);
        modelsService.findBillablePricingProfile.mockImplementation(
          async (key: string) =>
            billableProfile({
              key,
              cost: key === 'google/nano-banana-2-lite' ? 0 : 10,
            }),
        );

        const result = await service.selectModel({
          category: ModelCategory.IMAGE,
          prioritize: 'quality',
          prompt: 'A minimalist logo',
        });

        expect(result.selectedModel).toBe('google/imagen-4');
      });

      it('keeps a model with reviewed pricing routable while a provider price change awaits approval', async () => {
        modelsService.findAllActive.mockResolvedValue([
          createMockModel({ key: 'google/imagen-4', qualityTier: 'ultra' }),
        ]);
        modelsService.findBillablePricingProfile.mockResolvedValue(
          billableProfile({
            hasPendingRate: true,
            key: 'google/imagen-4',
            requiresReviewedRates: true,
            reviewedPricing: {
              currency: 'USD',
              isFree: false,
              rates: [
                {
                  component: 'output',
                  unit: 'output',
                  unitPriceUsd: 0.1,
                  when: {},
                },
              ],
              reviewStatus: 'approved',
              sourceUrl: 'https://example.test/rates',
              verifiedAt: '2026-10-01T00:00:00.000Z',
              version: 'rate-v1',
            },
          }),
        );

        const result = await service.selectModel({
          category: ModelCategory.IMAGE,
          prioritize: 'quality',
          prompt: 'A logo',
        });

        expect(result.selectedModel).toBe('google/imagen-4');
      });

      it('keeps reviewed variant rates eligible without sample selectors', async () => {
        modelsService.findAllActive.mockResolvedValue([
          createMockModel({ key: 'fal/variant' }),
        ]);
        modelsService.findBillablePricingProfile.mockResolvedValue(
          billableProfile({
            key: 'fal/variant',
            requiredSelectorKeys: ['resolution'],
            requiresReviewedRates: true,
            reviewedPricing: {
              currency: 'USD',
              isFree: false,
              rates: [
                {
                  component: 'output',
                  unit: 'output',
                  unitPriceUsd: 0.1,
                  when: { resolution: '1K' },
                },
              ],
              reviewStatus: 'approved',
              sourceUrl: 'https://example.test/rates',
              verifiedAt: '2026-10-01T00:00:00.000Z',
              version: 'rate-v1',
            },
          }),
        );

        const result = await service.selectModel({
          category: ModelCategory.IMAGE,
          prioritize: 'balanced',
          prompt: 'A logo',
        });

        expect(result.selectedModel).toBe('fal/variant');
      });

      it('names pricing when every enabled candidate is unpriceable', async () => {
        modelsService.findAllActive.mockResolvedValue([
          createMockModel({ key: 'replicate/unpriced' }),
        ]);
        modelsService.findBillablePricingProfile.mockResolvedValue(null);

        await expect(
          service.selectModel({
            category: ModelCategory.IMAGE,
            prioritize: 'balanced',
            prompt: 'A logo',
          }),
        ).rejects.toBeInstanceOf(ServiceUnavailableException);
      });

      it('routes voice to HeyGen Voice only while its reviewed character rate prices it', async () => {
        const heygenVoice = CURATED_MEDIA_MODELS.find(
          (model) => model.key === MODEL_KEYS.HEYGEN_VOICE,
        );
        if (!heygenVoice)
          throw new Error('The catalog must carry HeyGen Voice');
        modelsService.findAllActive.mockResolvedValue([
          createMockModel({
            ...heygenVoice,
            category: ModelCategory.VOICE,
            isDefault: true,
          }),
        ]);
        modelsService.findBillablePricingProfile.mockResolvedValue(
          billableProfile({
            key: MODEL_KEYS.HEYGEN_VOICE,
            provider: 'heygen',
            requiresReviewedRates: true,
            reviewedPricing: {
              currency: 'USD',
              isFree: false,
              rates: [
                {
                  component: 'output',
                  unit: 'character',
                  unitPriceUsd: 0.00003,
                  when: {},
                },
              ],
              reviewStatus: 'approved',
              sourceUrl: 'https://example.test/rates',
              verifiedAt: '2026-10-10T07:18:30.000Z',
              version: 'rate-v1',
            },
          }),
        );

        const priced = await service.selectModel({
          category: ModelCategory.VOICE,
          prioritize: 'balanced',
          prompt: 'Read this script aloud',
        });
        expect(priced.selectedModel).toBe(MODEL_KEYS.HEYGEN_VOICE);

        // Until the rates are seeded, Auto must not pick a voice admission refuses.
        modelsService.findBillablePricingProfile.mockResolvedValue(null);
        service.invalidateCache();
        await expect(
          service.selectModel({
            category: ModelCategory.VOICE,
            prioritize: 'balanced',
            prompt: 'Read this script aloud',
          }),
        ).rejects.toBeInstanceOf(ServiceUnavailableException);
      });

      describe('avatar engines', () => {
        const avatarRow = (key: string) => {
          const row = CURATED_MEDIA_MODELS.find((model) => model.key === key);
          if (!row) throw new Error(`The catalog must carry ${key}`);
          return createMockModel({ ...row, category: ModelCategory.AVATAR });
        };
        const avatarRates = billableProfile({
          key: MODEL_KEYS.HEYGEN_AVATAR_IV,
          provider: 'heygen',
          requiresReviewedRates: true,
          reviewedPricing: {
            currency: 'USD',
            isFree: false,
            rates: [
              {
                component: 'output',
                isPerOutput: true,
                unit: 'second',
                unitPriceUsd: 0.0385,
                when: { avatar_type: 'photo_avatar' },
              },
            ],
            reviewStatus: 'approved',
            sourceUrl: 'https://example.test/rates',
            verifiedAt: '2026-10-10T07:18:30.000Z',
            version: 'rate-v1',
          },
        });

        beforeEach(() => {
          modelsService.findAllActive.mockResolvedValue([
            avatarRow(MODEL_KEYS.HEYGEN_AVATAR_IV),
            avatarRow(MODEL_KEYS.HEYGEN_AVATAR_V),
          ]);
          modelsService.findBillablePricingProfile.mockResolvedValue(
            avatarRates,
          );
        });

        it('routes a photo avatar only to Avatar IV, even on quality', async () => {
          const result = await service.selectModel({
            category: ModelCategory.AVATAR,
            eligibleModelKeys: [MODEL_KEYS.HEYGEN_AVATAR_IV],
            prioritize: 'quality',
            prompt: 'Welcome to the launch',
          });

          expect(result.selectedModel).toBe(MODEL_KEYS.HEYGEN_AVATAR_IV);
          expect(result.alternatives).toEqual([]);
        });

        it('lets quality priority pick Avatar V for an eligible digital twin', async () => {
          const result = await service.selectModel({
            category: ModelCategory.AVATAR,
            eligibleModelKeys: [
              MODEL_KEYS.HEYGEN_AVATAR_IV,
              MODEL_KEYS.HEYGEN_AVATAR_V,
            ],
            prioritize: 'quality',
            prompt: 'Welcome to the launch',
          });

          expect(result.selectedModel).toBe(MODEL_KEYS.HEYGEN_AVATAR_V);
        });

        it('keeps the Avatar IV default on balanced priority', async () => {
          const result = await service.selectModel({
            category: ModelCategory.AVATAR,
            eligibleModelKeys: [
              MODEL_KEYS.HEYGEN_AVATAR_IV,
              MODEL_KEYS.HEYGEN_AVATAR_V,
            ],
            prioritize: 'balanced',
            prompt: 'Welcome to the launch',
          });

          expect(result.selectedModel).toBe(MODEL_KEYS.HEYGEN_AVATAR_IV);
        });

        it('refuses avatar routing while the engines have no reviewed rate', async () => {
          modelsService.findBillablePricingProfile.mockResolvedValue(null);

          await expect(
            service.selectModel({
              category: ModelCategory.AVATAR,
              eligibleModelKeys: [MODEL_KEYS.HEYGEN_AVATAR_IV],
              prompt: 'Welcome to the launch',
            }),
          ).rejects.toBeInstanceOf(ServiceUnavailableException);
        });
      });

      it('routes Auto among the speech models that can speak the chosen voice', async () => {
        const speechKeys = [
          MODEL_KEYS.ELEVENLABS_V4,
          MODEL_KEYS.ELEVENLABS_MULTILINGUAL_V2,
          MODEL_KEYS.ELEVENLABS_FLASH_V2_5,
        ];
        modelsService.findAllActive.mockResolvedValue(
          [...speechKeys, MODEL_KEYS.HEYGEN_VOICE].map((key) => {
            const row = CURATED_MEDIA_MODELS.find((model) => model.key === key);
            if (!row) throw new Error(`The catalog must carry ${key}`);
            return createMockModel({ ...row, category: ModelCategory.VOICE });
          }),
        );
        modelsService.findBillablePricingProfile.mockImplementation(
          async (key: string) =>
            billableProfile({
              key,
              provider: key.split('/')[0],
              requiresReviewedRates: true,
              reviewedPricing: {
                currency: 'USD',
                isFree: false,
                rates: [
                  {
                    component: 'output',
                    unit: 'character',
                    unitPriceUsd: 0.00008,
                    when: {},
                  },
                ],
                reviewStatus: 'approved',
                sourceUrl: 'https://example.test/rates',
                verifiedAt: '2026-10-14T09:00:00.000Z',
                version: 'rate-v1',
              },
            }),
        );
        const route = (prioritize: 'quality' | 'speed' | 'cost') =>
          service.selectModel({
            category: ModelCategory.VOICE,
            eligibleModelKeys: speechKeys,
            prioritize,
            prompt: 'Read this script aloud',
          });

        await expect(route('quality')).resolves.toMatchObject({
          selectedModel: MODEL_KEYS.ELEVENLABS_V4,
        });
        await expect(route('speed')).resolves.toMatchObject({
          selectedModel: MODEL_KEYS.ELEVENLABS_FLASH_V2_5,
        });
        await expect(route('cost')).resolves.toMatchObject({
          selectedModel: MODEL_KEYS.ELEVENLABS_FLASH_V2_5,
        });
      });

      it('does not quote categories admitted outside the media quote', async () => {
        modelsService.findAllActive.mockResolvedValue([
          createMockModel({ category: ModelCategory.TEXT, key: 'text/model' }),
        ]);

        await service.selectModel({
          category: ModelCategory.TEXT,
          prioritize: 'balanced',
          prompt: 'Write a caption',
        });

        expect(modelsService.findBillablePricingProfile).not.toHaveBeenCalled();
      });
    });

    describe('Image Generation', () => {
      it('keeps Fastest image scoring ahead of quality, style and default bonuses', async () => {
        modelsService.findAllActive.mockResolvedValue([
          createMockModel({
            key: 'slow-styled-default',
            speedTier: 'slow',
            qualityTier: 'ultra',
            capabilities: ['artistic', 'creative', 'stylized'],
            isDefault: true,
            isHighlighted: true,
          }),
          createMockModel({ key: 'fast-image', speedTier: 'fast' }),
        ]);

        const result = await service.selectModel({
          category: ModelCategory.IMAGE,
          prioritize: 'speed',
          prompt: 'A professional detailed artistic portrait illustration',
        });

        expect(result.selectedModel).toBe('fast-image');
      });

      it.each(['speed', 'cost'] as const)(
        'keeps image %s ties and alternative scores independent of prompt bonuses',
        async (prioritize) => {
          modelsService.findAllActive.mockResolvedValue([
            createMockModel({ key: 'first-image', speedTier: 'fast' }),
            createMockModel({
              key: 'second-image',
              speedTier: 'fast',
              qualityTier: 'ultra',
              capabilities: ['artistic', 'creative', 'stylized'],
              isDefault: true,
              isHighlighted: true,
            }),
            createMockModel({ key: 'third-image', speedTier: 'fast' }),
          ]);

          const result = await service.selectModel({
            category: ModelCategory.IMAGE,
            prioritize,
            prompt: 'A professional detailed artistic portrait illustration',
          });

          expect(result.selectedModel).toBe('first-image');
          expect(result.alternatives).toMatchObject([
            { model: 'second-image', score: prioritize === 'speed' ? 50 : 25 },
            { model: 'third-image', score: prioritize === 'speed' ? 50 : 25 },
          ]);
        },
      );

      it('does not infer image speed from quality or default flags when speed tiers are missing', async () => {
        modelsService.findAllActive.mockResolvedValue([
          createMockModel({ key: 'first-unmeasured', speedTier: undefined }),
          createMockModel({
            key: 'quality-unmeasured',
            speedTier: undefined,
            qualityTier: 'ultra',
            isDefault: true,
            isHighlighted: true,
          }),
        ]);

        const result = await service.selectModel({
          category: ModelCategory.IMAGE,
          prioritize: 'speed',
          prompt: 'A professional portrait',
        });

        expect(result.selectedModel).toBe('first-unmeasured');
        expect(result.alternatives).toMatchObject([
          { model: 'quality-unmeasured', score: 0 },
        ]);
      });

      it('should select fast model for speed-prioritized requests', async () => {
        const fastModel = createMockModel({
          category: ModelCategory.IMAGE,
          key: 'google/imagen-4-fast',
          speedTier: 'fast',
        });

        const slowModel = createMockModel({
          category: ModelCategory.IMAGE,
          key: 'google/imagen-4-slow',
          qualityTier: 'ultra',
          speedTier: 'slow',
        });

        modelsService.findAllActive.mockResolvedValue([fastModel, slowModel]);

        const options: ModelSelectionOptions = {
          category: ModelCategory.IMAGE,
          prioritize: 'speed',
          prompt: 'A simple landscape',
        };

        const result = await service.selectModel(options);

        expect(result.selectedModel).toBe('google/imagen-4-fast');
        expect(result.reason).toContain('speed');
      });

      it('should select ultra quality model for quality-prioritized requests', async () => {
        const ultraModel = createMockModel({
          category: ModelCategory.IMAGE,
          key: 'google/imagen-4-ultra',
          qualityTier: 'ultra',
        });

        const standardModel = createMockModel({
          category: ModelCategory.IMAGE,
          key: 'google/imagen-4-standard',
          qualityTier: 'standard',
        });

        modelsService.findAllActive.mockResolvedValue([
          standardModel,
          ultraModel,
        ]);

        const options: ModelSelectionOptions = {
          category: ModelCategory.IMAGE,
          prioritize: 'quality',
          prompt: 'A highly detailed professional portrait',
        };

        const result = await service.selectModel(options);

        expect(result.selectedModel).toBe('google/imagen-4-ultra');
        expect(result.reason).toContain('quality');
      });

      it('keeps the category default on Auto Balanced when an ultra row is also recommended', async () => {
        const defaultModel = createMockModel({
          category: ModelCategory.IMAGE,
          isDefault: true,
          key: 'google/nano-banana-2-lite',
          qualityTier: 'standard',
        });
        const ultraModel = createMockModel({
          category: ModelCategory.IMAGE,
          isHighlighted: true,
          key: 'openai/gpt-image-2.5-sunburst',
          qualityTier: 'ultra',
        });

        modelsService.findAllActive.mockResolvedValue([
          ultraModel,
          defaultModel,
        ]);

        const result = await service.selectModel({
          category: ModelCategory.IMAGE,
          prioritize: 'balanced',
          prompt: 'A product photo',
        });

        expect(result.selectedModel).toBe('google/nano-banana-2-lite');
      });

      it('should select high quality model when ultra is not available', async () => {
        const highModel = createMockModel({
          category: ModelCategory.IMAGE,
          key: 'google/imagen-4-high',
          qualityTier: 'high',
        });

        const standardModel = createMockModel({
          category: ModelCategory.IMAGE,
          key: 'google/imagen-4-standard',
          qualityTier: 'standard',
        });

        modelsService.findAllActive.mockResolvedValue([
          standardModel,
          highModel,
        ]);

        const options: ModelSelectionOptions = {
          category: ModelCategory.IMAGE,
          prioritize: 'quality',
          prompt: 'A detailed portrait',
        };

        const result = await service.selectModel(options);

        expect(result.selectedModel).toBe('google/imagen-4-high');
      });

      it('should select stylized model for anime/cartoon prompts', async () => {
        const stylizedModel = createMockModel({
          capabilities: ['stylized', 'creative'],
          category: ModelCategory.IMAGE,
          key: 'gpt-image-1',
        });

        const standardModel = createMockModel({
          capabilities: ['photorealistic'],
          category: ModelCategory.IMAGE,
          key: 'google/imagen-4',
        });

        modelsService.findAllActive.mockResolvedValue([
          standardModel,
          stylizedModel,
        ]);

        const options: ModelSelectionOptions = {
          category: ModelCategory.IMAGE,
          prompt: 'An anime style character with blue hair',
        };

        const result = await service.selectModel(options);

        expect(result.selectedModel).toBe('gpt-image-1');
        expect(result.alternatives).toBeDefined();
      });

      it('should select model matching photorealistic detected features', async () => {
        const photoModel = createMockModel({
          category: ModelCategory.IMAGE,
          key: 'google/imagen-4',
          recommendedFor: ['photorealistic', 'portrait'],
        });

        const otherModel = createMockModel({
          category: ModelCategory.IMAGE,
          key: 'other-model',
          recommendedFor: ['cartoon'],
        });

        modelsService.findAllActive.mockResolvedValue([otherModel, photoModel]);

        const options: ModelSelectionOptions = {
          category: ModelCategory.IMAGE,
          prompt: 'A photorealistic portrait of a person in natural lighting',
        };

        const result = await service.selectModel(options);

        expect(result.selectedModel).toBe('google/imagen-4');
        expect(result.analysis.detectedFeatures).toContain('photorealistic');
      });

      it('should select model supporting large dimensions for large images', async () => {
        const largeModel = createMockModel({
          category: ModelCategory.IMAGE,
          key: 'large-dimension-model',
          maxDimensions: { height: 4096, width: 4096 },
        });

        const smallModel = createMockModel({
          category: ModelCategory.IMAGE,
          key: 'small-dimension-model',
          maxDimensions: { height: 1024, width: 1024 },
        });

        modelsService.findAllActive.mockResolvedValue([smallModel, largeModel]);

        const options: ModelSelectionOptions = {
          category: ModelCategory.IMAGE,
          dimensions: { height: 2500, width: 2500 },
          prompt: 'A beautiful landscape',
        };

        const result = await service.selectModel(options);

        expect(result.selectedModel).toBe('large-dimension-model');
      });

      it('should penalize models that cannot handle requested dimensions', async () => {
        const largeModel = createMockModel({
          category: ModelCategory.IMAGE,
          key: 'large-dimension-model',
          maxDimensions: { height: 4096, width: 4096 },
        });

        const smallModel = createMockModel({
          category: ModelCategory.IMAGE,
          key: 'small-dimension-model',
          maxDimensions: { height: 512, width: 512 },
          qualityTier: 'ultra',
        });

        modelsService.findAllActive.mockResolvedValue([smallModel, largeModel]);

        const options: ModelSelectionOptions = {
          category: ModelCategory.IMAGE,
          dimensions: { height: 2048, width: 2048 },
          prompt: 'A beautiful landscape',
        };

        const result = await service.selectModel(options);

        expect(result.selectedModel).toBe('large-dimension-model');
      });

      it('keeps Lowest Cost image scoring ahead of quality and style bonuses', async () => {
        modelsService.findAllActive.mockResolvedValue([
          createMockModel({
            key: 'expensive-styled-default',
            cost: 0.5,
            costTier: 'high',
            qualityTier: 'ultra',
            capabilities: ['artistic', 'creative', 'stylized'],
            isDefault: true,
            isHighlighted: true,
          }),
          createMockModel({
            key: 'cheap-image',
            cost: 0.003,
            costTier: 'low',
          }),
        ]);

        const result = await service.selectModel({
          category: ModelCategory.IMAGE,
          prioritize: 'cost',
          prompt: 'A professional detailed artistic portrait illustration',
        });

        expect(result.selectedModel).toBe('cheap-image');
      });

      it('should handle cost-prioritized requests', async () => {
        const cheapModel = createMockModel({
          category: ModelCategory.IMAGE,
          costTier: 'low',
          key: 'cheap-model',
        });

        const expensiveModel = createMockModel({
          category: ModelCategory.IMAGE,
          costTier: 'high',
          key: 'expensive-model',
          qualityTier: 'ultra',
        });

        modelsService.findAllActive.mockResolvedValue([
          expensiveModel,
          cheapModel,
        ]);

        const options: ModelSelectionOptions = {
          category: ModelCategory.IMAGE,
          prioritize: 'cost',
          prompt: 'A simple cartoon character',
        };

        const result = await service.selectModel(options);

        expect(result.selectedModel).toBe('cheap-model');
        expect(result.reason).toContain('cost');
      });

      it('picks the cheaper numeric cost when costTier is missing (Lowest Cost)', async () => {
        // Mirrors production registry drift: nano-banana isDefault + highlighted,
        // flux-schnell is ~13× cheaper, both with null costTier until re-seeded.
        const nanoBanana = createMockModel({
          category: ModelCategory.IMAGE,
          cost: 0.039,
          costTier: undefined,
          isDefault: true,
          isHighlighted: true,
          key: 'google/nano-banana',
        });
        const fluxSchnell = createMockModel({
          category: ModelCategory.IMAGE,
          cost: 0.003,
          costTier: undefined,
          isDefault: false,
          isHighlighted: true,
          key: 'black-forest-labs/flux-schnell',
        });

        modelsService.findAllActive.mockResolvedValue([
          nanoBanana,
          fluxSchnell,
        ]);

        const result = await service.selectModel({
          category: ModelCategory.IMAGE,
          prioritize: 'cost',
          prompt: 'A simple brand logo mark',
        });

        expect(result.selectedModel).toBe('black-forest-labs/flux-schnell');
      });

      it('picks the cheapest enabled model after the latest-major allowlist seed', async () => {
        // #3083 seeds empty allowlists with latest-major IDs (nano-banana),
        // not the catalog cheapest (flux-schnell). Auto · Lowest Cost used
        // to pick flux-schnell and then validateModelForOrg 403'd.
        const nanoBananaId = testId('model', 11);
        const fluxSchnellId = testId('model', 12);
        const nanoBanana = createMockModel({
          category: ModelCategory.IMAGE,
          cost: 0.039,
          costTier: undefined,
          id: nanoBananaId,
          isDefault: true,
          isHighlighted: true,
          key: 'google/nano-banana',
        });
        const fluxSchnell = createMockModel({
          category: ModelCategory.IMAGE,
          cost: 0.003,
          costTier: undefined,
          id: fluxSchnellId,
          isDefault: false,
          isHighlighted: true,
          key: 'black-forest-labs/flux-schnell',
        });

        modelsService.findAllActive.mockResolvedValue([
          nanoBanana,
          fluxSchnell,
        ]);
        orgSettingsService.resolveEnabledModelIds.mockResolvedValue([
          nanoBananaId,
        ]);

        const result = await service.selectModel({
          category: ModelCategory.IMAGE,
          organizationId: testId('org'),
          prioritize: 'cost',
          prompt: 'A simple brand logo mark',
        });

        expect(result.selectedModel).toBe('google/nano-banana');
        expect(orgSettingsService.resolveEnabledModelIds).toHaveBeenCalledWith(
          testId('org'),
        );
      });

      it('does not fall back to a catalog default outside an empty org allowlist', async () => {
        const nanoBanana = createMockModel({
          category: ModelCategory.IMAGE,
          id: testId('model', 15),
          isDefault: true,
          key: 'google/nano-banana',
        });

        modelsService.findAllActive.mockResolvedValue([nanoBanana]);
        modelsService.findOne.mockResolvedValue(nanoBanana);
        orgSettingsService.resolveEnabledModelIds.mockResolvedValue([]);

        await expect(
          service.selectModel({
            category: ModelCategory.IMAGE,
            organizationId: testId('org'),
            prioritize: 'quality',
            prompt: 'A cinematic brand still',
          }),
        ).rejects.toThrow(ForbiddenException);
        await expect(
          service.selectModel({
            category: ModelCategory.IMAGE,
            organizationId: testId('org'),
            prioritize: 'quality',
            prompt: 'A cinematic brand still',
          }),
        ).rejects.toThrow('No Recommended models enabled for this workspace');

        expect(modelsService.findOne).not.toHaveBeenCalled();
      });

      it('does not fall back to the catalog default for conversation TEXT when the allowlist is empty', async () => {
        const freeChat = createMockModel({
          category: ModelCategory.TEXT,
          id: testId('model', 16),
          isDefault: true,
          key: LOWEST_COST_AGENT_CHAT_MODEL_KEY,
        });

        modelsService.findAllActive.mockResolvedValue([freeChat]);
        modelsService.findOne.mockResolvedValue(freeChat);
        orgSettingsService.resolveEnabledModelIds.mockResolvedValue([]);

        await expect(
          service.selectModel({
            category: ModelCategory.TEXT,
            organizationId: testId('org'),
            prioritize: 'cost',
            prompt: 'Help me draft a caption',
          }),
        ).rejects.toThrow('No Recommended models enabled for this workspace');

        expect(modelsService.findOne).not.toHaveBeenCalled();
      });

      it('should prefer default models slightly', async () => {
        const defaultModel = createMockModel({
          category: ModelCategory.IMAGE,
          isDefault: true,
          key: 'default-model',
        });

        const otherModel = createMockModel({
          category: ModelCategory.IMAGE,
          isDefault: false,
          key: 'other-model',
        });

        modelsService.findAllActive.mockResolvedValue([
          otherModel,
          defaultModel,
        ]);

        const options: ModelSelectionOptions = {
          category: ModelCategory.IMAGE,
          prompt: 'A test image',
        };

        const result = await service.selectModel(options);

        expect(result.selectedModel).toBe('default-model');
      });

      it('should prefer highlighted models slightly', async () => {
        const highlightedModel = createMockModel({
          category: ModelCategory.IMAGE,
          isHighlighted: true,
          key: 'highlighted-model',
        });

        const otherModel = createMockModel({
          category: ModelCategory.IMAGE,
          isHighlighted: false,
          key: 'other-model',
        });

        modelsService.findAllActive.mockResolvedValue([
          otherModel,
          highlightedModel,
        ]);

        const options: ModelSelectionOptions = {
          category: ModelCategory.IMAGE,
          prompt: 'A test image',
        };

        const result = await service.selectModel(options);

        expect(result.selectedModel).toBe('highlighted-model');
      });
    });

    describe('Video Generation', () => {
      it('should select fast model for speed-prioritized video requests', async () => {
        const fastModel = createMockModel({
          category: ModelCategory.VIDEO,
          key: 'google/veo-3-fast',
          speedTier: 'fast',
        });

        const slowModel = createMockModel({
          category: ModelCategory.VIDEO,
          key: 'google/veo-3',
          speedTier: 'slow',
        });

        modelsService.findAllActive.mockResolvedValue([slowModel, fastModel]);

        const options: ModelSelectionOptions = {
          category: ModelCategory.VIDEO,
          prioritize: 'speed',
          prompt: 'A quick video clip',
        };

        const result = await service.selectModel(options);

        expect(result.selectedModel).toBe('google/veo-3-fast');
      });

      it('should select model with speech support when speech is required', async () => {
        const speechModel = createMockModel({
          category: ModelCategory.VIDEO,
          key: 'google/veo-3',
          hasSpeech: true,
        });

        const noSpeechModel = createMockModel({
          category: ModelCategory.VIDEO,
          key: 'other-model',
          hasSpeech: false,
        });

        modelsService.findAllActive.mockResolvedValue([
          noSpeechModel,
          speechModel,
        ]);

        const options: ModelSelectionOptions = {
          category: ModelCategory.VIDEO,
          prompt: 'A video with narration',
          speech: 'Hello world',
        };

        const result = await service.selectModel(options);

        expect(result.selectedModel).toBe('google/veo-3');
        expect(result.reason).toContain('speech');
      });

      it('should disqualify models without required speech feature', async () => {
        const speechModel = createMockModel({
          category: ModelCategory.VIDEO,
          key: 'speech-model',
          hasSpeech: true,
        });

        const noSpeechModel = createMockModel({
          category: ModelCategory.VIDEO,
          key: 'no-speech-model',
          qualityTier: 'ultra',
          hasSpeech: false,
        });

        modelsService.findAllActive.mockResolvedValue([
          noSpeechModel,
          speechModel,
        ]);

        const options: ModelSelectionOptions = {
          category: ModelCategory.VIDEO,
          prompt: 'A video with narration',
          speech: 'Hello world',
        };

        const result = await service.selectModel(options);

        expect(result.selectedModel).toBe('speech-model');
      });
    });

    describe('Prompt Analysis', () => {
      it('should detect quality indicators in prompt', async () => {
        const model = createMockModel({ category: ModelCategory.IMAGE });
        modelsService.findAllActive.mockResolvedValue([model]);

        const options: ModelSelectionOptions = {
          category: ModelCategory.IMAGE,
          prompt:
            'A high quality professional photorealistic portrait with intricate details',
        };

        const result = await service.selectModel(options);

        expect(result.analysis.hasQualityIndicators).toBe(true);
        expect(result.analysis.complexity).toBe('complex');
      });

      it('should detect speed indicators in prompt', async () => {
        const model = createMockModel({ category: ModelCategory.IMAGE });
        modelsService.findAllActive.mockResolvedValue([model]);

        const options: ModelSelectionOptions = {
          category: ModelCategory.IMAGE,
          prompt: 'A quick simple sketch',
        };

        const result = await service.selectModel(options);

        expect(result.analysis.hasSpeedIndicators).toBe(true);
      });

      it('should detect specific art styles in prompt', async () => {
        const model = createMockModel({ category: ModelCategory.IMAGE });
        modelsService.findAllActive.mockResolvedValue([model]);

        const options: ModelSelectionOptions = {
          category: ModelCategory.IMAGE,
          prompt: 'An oil painting of a sunset',
        };

        const result = await service.selectModel(options);

        expect(result.analysis.hasSpecificStyle).toBe(true);
      });

      it('should categorize simple prompts as simple', async () => {
        const model = createMockModel({ category: ModelCategory.IMAGE });
        modelsService.findAllActive.mockResolvedValue([model]);

        const options: ModelSelectionOptions = {
          category: ModelCategory.IMAGE,
          prompt: 'A cat',
        };

        const result = await service.selectModel(options);

        expect(result.analysis.complexity).toBe('simple');
      });

      it('should categorize long complex prompts as complex', async () => {
        const model = createMockModel({ category: ModelCategory.IMAGE });
        modelsService.findAllActive.mockResolvedValue([model]);

        const options: ModelSelectionOptions = {
          category: ModelCategory.IMAGE,
          prompt:
            'A highly detailed cyberpunk cityscape at night with neon lights, flying cars, holographic advertisements, ' +
            'rain-soaked streets reflecting the vibrant colors, towering skyscrapers with futuristic architecture, ' +
            'and crowds of people with augmented reality devices',
        };

        const result = await service.selectModel(options);

        expect(result.analysis.complexity).toBe('complex');
      });

      it('should detect cinematic feature in prompt', async () => {
        const model = createMockModel({ category: ModelCategory.IMAGE });
        modelsService.findAllActive.mockResolvedValue([model]);

        const options: ModelSelectionOptions = {
          category: ModelCategory.IMAGE,
          prompt: 'A cinematic movie scene',
        };

        const result = await service.selectModel(options);

        expect(result.analysis.detectedFeatures).toContain('cinematic');
      });

      it('should detect landscape feature in prompt', async () => {
        const model = createMockModel({ category: ModelCategory.IMAGE });
        modelsService.findAllActive.mockResolvedValue([model]);

        const options: ModelSelectionOptions = {
          category: ModelCategory.IMAGE,
          prompt: 'A beautiful landscape with nature',
        };

        const result = await service.selectModel(options);

        expect(result.analysis.detectedFeatures).toContain('landscape');
      });

      it('should detect portrait feature in prompt', async () => {
        const model = createMockModel({ category: ModelCategory.IMAGE });
        modelsService.findAllActive.mockResolvedValue([model]);

        const options: ModelSelectionOptions = {
          category: ModelCategory.IMAGE,
          prompt: 'A portrait of a person face',
        };

        const result = await service.selectModel(options);

        expect(result.analysis.detectedFeatures).toContain('portrait');
      });

      it('should detect artistic feature in prompt', async () => {
        const model = createMockModel({ category: ModelCategory.IMAGE });
        modelsService.findAllActive.mockResolvedValue([model]);

        const options: ModelSelectionOptions = {
          category: ModelCategory.IMAGE,
          prompt: 'An artistic creative abstract composition',
        };

        const result = await service.selectModel(options);

        expect(result.analysis.detectedFeatures).toContain('artistic');
      });

      it('should prefer high quality model for complex prompts', async () => {
        const highQualityModel = createMockModel({
          category: ModelCategory.IMAGE,
          key: 'high-quality',
          qualityTier: 'high',
        });

        const standardModel = createMockModel({
          category: ModelCategory.IMAGE,
          key: 'standard',
          qualityTier: 'standard',
        });

        modelsService.findAllActive.mockResolvedValue([
          standardModel,
          highQualityModel,
        ]);

        const options: ModelSelectionOptions = {
          category: ModelCategory.IMAGE,
          prompt:
            'A very long and complex prompt that requires high quality output with many details and features',
        };

        const result = await service.selectModel(options);

        expect(result.analysis.complexity).toBe('complex');
      });

      it('should not trade the default for a fast model on a short prompt', async () => {
        const fastModel = createMockModel({
          category: ModelCategory.IMAGE,
          key: 'fast-model',
          speedTier: 'fast',
        });

        const defaultModel = createMockModel({
          category: ModelCategory.IMAGE,
          isDefault: true,
          key: 'default-model',
          speedTier: 'slow',
        });

        modelsService.findAllActive.mockResolvedValue([
          fastModel,
          defaultModel,
        ]);

        const options: ModelSelectionOptions = {
          category: ModelCategory.IMAGE,
          prompt: 'A cat',
        };

        const result = await service.selectModel(options);

        expect(result.analysis.complexity).toBe('simple');
        expect(result.selectedModel).toBe('default-model');
      });
    });

    describe('Error Handling', () => {
      it('should refuse Auto when no Recommended model exists', async () => {
        modelsService.findAllActive.mockResolvedValue([]);

        const options: ModelSelectionOptions = {
          category: ModelCategory.IMAGE,
          prompt: 'A test image',
        };

        await expect(service.selectModel(options)).rejects.toThrow(
          'No Recommended models enabled',
        );
      });

      it('should throw NotFoundException when no models found and no fallback available', async () => {
        modelsService.findAllActive.mockResolvedValue([]);
        modelsService.findOne.mockResolvedValue(null);

        const options: ModelSelectionOptions = {
          category: ModelCategory.IMAGE,
          prompt: 'A test image',
        };

        await expect(service.selectModel(options)).rejects.toThrow(
          ForbiddenException,
        );
      });

      it('should log errors appropriately', async () => {
        const error = new Error('Database error');
        modelsService.findAllActive.mockRejectedValue(error);

        const options: ModelSelectionOptions = {
          category: ModelCategory.IMAGE,
          prompt: 'A test image',
        };

        await expect(service.selectModel(options)).rejects.toThrow(error);
        expect(loggerService.error).toHaveBeenCalled();
      });
    });

    describe('Alternatives', () => {
      it('should provide alternative model recommendations', async () => {
        const model1 = createMockModel({
          category: ModelCategory.IMAGE,
          key: 'model-1',
          speedTier: 'fast',
        });

        const model2 = createMockModel({
          category: ModelCategory.IMAGE,
          costTier: 'low',
          key: 'model-2',
        });

        const model3 = createMockModel({
          category: ModelCategory.IMAGE,
          key: 'model-3',
          qualityTier: 'high',
        });

        modelsService.findAllActive.mockResolvedValue([model1, model2, model3]);

        const options: ModelSelectionOptions = {
          category: ModelCategory.IMAGE,
          prompt: 'A landscape',
        };

        const result = await service.selectModel(options);

        expect(result.alternatives).toBeDefined();
        expect(result.alternatives.length).toBeLessThanOrEqual(2);
        result.alternatives.forEach((alt) => {
          expect(alt).toHaveProperty('model');
          expect(alt).toHaveProperty('reason');
          expect(alt).toHaveProperty('score');
        });
      });

      it('should generate alternative reasons based on model attributes', async () => {
        const selectedModel = createMockModel({
          category: ModelCategory.IMAGE,
          key: 'selected-model',
          qualityTier: 'ultra',
        });

        const fastAlternative = createMockModel({
          category: ModelCategory.IMAGE,
          key: 'fast-alt',
          speedTier: 'fast',
        });

        const cheapAlternative = createMockModel({
          category: ModelCategory.IMAGE,
          costTier: 'low',
          key: 'cheap-alt',
        });

        const stylizedAlternative = createMockModel({
          capabilities: ['stylized'],
          category: ModelCategory.IMAGE,
          key: 'stylized-alt',
        });

        modelsService.findAllActive.mockResolvedValue([
          selectedModel,
          fastAlternative,
          cheapAlternative,
          stylizedAlternative,
        ]);

        const options: ModelSelectionOptions = {
          category: ModelCategory.IMAGE,
          prioritize: 'quality',
          prompt: 'A test image',
        };

        const result = await service.selectModel(options);

        expect(result.selectedModel).toBe('selected-model');
        const alternativeReasons = result.alternatives.map((a) => a.reason);
        expect(alternativeReasons.some((r) => r.length > 0)).toBe(true);
      });
    });

    it('says so when only one model can run the request', async () => {
      modelsService.findAllActive.mockResolvedValue([
        createMockModel({
          category: ModelCategory.IMAGE,
          qualityTier: 'ultra',
        }),
      ]);

      const result = await service.selectModel({
        category: ModelCategory.IMAGE,
        prioritize: 'quality',
        prompt: 'A photorealistic cinematic scene',
      });

      expect(result.autoModel).toEqual({
        prioritize: 'quality',
        reasons: ['only_available'],
      });
      expect(result.reason).toBe('the only model available for this request');
    });
  });

  describe('getDefaultModel', () => {
    it('should return the registry default when the category has one', async () => {
      const defaultModel = createMockModel({
        category: ModelCategory.IMAGE,
        isDefault: true,
        key: 'database-default',
      });

      modelsService.findAllActive.mockResolvedValue([defaultModel]);

      const result = await service.getDefaultModel(ModelCategory.IMAGE);

      expect(result).toBe('database-default');
      expect(modelsService.findAllActive).toHaveBeenCalledWith({
        category: ModelCategory.IMAGE,
        lifecycle: ModelLifecycle.RECOMMENDED,
        organizationId: null,
      });
    });

    it('should reject default resolution when no Recommended model exists', async () => {
      modelsService.findAllActive.mockResolvedValue([]);

      await expect(
        service.getDefaultModel(ModelCategory.IMAGE),
      ).rejects.toThrow('No Recommended models available');
    });

    it('should return the fixed BGE model for EMBEDDING category', async () => {
      modelsService.findAllActive.mockResolvedValue([]);

      const result = await service.getDefaultModel(ModelCategory.EMBEDDING);

      expect(result).toBe(DEFAULT_CONTEXT_EMBEDDING_MODEL);
    });

    it('should ignore a legacy CLIP database default for embeddings', async () => {
      modelsService.findAllActive.mockResolvedValue([
        createMockModel({
          category: ModelCategory.EMBEDDING,
          isDefault: true,
          key: MODEL_KEYS.REPLICATE_OPENAI_CLIP,
        }),
      ]);

      const result = await service.getDefaultModel(ModelCategory.EMBEDDING);

      expect(result).toBe(DEFAULT_CONTEXT_EMBEDDING_MODEL);
      expect(loggerService.warn).toHaveBeenCalledWith(
        expect.stringContaining('Ignoring embedding default'),
      );
    });
  });

  describe('resolveGenerationChoice', () => {
    const draft = createMockModel({
      cost: 5,
      createdAt: new Date('2026-01-01'),
      id: testId('draft'),
      key: 'draft-model',
      qualityTier: 'basic',
    });
    const newerDraft = createMockModel({
      ...draft,
      createdAt: new Date('2026-06-01'),
      id: testId('newer'),
      key: 'newer-draft',
    });
    const request = { organizationId: 'org-1' };

    beforeEach(() => {
      orgSettingsService.resolveEnabledModelIds.mockResolvedValue([
        testId('draft'),
        testId('newer'),
      ]);
    });

    it('moves the choice to a newer recommended model by itself', async () => {
      modelsService.findAllActive.mockResolvedValue([draft]);
      await expect(
        service.resolveGenerationChoice('image', 'draft', request),
      ).resolves.toBe('draft-model');

      modelsService.findAllActive.mockResolvedValue([draft, newerDraft]);
      // The catalog is cached for a moment per workspace, so ask as another.
      await expect(
        service.resolveGenerationChoice('image', 'draft', {
          organizationId: 'org-2',
        }),
      ).resolves.toBe('newer-draft');
    });

    it('offers only models the workspace enabled and the request can run', async () => {
      modelsService.findAllActive.mockResolvedValue([draft, newerDraft]);
      await expect(
        service.resolveGenerationChoice('image', 'draft', {
          ...request,
          eligibleModelKeys: ['draft-model'],
        }),
      ).resolves.toBe('draft-model');

      orgSettingsService.resolveEnabledModelIds.mockResolvedValue([
        testId('draft'),
      ]);
      await expect(
        service.resolveGenerationChoice('image', 'draft', request),
      ).resolves.toBe('draft-model');
    });

    it('answers nothing when no recommended model fits', async () => {
      modelsService.findAllActive.mockResolvedValue([
        createMockModel({ lifecycle: ModelLifecycle.LEGACY }),
      ]);
      await expect(
        service.resolveGenerationChoice('image', 'draft', request),
      ).resolves.toBeUndefined();
    });
  });

  describe('a default saved as a result', () => {
    const draft = createMockModel({
      cost: 5,
      createdAt: new Date('2026-01-01'),
      id: testId('draft'),
      key: 'draft-model',
      qualityTier: 'basic',
    });
    const hd = createMockModel({
      ...draft,
      cost: 40,
      id: testId('hd'),
      isDefault: true,
      key: 'hd-model',
      qualityTier: 'high',
    });
    const newerDraft = createMockModel({
      ...draft,
      createdAt: new Date('2026-06-01'),
      id: testId('newer'),
      key: 'newer-draft',
    });

    beforeEach(() => {
      orgSettingsService.resolveEnabledModelIds.mockResolvedValue([
        testId('draft'),
        testId('hd'),
        testId('newer'),
      ]);
    });

    const resolveSaved = (
      candidates: Array<string | null>,
      organizationId = 'org-1',
      category = ModelCategory.IMAGE,
    ) => service.resolveModelKey({ candidates, category, organizationId });

    it.each([ModelCategory.IMAGE, ModelCategory.VIDEO, ModelCategory.VOICE])(
      'runs the %s model behind it',
      async (category) => {
        modelsService.findAllActive.mockResolvedValue([
          { ...draft, category },
          { ...hd, category },
        ]);

        await expect(
          resolveSaved(['choice:draft'], 'org-1', category),
        ).resolves.toEqual({
          candidate: 'choice:draft',
          key: 'draft-model',
          source: 'candidate',
        });
      },
    );

    it('follows a newer recommended model, while an exact model stays put', async () => {
      modelsService.findAllActive.mockResolvedValue([draft, newerDraft, hd]);

      await expect(resolveSaved(['choice:draft'])).resolves.toMatchObject({
        key: 'newer-draft',
      });
      await expect(resolveSaved(['draft-model'])).resolves.toMatchObject({
        key: 'draft-model',
      });
    });

    it('passes to the next saved default when the organization has no model for it', async () => {
      modelsService.findAllActive.mockResolvedValue([hd]);

      await expect(
        resolveSaved(['choice:product', 'hd-model']),
      ).resolves.toMatchObject({ candidate: 'hd-model', key: 'hd-model' });
    });

    it('never sends the saved text to a provider as a model', async () => {
      modelsService.findAllActive.mockResolvedValue([draft, hd]);

      await expect(resolveSaved(['choice:gone'])).resolves.toEqual({
        key: 'hd-model',
        source: 'registry-default',
      });
      await expect(
        resolveSaved(['choice:draft'], 'org-1', ModelCategory.MUSIC),
      ).resolves.not.toMatchObject({ source: 'candidate' });
    });
  });

  describe('resolveModelKey', () => {
    it.each(['fal-ai/nano-banana/edit', 'google-veo-3', 'imagen-4'])(
      'does not silently replace saved %s on a fresh install',
      async (key) => {
        modelsService.findAllActive.mockResolvedValue([
          createMockModel({ key: 'new-default', isDefault: true }),
        ]);
        modelsService.findOne.mockResolvedValue(null);
        await expect(
          service.resolveModelKey({
            candidates: [key, 'new-default'],
            category: ModelCategory.IMAGE,
          }),
        ).rejects.toThrow('was retired. Pick a new model');
      },
    );
    it('restricts candidate and default selection to the supplied eligible keys', async () => {
      modelsService.findAllActive.mockResolvedValue([
        createMockModel({ key: 'ineligible-default', isDefault: true }),
        createMockModel({ key: 'eligible-default', isDefault: true }),
      ]);
      const result = await service.resolveModelKey({
        category: ModelCategory.VIDEO,
        candidates: ['ineligible-default'],
        eligibleModelKeys: ['eligible-default'],
      });
      expect(result).toEqual({
        key: 'eligible-default',
        source: 'registry-default',
      });
    });

    it('stops with a clear error when a Retired candidate is outside the eligible keys', async () => {
      modelsService.findAllActive.mockResolvedValue([
        createMockModel({ isDefault: true, key: 'eligible-default' }),
      ]);
      modelsService.findOne.mockResolvedValueOnce(
        createMockModel({
          isActive: false,
          key: 'retired-model',
          label: 'Retired Model',
          lifecycle: ModelLifecycle.RETIRED,
        }),
      );

      await expect(
        service.resolveModelKey({
          candidates: ['retired-model'],
          category: ModelCategory.IMAGE,
          eligibleModelKeys: ['eligible-default'],
        }),
      ).rejects.toThrow(
        'The model Retired Model was retired. Pick a new model, then run it again.',
      );
    });

    it('should honour the first candidate the registry carries', async () => {
      modelsService.findAllActive.mockResolvedValue([
        createMockModel({ key: 'brand-default' }),
        createMockModel({ isDefault: true, key: 'registry-default' }),
      ]);

      const result = await service.resolveModelKey({
        candidates: [undefined, 'brand-default', 'organization-default'],
        category: ModelCategory.IMAGE,
      });

      expect(result).toEqual({
        candidate: 'brand-default',
        key: 'brand-default',
        source: 'candidate',
      });
    });

    it('should skip a candidate the registry no longer carries', async () => {
      modelsService.findAllActive.mockResolvedValue([
        createMockModel({ isDefault: true, key: 'registry-default' }),
      ]);

      const result = await service.resolveModelKey({
        candidates: ['retired-model', null, ''],
        category: ModelCategory.IMAGE,
      });

      expect(result).toEqual({
        key: 'registry-default',
        source: 'registry-default',
      });
    });

    it('skips a deactivated Legacy music pin for the active registry default', async () => {
      modelsService.findAllActive.mockResolvedValue([
        createMockModel({
          category: ModelCategory.MUSIC,
          isDefault: true,
          key: MODEL_KEYS.FAL_LYRIA3_PRO,
        }),
      ]);
      modelsService.findOne.mockResolvedValue(
        createMockModel({
          category: ModelCategory.MUSIC,
          isActive: false,
          key: MODEL_KEYS.REPLICATE_META_MUSICGEN,
          lifecycle: ModelLifecycle.LEGACY,
        }),
      );

      const result = await service.resolveModelKey({
        candidates: [MODEL_KEYS.REPLICATE_META_MUSICGEN],
        category: ModelCategory.MUSIC,
        organizationId: 'org-1',
      });

      expect(result).toEqual({
        key: MODEL_KEYS.FAL_LYRIA3_PRO,
        source: 'registry-default',
      });
    });

    it('stops with a clear error when an explicit candidate is Retired', async () => {
      modelsService.findAllActive.mockResolvedValue([
        createMockModel({ isDefault: true, key: 'registry-default' }),
      ]);
      modelsService.findOne.mockResolvedValueOnce(
        createMockModel({
          isActive: false,
          key: 'retired-model',
          label: 'Retired Model',
          lifecycle: ModelLifecycle.RETIRED,
        }),
      );

      await expect(
        service.resolveModelKey({
          candidates: ['retired-model'],
          category: ModelCategory.IMAGE,
        }),
      ).rejects.toThrow(
        'The model Retired Model was retired. Pick a new model, then run it again.',
      );
    });

    it('still auto-routes when no explicit model is given', async () => {
      modelsService.findAllActive.mockResolvedValue([
        createMockModel({ isDefault: true, key: 'registry-default' }),
      ]);

      await expect(
        service.resolveModelKey({ category: ModelCategory.IMAGE }),
      ).resolves.toEqual({
        key: 'registry-default',
        source: 'registry-default',
      });
    });

    it('should exclude legacy rows at the query level', async () => {
      modelsService.findAllActive.mockResolvedValue([
        createMockModel({ key: 'active-model' }),
      ]);

      await service.resolveModelKey({ category: ModelCategory.VIDEO });

      expect(modelsService.findAllActive).toHaveBeenCalledWith({
        category: ModelCategory.VIDEO,
        lifecycle: ModelLifecycle.RECOMMENDED,
        organizationId: null,
      });
    });

    it('should rank highlighted rows above the rest when no default exists', async () => {
      modelsService.findAllActive.mockResolvedValue([
        createMockModel({ key: 'plain-ultra', qualityTier: 'ultra' }),
        createMockModel({
          isHighlighted: true,
          key: 'highlighted-basic',
          qualityTier: 'basic',
        }),
      ]);

      const result = await service.resolveModelKey({
        category: ModelCategory.IMAGE,
      });

      expect(result).toEqual({
        key: 'highlighted-basic',
        source: 'registry-best',
      });
    });

    it('should prefer higher quality, then lower cost, then a stable key order', async () => {
      modelsService.findAllActive.mockResolvedValue([
        createMockModel({
          costTier: 'high',
          key: 'high-cost-high-quality',
          qualityTier: 'high',
        }),
        createMockModel({
          costTier: 'low',
          key: 'b-cheap-high-quality',
          qualityTier: 'high',
        }),
        createMockModel({
          costTier: 'low',
          key: 'a-cheap-high-quality',
          qualityTier: 'high',
        }),
        createMockModel({
          costTier: 'low',
          key: 'cheap-basic-quality',
          qualityTier: 'basic',
        }),
      ]);

      const result = await service.resolveModelKey({
        category: ModelCategory.IMAGE,
      });

      expect(result).toEqual({
        key: 'a-cheap-high-quality',
        source: 'registry-best',
      });
    });

    it('should hide another organization private row from selection', async () => {
      modelsService.findAllActive.mockResolvedValue([
        createMockModel({
          isHighlighted: true,
          key: 'foreign-training',
          organizationId: 'org-other',
        }),
        createMockModel({ key: 'platform-model' }),
      ]);

      const result = await service.resolveModelKey({
        category: ModelCategory.IMAGE,
        organizationId: 'org-mine',
      });

      expect(result).toEqual({
        key: 'platform-model',
        source: 'registry-best',
      });
    });

    it('should allow an organization to select its own private row', async () => {
      modelsService.findAllActive.mockResolvedValue([
        createMockModel({
          key: 'my-training',
          organizationId: 'org-mine',
        }),
        createMockModel({ key: 'platform-model' }),
      ]);

      const result = await service.resolveModelKey({
        candidates: ['my-training'],
        category: ModelCategory.IMAGE,
        organizationId: 'org-mine',
      });

      expect(result).toEqual({
        candidate: 'my-training',
        key: 'my-training',
        source: 'candidate',
      });
    });

    it('should reject a candidate owned by another organization', async () => {
      modelsService.findAllActive.mockResolvedValue([
        createMockModel({
          key: 'foreign-training',
          organizationId: 'org-other',
        }),
        createMockModel({ isDefault: true, key: 'platform-model' }),
      ]);

      const result = await service.resolveModelKey({
        candidates: ['foreign-training'],
        category: ModelCategory.IMAGE,
        organizationId: 'org-mine',
      });

      expect(result).toEqual({
        key: 'platform-model',
        source: 'registry-default',
      });
    });

    it('does not bypass lifecycle with a constant when the registry is empty', async () => {
      modelsService.findAllActive.mockResolvedValue([]);

      await expect(
        service.resolveModelKey({ category: ModelCategory.MUSIC }),
      ).rejects.toThrow('No Recommended models available');
    });
  });

  describe('Keyword Matching', () => {
    it('should score models based on recommendedFor matching detected features', async () => {
      const matchingModel = createMockModel({
        category: ModelCategory.IMAGE,
        key: 'matching-model',
        recommendedFor: ['photorealistic', 'portrait'],
      });

      const nonMatchingModel = createMockModel({
        category: ModelCategory.IMAGE,
        key: 'non-matching-model',
        recommendedFor: ['cartoon', 'anime'],
      });

      modelsService.findAllActive.mockResolvedValue([
        nonMatchingModel,
        matchingModel,
      ]);

      const options: ModelSelectionOptions = {
        category: ModelCategory.IMAGE,
        prompt: 'A photorealistic portrait',
      };

      const result = await service.selectModel(options);

      expect(result.selectedModel).toBe('matching-model');
    });

    it('should score models based on recommendedFor matching prompt keywords', async () => {
      const matchingModel = createMockModel({
        category: ModelCategory.IMAGE,
        key: 'matching-model',
        recommendedFor: ['sunset', 'landscape'],
      });

      const nonMatchingModel = createMockModel({
        category: ModelCategory.IMAGE,
        key: 'non-matching-model',
        recommendedFor: ['portrait'],
      });

      modelsService.findAllActive.mockResolvedValue([
        nonMatchingModel,
        matchingModel,
      ]);

      const options: ModelSelectionOptions = {
        category: ModelCategory.IMAGE,
        prompt: 'A beautiful sunset over the landscape',
      };

      const result = await service.selectModel(options);

      expect(result.selectedModel).toBe('matching-model');
    });
  });

  describe('Model Details', () => {
    it('should include correct model details in recommendation', async () => {
      const model = createMockModel({
        id: defaultModelId,
        category: ModelCategory.IMAGE,
        cost: 100,
        key: 'test-model-key',
        provider: 'test-provider',
      });

      modelsService.findAllActive.mockResolvedValue([model]);

      const options: ModelSelectionOptions = {
        category: ModelCategory.IMAGE,
        prompt: 'A test image',
      };

      const result = await service.selectModel(options);

      expect(result.modelDetails).toEqual({
        category: ModelCategory.IMAGE,
        cost: 100,
        id: defaultModelId,
        key: 'test-model-key',
        provider: 'test-provider',
      });
    });
  });

  describe('Artistic Capabilities', () => {
    it('should prefer models with artistic capability for artistic prompts', async () => {
      const artisticModel = createMockModel({
        capabilities: ['artistic'],
        category: ModelCategory.IMAGE,
        key: 'artistic-model',
      });

      const normalModel = createMockModel({
        capabilities: [],
        category: ModelCategory.IMAGE,
        key: 'normal-model',
      });

      modelsService.findAllActive.mockResolvedValue([
        normalModel,
        artisticModel,
      ]);

      const options: ModelSelectionOptions = {
        category: ModelCategory.IMAGE,
        prompt: 'An artistic watercolor painting',
      };

      const result = await service.selectModel(options);

      expect(result.selectedModel).toBe('artistic-model');
    });

    it('should prefer models with creative capability for stylized prompts', async () => {
      const creativeModel = createMockModel({
        capabilities: ['creative'],
        category: ModelCategory.IMAGE,
        key: 'creative-model',
      });

      const normalModel = createMockModel({
        capabilities: [],
        category: ModelCategory.IMAGE,
        key: 'normal-model',
      });

      modelsService.findAllActive.mockResolvedValue([
        normalModel,
        creativeModel,
      ]);

      const options: ModelSelectionOptions = {
        category: ModelCategory.IMAGE,
        prompt: 'A sketch illustration',
      };

      const result = await service.selectModel(options);

      expect(result.selectedModel).toBe('creative-model');
    });
  });

  describe('short-TTL model and pricing cache', () => {
    it('serves cached models and pricing within 30s, refreshes after TTL expiry or invalidateCache, and isolates tenants', async () => {
      vi.useFakeTimers();
      try {
        const orgA = testId('org', 11);
        const orgB = testId('org', 12);
        const orgAModel = createMockModel({
          category: ModelCategory.IMAGE,
          key: 'org-a-private',
          organizationId: orgA,
          qualityTier: 'ultra',
        });
        const sharedModel = createMockModel({
          category: ModelCategory.IMAGE,
          key: 'shared-model',
          organizationId: null,
          qualityTier: 'standard',
        });
        const replacementModel = createMockModel({
          category: ModelCategory.IMAGE,
          key: 'replacement-model',
          organizationId: null,
          qualityTier: 'ultra',
        });

        let activeByOrg: Record<string, ModelDocument[]> = {
          [orgA]: [orgAModel, sharedModel],
          [orgB]: [sharedModel],
        };
        let pricedKeys = new Set(['org-a-private', 'shared-model']);

        // Every mock model shares one id, so this enables all three.
        orgSettingsService.resolveEnabledModelIds.mockResolvedValue([
          defaultModelId,
        ]);
        modelsService.findAllActive.mockImplementation(
          async (query?: Record<string, unknown>) => {
            const tenant = (
              query?.OR as Array<{ organizationId: string | null }> | undefined
            )?.find((c) => c.organizationId)?.organizationId;
            return tenant ? (activeByOrg[tenant] ?? []) : [sharedModel];
          },
        );
        modelsService.findBillablePricingProfile.mockImplementation(
          async (key: string) =>
            pricedKeys.has(key) ? billableProfile({ key }) : null,
        );

        const firstA = await service.selectModel({
          category: ModelCategory.IMAGE,
          organizationId: orgA,
          prioritize: 'quality',
          prompt: 'A portrait',
        });
        const firstB = await service.selectModel({
          category: ModelCategory.IMAGE,
          organizationId: orgB,
          prioritize: 'quality',
          prompt: 'A portrait',
        });
        expect(firstA.selectedModel).toBe('org-a-private');
        expect(firstB.selectedModel).toBe('shared-model');

        // Mutate underlying backing store; within the 30s TTL window, cached
        // entries continue serving the prior snapshot without hitting the DB.
        activeByOrg = {
          [orgA]: [replacementModel],
          [orgB]: [replacementModel],
        };
        pricedKeys = new Set(['replacement-model']);

        const cachedA = await service.selectModel({
          category: ModelCategory.IMAGE,
          organizationId: orgA,
          prioritize: 'quality',
          prompt: 'A portrait',
        });
        expect(cachedA.selectedModel).toBe('org-a-private');

        // Explicit invalidation immediately reloads models and pricing.
        service.invalidateCache();
        const invalidatedA = await service.selectModel({
          category: ModelCategory.IMAGE,
          organizationId: orgA,
          prioritize: 'quality',
          prompt: 'A portrait',
        });
        expect(invalidatedA.selectedModel).toBe('replacement-model');

        // Advance past 30s TTL; org B refreshes automatically as well.
        await vi.advanceTimersByTimeAsync(30_001);
        const expiredB = await service.selectModel({
          category: ModelCategory.IMAGE,
          organizationId: orgB,
          prioritize: 'quality',
          prompt: 'A portrait',
        });
        expect(expiredB.selectedModel).toBe('replacement-model');
      } finally {
        vi.useRealTimers();
      }
    });
  });

  describe('video extend and source-video edit routing', () => {
    it('routes extend tasks to Muse Video 2 native extend ahead of fabricated-only Kling 4.5', async () => {
      const kling45 = createMockModel({
        category: ModelCategory.VIDEO,
        cost: 657,
        costTier: 'high',
        id: testId('kling-4-5'),
        isHighlighted: true,
        key: MODEL_KEYS.FAL_KLING_V4_5_PREVIEW,
        label: 'Kling 4.5 Preview',
        provider: 'fal',
        qualityTier: 'ultra',
        speedTier: 'slow',
      });
      const muse = createMockModel({
        category: ModelCategory.VIDEO,
        cost: 134,
        costTier: 'high',
        id: testId('muse-video-2'),
        isHighlighted: true,
        key: MODEL_KEYS.FAL_META_MUSE_VIDEO_2,
        label: 'Muse Video 2',
        provider: 'fal',
        qualityTier: 'high',
        speedTier: 'medium',
      });
      modelsService.findAllActive.mockResolvedValue([kling45, muse]);

      const recommendation = await service.selectModel({
        category: ModelCategory.VIDEO,
        duration: 8,
        prioritize: 'balanced',
        prompt: 'Continue the tracking shot into the courtyard',
        task: 'extend',
      });

      expect(recommendation.selectedModel).toBe(
        MODEL_KEYS.FAL_META_MUSE_VIDEO_2,
      );
    });

    it('falls back to fabricated-capable video models for extend when no native extend model is enabled', async () => {
      const kling45 = createMockModel({
        category: ModelCategory.VIDEO,
        cost: 657,
        id: testId('kling-4-5-only'),
        key: MODEL_KEYS.FAL_KLING_V4_5_PREVIEW,
        label: 'Kling 4.5 Preview',
        provider: 'fal',
        qualityTier: 'ultra',
      });
      modelsService.findAllActive.mockResolvedValue([kling45]);

      const recommendation = await service.selectModel({
        category: ModelCategory.VIDEO,
        duration: 8,
        prompt: 'Continue the shot',
        task: 'extend',
      });

      expect(recommendation.selectedModel).toBe(
        MODEL_KEYS.FAL_KLING_V4_5_PREVIEW,
      );
    });

    it('restricts edit tasks to source-video-edit models and excludes Kling 4.5 Preview', async () => {
      const kling45 = createMockModel({
        category: ModelCategory.VIDEO,
        cost: 657,
        id: testId('kling-4-5-edit'),
        isHighlighted: true,
        key: MODEL_KEYS.FAL_KLING_V4_5_PREVIEW,
        label: 'Kling 4.5 Preview',
        provider: 'fal',
        qualityTier: 'ultra',
      });
      const muse = createMockModel({
        category: ModelCategory.VIDEO,
        cost: 134,
        id: testId('muse-edit'),
        isHighlighted: true,
        key: MODEL_KEYS.FAL_META_MUSE_VIDEO_2,
        label: 'Muse Video 2',
        provider: 'fal',
        qualityTier: 'high',
      });
      modelsService.findAllActive.mockResolvedValue([kling45, muse]);

      const recommendation = await service.selectModel({
        category: ModelCategory.VIDEO,
        prompt: 'Turn @Video1 into a snowy winter night',
        task: 'edit',
      });

      expect(recommendation.selectedModel).toBe(
        MODEL_KEYS.FAL_META_MUSE_VIDEO_2,
      );
    });
  });
});
