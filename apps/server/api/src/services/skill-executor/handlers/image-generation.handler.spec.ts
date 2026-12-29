import { ModelRegistrationService } from '@api/collections/models/services/model-registration.service';
import { ManagedInferenceClientService } from '@api/endpoints/v1/managed-inference/managed-inference-client.service';
import { InsufficientCreditsException } from '@api/exceptions/business-logic.exception';
import { RetiredModelException } from '@api/helpers/exceptions/retired-model/retired-model.exception';
import { ByokProviderFactoryService } from '@api/services/byok/byok-provider-factory.service';
import { FalService } from '@api/services/integrations/fal/services/fal.service';
import { LeonardoAIService } from '@api/services/integrations/leonardoai/services/leonardoai.service';
import { ReplicateService } from '@api/services/integrations/replicate/services/replicate.service';
import { ImageGenerationHandler } from '@api/services/skill-executor/handlers/image-generation.handler';
import { createSkillChargeLedger } from '@api/services/skill-executor/skill-charge.fixture';
import { SkillChargeService } from '@api/services/skill-executor/skill-charge.service';
import { GenerationKindAccessService } from '@api/shared/services/generation-kind-access/generation-kind-access.service';
import { generationKindsWithOff } from '@api/shared/services/generation-kind-access/generation-kind-access.testing';
import { ImageTaskModel } from '@genfeedai/contracts';
import { Test, TestingModule } from '@nestjs/testing';
import { describe, expect, it, vi } from 'vitest';

describe('ImageGenerationHandler', () => {
  let handler: ImageGenerationHandler;

  const mockByokProviderFactoryService = {
    resolveProvider: vi.fn(),
  };

  const mockFalService = {
    generateImage: vi.fn(),
  };

  const mockLeonardoService = {
    generateImage: vi.fn(),
    waitForImage: vi.fn(),
  };

  const mockReplicateService = {
    getPrediction: vi.fn(),
    runModel: vi.fn(),
  };

  function finishPrediction(prediction: Record<string, unknown>) {
    mockReplicateService.runModel.mockResolvedValue('prediction-1');
    mockReplicateService.getPrediction.mockResolvedValue(prediction);
  }

  const mockManagedInferenceClientService = {
    generateImage: vi.fn(),
  };

  const mockModelRegistrationService = {
    assertNotRetired: vi.fn(),
  };

  const baseContext = {
    brandId: 'test-object-id',
    brandVoice: 'voice',
    organizationId: 'test-object-id',
    platforms: ['instagram'],
    userId: 'owner-id',
    workloadId: 'run-1:step-1',
  };

  let ledger: ReturnType<typeof createSkillChargeLedger>;

  async function createHandler(
    options: Parameters<typeof createSkillChargeLedger>[0] = {},
  ) {
    ledger = createSkillChargeLedger(options);
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        {
          provide: GenerationKindAccessService,
          useValue: generationKindsWithOff(),
        },
        ImageGenerationHandler,
        {
          provide: ByokProviderFactoryService,
          useValue: mockByokProviderFactoryService,
        },
        { provide: FalService, useValue: mockFalService },
        { provide: LeonardoAIService, useValue: mockLeonardoService },
        { provide: ReplicateService, useValue: mockReplicateService },
        {
          provide: ManagedInferenceClientService,
          useValue: mockManagedInferenceClientService,
        },
        {
          provide: ModelRegistrationService,
          useValue: mockModelRegistrationService,
        },
        { provide: SkillChargeService, useValue: ledger.skillCharge },
      ],
    }).compile();

    handler = module.get(ImageGenerationHandler);
  }

  beforeEach(async () => {
    vi.clearAllMocks();
    mockModelRegistrationService.assertNotRetired.mockResolvedValue(undefined);
    vi.stubEnv('GENFEED_CLOUD', 'true');
    await createHandler();
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('generates image draft from FAL model', async () => {
    mockByokProviderFactoryService.resolveProvider.mockResolvedValue({
      apiKey: 'fal-key',
      source: 'byok',
    });
    mockFalService.generateImage.mockResolvedValue({
      url: 'https://img.test/1.jpg',
    });

    const result = await handler.execute(baseContext, {
      model: ImageTaskModel.FAL,
      prompt: 'cyberpunk city',
    });

    expect(result.mediaUrls).toEqual(['https://img.test/1.jpg']);
    expect(result.skillSlug).toBe('image-generation');
    expect(result.type).toBe('image');
    expect(result.metadata).toMatchObject({
      generationBriefEvidence: {
        modelKey: expect.any(String),
        status: 'compiled',
        surface: 'agent_skill',
      },
      generationSource: expect.stringContaining('generation-brief:'),
    });
  });

  it('generates image draft from Leonardo model', async () => {
    mockByokProviderFactoryService.resolveProvider.mockResolvedValue({
      apiKey: 'leo-key',
      source: 'byok',
    });
    mockLeonardoService.generateImage.mockResolvedValue('generation-123');
    mockLeonardoService.waitForImage.mockResolvedValue(
      'https://img.test/leonardo.jpg',
    );

    const result = await handler.execute(baseContext, {
      model: ImageTaskModel.LEONARDO,
      prompt: 'sunset landscape',
    });

    expect(result.mediaUrls).toEqual(['https://img.test/leonardo.jpg']);
    expect(result.metadata).toEqual(
      expect.objectContaining({ model: ImageTaskModel.LEONARDO }),
    );
  });

  it('fails when Leonardo does not accept the request', async () => {
    mockByokProviderFactoryService.resolveProvider.mockResolvedValue({
      apiKey: 'leo-key',
      source: 'byok',
    });
    mockLeonardoService.generateImage.mockResolvedValue(undefined);

    await expect(
      handler.execute(baseContext, {
        model: ImageTaskModel.LEONARDO,
        prompt: 'sunset landscape',
      }),
    ).rejects.toThrow('Leonardo did not accept the image request');
  });

  it('generates image draft from Replicate/SDXL model', async () => {
    mockByokProviderFactoryService.resolveProvider.mockResolvedValue({
      apiKey: 'rep-key',
      source: 'byok',
    });
    finishPrediction({
      output: ['https://img.test/sdxl.jpg'],
      status: 'succeeded',
    });

    const result = await handler.execute(baseContext, {
      model: ImageTaskModel.SDXL,
      prompt: 'abstract art',
    });

    expect(result.mediaUrls).toEqual(['https://img.test/sdxl.jpg']);
  });

  it.each([
    [ImageTaskModel.NANO_BANANA_2_1, 'google/nano-banana-2.1'],
    [ImageTaskModel.SDXL, 'stability-ai/sdxl:latest'],
  ])(
    'stops with model_retired when %s is retired, with no provider call or fallback',
    async (model, modelKey) => {
      mockModelRegistrationService.assertNotRetired.mockImplementation(
        async (key: string) => {
          if (key === modelKey) {
            throw new RetiredModelException(key, 'Retired model');
          }
        },
      );

      await expect(
        handler.execute(baseContext, { model, prompt: 'retired test' }),
      ).rejects.toThrow(
        'The model Retired model was retired. Pick a new model, then run it again.',
      );
      expect(mockReplicateService.runModel).not.toHaveBeenCalled();
      expect(mockFalService.generateImage).not.toHaveBeenCalled();
      expect(
        mockByokProviderFactoryService.resolveProvider,
      ).not.toHaveBeenCalled();
    },
  );

  it('throws when prompt is missing', async () => {
    await expect(handler.execute(baseContext, {})).rejects.toThrow(
      'image-generation requires a prompt',
    );
  });

  it('propagates provider resolution error', async () => {
    mockByokProviderFactoryService.resolveProvider.mockRejectedValue(
      new Error('No API key configured for fal'),
    );

    await expect(
      handler.execute(baseContext, {
        model: ImageTaskModel.FAL,
        prompt: 'test prompt',
      }),
    ).rejects.toThrow('No API key configured for fal');
  });

  it('propagates non-capacity FAL service error', async () => {
    mockByokProviderFactoryService.resolveProvider.mockResolvedValue({
      apiKey: 'fal-key',
      source: 'byok',
    });
    mockFalService.generateImage.mockRejectedValue(
      new Error('Invalid API key'),
    );

    await expect(
      handler.execute(baseContext, {
        model: ImageTaskModel.FAL,
        prompt: 'test prompt',
      }),
    ).rejects.toThrow('Invalid API key');
  });

  it('fails over from Replicate to fal.ai on capacity error', async () => {
    mockByokProviderFactoryService.resolveProvider.mockResolvedValue({
      apiKey: 'key',
      source: 'byok',
    });
    const capacityError = new Error(
      'Service is currently unavailable due to high demand',
    );
    Object.assign(capacityError, { code: 'E003' });
    mockReplicateService.runModel.mockRejectedValue(capacityError);
    mockFalService.generateImage.mockResolvedValue({
      url: 'https://img.test/fallback.jpg',
    });

    const result = await handler.execute(baseContext, {
      model: ImageTaskModel.SDXL,
      prompt: 'failover test',
    });

    expect(result.mediaUrls).toEqual(['https://img.test/fallback.jpg']);
    expect(result.metadata).toEqual(
      expect.objectContaining({
        fallbackUsed: true,
        resolvedProvider: ImageTaskModel.FAL,
      }),
    );
  });

  it('fails over from fal.ai to Replicate on capacity error', async () => {
    mockByokProviderFactoryService.resolveProvider.mockResolvedValue({
      apiKey: 'key',
      source: 'byok',
    });
    const capacityError = new Error('rate limit exceeded');
    Object.assign(capacityError, { status: 429 });
    mockFalService.generateImage.mockRejectedValue(capacityError);
    finishPrediction({
      output: ['https://img.test/rep-fallback.jpg'],
      status: 'succeeded',
    });

    const result = await handler.execute(baseContext, {
      model: ImageTaskModel.FAL,
      prompt: 'fal failover test',
    });

    expect(result.mediaUrls).toEqual(['https://img.test/rep-fallback.jpg']);
    expect(result.metadata).toEqual(
      expect.objectContaining({
        fallbackUsed: true,
        resolvedProvider: ImageTaskModel.REPLICATE,
      }),
    );
    expect(mockReplicateService.runModel).toHaveBeenCalledWith(
      'black-forest-labs/flux-2-klein-4b',
      expect.objectContaining({ aspect_ratio: '1:1' }),
      'key',
      undefined,
      undefined,
      false,
    );
  });

  it.each([undefined, 'black-forest-labs/flux-2-klein-4b'])(
    'renders one megapixel on Replicate for model %s',
    async (model) => {
      mockByokProviderFactoryService.resolveProvider.mockResolvedValue({
        source: 'hosted',
      });
      finishPrediction({
        output: ['https://img.test/default.jpg'],
        status: 'succeeded',
      });
      const result = await handler.execute(baseContext, {
        model,
        prompt: 'default model test',
      });
      expect(result.mediaUrls).toEqual(['https://img.test/default.jpg']);
      expect(mockReplicateService.runModel).toHaveBeenCalledWith(
        'black-forest-labs/flux-2-klein-4b',
        expect.objectContaining({
          output_megapixels: '1',
          aspect_ratio: '1:1',
          images: [],
        }),
        undefined,
        undefined,
        undefined,
        false,
      );
      expect(mockFalService.generateImage).not.toHaveBeenCalled();
    },
  );
  it('routes generation through managed inference when a managed key is configured', async () => {
    mockByokProviderFactoryService.resolveProvider.mockResolvedValue({
      apiKey: 'gf_live_managed',
      managedInferenceUrl: 'https://api.genfeed.ai/v1/managed-inference',
      source: 'managed',
    });
    mockManagedInferenceClientService.generateImage.mockResolvedValue(
      'https://img.test/managed.jpg',
    );

    const result = await handler.execute(baseContext, {
      model: ImageTaskModel.FAL,
      prompt: 'managed prompt',
    });

    expect(result.mediaUrls).toEqual(['https://img.test/managed.jpg']);
    expect(
      mockManagedInferenceClientService.generateImage,
    ).toHaveBeenCalledWith({
      apiKey: 'gf_live_managed',
      endpointUrl: 'https://api.genfeed.ai/v1/managed-inference',
      input: {
        image_size: { height: 1024, width: 1024 },
        prompt: 'managed prompt',
      },
      model: 'fal-ai/flux/dev',
      provider: 'fal',
    });
    expect(mockFalService.generateImage).not.toHaveBeenCalled();
  });

  describe('charge', () => {
    const FLUX_DEV_CREDITS = 8;
    const request = { prompt: 'city at night', model: ImageTaskModel.FAL };
    const capacityError = Object.assign(new Error('rate limit exceeded'), {
      status: 429,
    });

    beforeEach(() => {
      mockByokProviderFactoryService.resolveProvider.mockResolvedValue({
        source: 'hosted',
      });
      mockFalService.generateImage.mockResolvedValue({
        url: 'https://img.test/1.jpg',
      });
    });

    it('charges two credits once for a default Klein render', async () => {
      finishPrediction({
        status: 'succeeded',
        output: ['https://img.test/default.jpg'],
      });
      await handler.execute(baseContext, { prompt: request.prompt });
      expect(ledger.charges).toEqual([2]);
      expect(ledger.heldCredits()).toBe(0);
    });
    it('charges the model price for one image', async () => {
      await handler.execute(baseContext, request);

      expect(ledger.charges).toEqual([FLUX_DEV_CREDITS]);
      expect(ledger.heldCredits()).toBe(0);
    });

    it('charges an image made through managed inference', async () => {
      mockByokProviderFactoryService.resolveProvider.mockResolvedValue({
        apiKey: 'managed-key',
        source: 'managed',
      });
      mockManagedInferenceClientService.generateImage.mockResolvedValue(
        'https://img.test/managed.jpg',
      );

      await handler.execute(baseContext, request);

      expect(ledger.charges).toEqual([FLUX_DEV_CREDITS]);
    });

    it('charges a run that repeats after a crash only once', async () => {
      await handler.execute(baseContext, request);
      await handler.execute(baseContext, request);

      expect(ledger.charges).toEqual([FLUX_DEV_CREDITS]);
    });

    it('is free on the organization key', async () => {
      mockByokProviderFactoryService.resolveProvider.mockResolvedValue({
        apiKey: 'own-key',
        source: 'byok',
      });

      await handler.execute(baseContext, request);

      expect(ledger.charges).toEqual([]);
    });

    it('needs no price on an installation without credits', async () => {
      vi.stubEnv('GENFEED_CLOUD', '');
      vi.stubEnv('NEXT_PUBLIC_GENFEED_CLOUD', '');
      finishPrediction({
        output: ['https://img.test/sdxl.jpg'],
        status: 'succeeded',
      });

      const result = await handler.execute(baseContext, {
        ...request,
        model: ImageTaskModel.SDXL,
      });

      expect(result.mediaUrls).toEqual(['https://img.test/sdxl.jpg']);
      expect(ledger.charges).toEqual([]);
    });

    it('refuses before the provider call when the balance is too low', async () => {
      await createHandler({ balance: FLUX_DEV_CREDITS - 1 });

      await expect(
        handler.execute(baseContext, request),
      ).rejects.toBeInstanceOf(InsufficientCreditsException);
      expect(mockFalService.generateImage).not.toHaveBeenCalled();
      expect(mockReplicateService.runModel).not.toHaveBeenCalled();
    });

    it('refuses a model with no price before any provider call', async () => {
      await expect(
        handler.execute(baseContext, {
          ...request,
          model: ImageTaskModel.SDXL,
        }),
      ).rejects.toThrow('Pricing is unavailable');
      expect(mockReplicateService.runModel).not.toHaveBeenCalled();
      expect(mockFalService.generateImage).not.toHaveBeenCalled();
    });

    it('rejects unsupported image proportions before holding credits', async () => {
      await expect(
        handler.execute(baseContext, {
          ...request,
          model: ImageTaskModel.NANO_BANANA_2_1,
          width: 1234,
          height: 457,
        }),
      ).rejects.toThrow('Unsupported image aspect ratio');
      expect(ledger.charges).toEqual([]);
      expect(ledger.heldCredits()).toBe(0);
      expect(mockReplicateService.runModel).not.toHaveBeenCalled();
    });

    it('refuses a saved Imagen action before trying a fallback or taking credits', async () => {
      await expect(
        handler.execute(baseContext, { ...request, model: 'imagen4' }),
      ).rejects.toThrow('was retired. Pick a new model');
      expect(ledger.charges).toEqual([]);
      expect(mockFalService.generateImage).not.toHaveBeenCalled();
      expect(mockReplicateService.runModel).not.toHaveBeenCalled();
    });

    it('charges only the fallback when the first provider is full', async () => {
      mockByokProviderFactoryService.resolveProvider.mockResolvedValueOnce({
        source: 'byok',
        apiKey: 'rep-key',
      });
      mockReplicateService.runModel.mockRejectedValue(capacityError);

      const result = await handler.execute(baseContext, {
        ...request,
        model: ImageTaskModel.SDXL,
      });

      expect(result.mediaUrls).toEqual(['https://img.test/1.jpg']);
      expect(ledger.charges).toEqual([FLUX_DEV_CREDITS]);
      expect(ledger.heldCredits()).toBe(0);
    });

    describe('on a provider that returns a job first', () => {
      const replicateRequest = {
        ...request,
        model: ImageTaskModel.NANO_BANANA_2_1,
      };

      it('returns and charges the finished image, not the job', async () => {
        finishPrediction({
          output: ['https://img.test/imagen.jpg'],
          status: 'succeeded',
        });

        const result = await handler.execute(baseContext, replicateRequest);

        expect(result.mediaUrls).toEqual(['https://img.test/imagen.jpg']);
        expect(mockReplicateService.runModel).toHaveBeenCalledWith(
          'google/nano-banana-2.1',
          expect.objectContaining({ aspect_ratio: '1:1', resolution: '1K' }),
          undefined,
          undefined,
          undefined,
          false,
        );
        expect(ledger.charges).toEqual([6]);
        expect(ledger.charges).toHaveLength(1);
        expect(ledger.heldCredits()).toBe(0);
      });

      it.each([
        [
          'fails',
          { error: 'out of memory', status: 'failed' },
          'out of memory',
        ],
        [
          'returns nothing',
          { output: [], status: 'succeeded' },
          'prediction-1',
        ],
      ])(
        'leaves no charge and no hold when the job %s',
        async (_case, prediction, message) => {
          finishPrediction(prediction);

          await expect(
            handler.execute(baseContext, replicateRequest),
          ).rejects.toThrow(message);
          expect(mockReplicateService.getPrediction).toHaveBeenCalled();
          expect(ledger.charges).toEqual([]);
          expect(ledger.heldCredits()).toBe(0);
        },
      );
    });

    it.each([
      ['the provider fails', () => Promise.reject(new Error('bad request'))],
      ['no image comes back', () => Promise.resolve({ url: '' })],
    ])('leaves no charge and no hold when %s', async (_case, respond) => {
      mockFalService.generateImage.mockImplementation(respond);

      await expect(handler.execute(baseContext, request)).rejects.toThrow();
      expect(ledger.charges).toEqual([]);
      expect(ledger.heldCredits()).toBe(0);
    });
  });
});
