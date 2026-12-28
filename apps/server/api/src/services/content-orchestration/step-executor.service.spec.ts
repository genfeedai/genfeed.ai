import { MusicGenerationService } from '@api/collections/musics/services/music-generation.service';
import { MusicGenerationProviderRegistryService } from '@api/collections/musics/services/music-generation-provider-registry.service';
import { InsufficientCreditsException } from '@api/exceptions/business-logic.exception';
import { ByokService } from '@api/services/byok/byok.service';
import type {
  PipelineStep,
  StepExecutionContext,
} from '@api/services/content-orchestration/pipeline.interfaces';
import { createPipelineChargeLedger } from '@api/services/content-orchestration/pipeline-charge.fixture';
import { StepExecutorService } from '@api/services/content-orchestration/step-executor.service';
import { ElevenLabsService } from '@api/services/integrations/elevenlabs/services/elevenlabs.service';
import { ElevenLabsConnectionService } from '@api/services/integrations/elevenlabs/services/elevenlabs-connection.service';
import { FalOutOfCreditError } from '@api/services/integrations/fal/errors/fal-out-of-credit.error';
import { FalService } from '@api/services/integrations/fal/services/fal.service';
import { HiggsFieldService } from '@api/services/integrations/higgsfield/higgsfield.service';
import { ManagedInferenceRuntimeService } from '@api/services/integrations/managed-inference-runtime/managed-inference-runtime.service';
import { ReplicateService } from '@api/services/integrations/replicate/services/replicate.service';
import type { AuthorizedMediaUrlService } from '@api/services/media-urls/authorized-media-url.service';
import { generationKindsWithOff } from '@api/shared/services/generation-kind-access/generation-kind-access.testing';
import {
  ImageTaskModel,
  ModelCategory,
  ModelProvider,
  MusicTaskModel,
  VideoTaskModel,
} from '@genfeedai/contracts';
import { MODEL_KEYS } from '@genfeedai/contracts/constants';
import { asConfigService } from '@libs/config/config.mock';
import { createMockLogger, type MockLogger } from '@libs/logger/logger.mock';
import { BadRequestException } from '@nestjs/common';

describe('StepExecutorService', () => {
  let service: StepExecutorService;
  let ledger: ReturnType<typeof createPipelineChargeLedger>;
  let useLedger: (
    options?: Parameters<typeof createPipelineChargeLedger>[0],
  ) => void;
  let mockByokService: Record<string, ReturnType<typeof vi.fn>>;
  let mockFalService: Record<string, ReturnType<typeof vi.fn>>;
  let mockHiggsFieldService: Record<string, ReturnType<typeof vi.fn>>;
  let mockElevenLabsService: Record<string, ReturnType<typeof vi.fn>>;
  let mockManagedInferenceRuntimeService: Record<
    string,
    ReturnType<typeof vi.fn>
  >;
  let mockConfigService: {
    apiUrl: string;
    cdnUrl: string;
    ingredientsEndpoint: string;
    isAuthorizedMediaDeliveryEnabled: boolean;
  };
  let mockIssueExecutionUrls: ReturnType<typeof vi.fn>;
  let mockLoggerService: MockLogger;
  let mockReplicateService: Record<string, ReturnType<typeof vi.fn>>;
  let mockMusicGenerationService: Record<string, ReturnType<typeof vi.fn>>;
  let mockMusicProviderRegistry: Record<string, ReturnType<typeof vi.fn>>;

  const baseContext: StepExecutionContext = {
    globalPrompt: 'a beautiful sunset',
    organizationId: 'org-123',
    userId: 'user-1',
    workloadId: 'execution-1:generate-1',
  };

  beforeEach(async () => {
    mockByokService = {
      lookupApiKeyWithIdentity: vi.fn().mockResolvedValue({
        apiKey: 'own-key',
        credentialId: 'credential-1',
      }),
      resolveApiKey: vi.fn(),
    };
    mockFalService = {
      generateImage: vi.fn(),
      generateVideo: vi.fn(),
    };
    mockHiggsFieldService = {
      generateImageToVideo: vi.fn(),
      waitForVideoCompletion: vi.fn(),
    };
    mockElevenLabsService = {
      textToSpeech: vi.fn(),
    };
    mockManagedInferenceRuntimeService = {
      generateManagedVideoForOrg: vi.fn(),
      pollManagedJobForOrg: vi.fn(),
    };
    mockReplicateService = {
      getPrediction: vi.fn(),
      runModel: vi.fn(),
    };
    mockMusicGenerationService = {
      resolveMusicModel: vi.fn(),
    };
    mockMusicProviderRegistry = {
      generate: vi.fn(),
      providerFor: vi.fn(),
    };
    mockLoggerService = createMockLogger();
    mockConfigService = {
      apiUrl: 'https://api.example.com',
      cdnUrl: 'https://cdn.example.com',
      ingredientsEndpoint: 'https://cdn.example.com/ingredients',
      isAuthorizedMediaDeliveryEnabled: false,
    };
    mockIssueExecutionUrls = vi.fn();

    useLedger = (options) => {
      ledger = createPipelineChargeLedger(options);
      service = new StepExecutorService(
        generationKindsWithOff(),
        mockLoggerService,
        mockByokService as unknown as ByokService,
        mockFalService as unknown as FalService,
        mockHiggsFieldService as unknown as HiggsFieldService,
        mockElevenLabsService as unknown as ElevenLabsService,
        new ElevenLabsConnectionService(
          mockByokService as unknown as ByokService,
        ),
        mockManagedInferenceRuntimeService as unknown as ManagedInferenceRuntimeService,
        mockMusicGenerationService as unknown as MusicGenerationService,
        mockMusicProviderRegistry as unknown as MusicGenerationProviderRegistryService,
        mockReplicateService as unknown as ReplicateService,
        asConfigService(mockConfigService),
        ledger.pipelineCharge,
        {
          issueExecutionUrls: mockIssueExecutionUrls,
        } as unknown as AuthorizedMediaUrlService,
      );
    };
    // The hosted product refuses a model without a price.
    useLedger({ catalogCredits: { [MODEL_KEYS.FAL_LYRIA3_PRO]: 1 } });
  });

  /** These video models have no price, so hosted runs need the organization's key. */
  const useOwnVideoKey = (): void => {
    mockByokService.resolveApiKey.mockResolvedValue({ apiKey: 'own-key' });
  };

  /** This FAL video model has no price: the hosted product refuses it (see the charges below). */
  const useSelfHosted = (): void => {
    vi.stubEnv('GENFEED_CLOUD', '');
    onTestFinished(() => {
      vi.unstubAllEnvs();
    });
  };

  describe('text-to-image', () => {
    it('should route FAL model to FalService.generateImage', async () => {
      mockFalService.generateImage.mockResolvedValue({
        height: 1024,
        url: 'https://fal.ai/image.png',
        width: 1024,
      });

      const result = await service.execute(
        { model: ImageTaskModel.FAL, type: 'text-to-image' },
        baseContext,
      );

      expect(result).toEqual({
        contentType: 'image/png',
        url: 'https://fal.ai/image.png',
      });
      expect(mockFalService.generateImage).toHaveBeenCalledWith(
        'fal-ai/flux/dev',
        {
          image_size: { height: 1024, width: 1024 },
          prompt: 'a beautiful sunset',
        },
      );
    });

    it('should use step prompt over global prompt', async () => {
      mockFalService.generateImage.mockResolvedValue({
        url: 'https://fal.ai/img.png',
      });

      await service.execute(
        {
          model: ImageTaskModel.FAL,
          prompt: 'step prompt',
          type: 'text-to-image',
        },
        baseContext,
      );

      expect(mockFalService.generateImage).toHaveBeenCalledWith(
        'fal-ai/flux/dev',
        expect.objectContaining({ prompt: 'step prompt' }),
      );
    });

    it('should throw for unsupported image model', async () => {
      await expect(
        service.execute(
          { model: ImageTaskModel.COMFYUI, type: 'text-to-image' },
          baseContext,
        ),
      ).rejects.toThrow('not yet supported');
    });
  });

  describe('image-to-video', () => {
    beforeEach(useOwnVideoKey);

    describe('with authorized media delivery', () => {
      beforeEach(() => {
        mockConfigService.isAuthorizedMediaDeliveryEnabled = true;
        mockHiggsFieldService.generateImageToVideo.mockResolvedValue({
          requestId: 'req-1',
        });
        mockHiggsFieldService.waitForVideoCompletion.mockResolvedValue({
          videoUrl: 'https://hf.ai/video.mp4',
        });
      });

      it('replaces a canonical internal source image with a grant minted for the run', async () => {
        mockIssueExecutionUrls.mockResolvedValue(
          new Map([['ing-1', 'https://cdn.example.com/grant']]),
        );

        await service.execute(
          {
            imageUrl: 'https://cdn.example.com/ingredients/images/ing-1',
            model: VideoTaskModel.HIGGSFIELD,
            type: 'image-to-video',
          },
          baseContext,
        );

        expect(mockIssueExecutionUrls).toHaveBeenCalledWith(
          expect.objectContaining({
            organizationId: 'org-123',
            userId: 'user-1',
          }),
          ['ing-1'],
        );
        expect(mockHiggsFieldService.generateImageToVideo).toHaveBeenCalledWith(
          expect.objectContaining({
            imageUrl: 'https://cdn.example.com/grant',
          }),
        );
      });

      it('leaves an external source image alone', async () => {
        await service.execute(
          {
            imageUrl: 'https://example.com/img.png',
            model: VideoTaskModel.HIGGSFIELD,
            type: 'image-to-video',
          },
          baseContext,
        );

        expect(mockIssueExecutionUrls).not.toHaveBeenCalled();
        expect(mockHiggsFieldService.generateImageToVideo).toHaveBeenCalledWith(
          expect.objectContaining({ imageUrl: 'https://example.com/img.png' }),
        );
      });

      it('fails the step when the source belongs to another organization', async () => {
        mockIssueExecutionUrls.mockRejectedValue(
          new Error('Media is unavailable'),
        );

        await expect(
          service.execute(
            {
              imageUrl: 'https://cdn.example.com/ingredients/images/foreign',
              model: VideoTaskModel.HIGGSFIELD,
              type: 'image-to-video',
            },
            baseContext,
          ),
        ).rejects.toThrow('Media is unavailable');
        expect(
          mockHiggsFieldService.generateImageToVideo,
        ).not.toHaveBeenCalled();
      });

      it('fails closed without a caller to scope the grant to', async () => {
        await expect(
          service.execute(
            {
              imageUrl: 'https://cdn.example.com/ingredients/images/ing-1',
              model: VideoTaskModel.HIGGSFIELD,
              type: 'image-to-video',
            },
            { ...baseContext, userId: '' },
          ),
        ).rejects.toThrow('Authorized media delivery is unavailable');
      });
    });

    it('should route HIGGSFIELD to HiggsFieldService', async () => {
      mockHiggsFieldService.generateImageToVideo.mockResolvedValue({
        requestId: 'req-1',
      });
      mockHiggsFieldService.waitForVideoCompletion.mockResolvedValue({
        videoUrl: 'https://hf.ai/video.mp4',
      });

      const result = await service.execute(
        {
          imageUrl: 'https://example.com/img.png',
          model: VideoTaskModel.HIGGSFIELD,
          type: 'image-to-video',
        },
        baseContext,
      );

      expect(result).toEqual({
        contentType: 'video/mp4',
        url: 'https://hf.ai/video.mp4',
      });
      expect(mockHiggsFieldService.generateImageToVideo).toHaveBeenCalled();
      expect(mockHiggsFieldService.waitForVideoCompletion).toHaveBeenCalledWith(
        'req-1',
        { organizationId: 'org-123' },
      );
    });

    it('should use previousResult.url when no explicit imageUrl', async () => {
      mockHiggsFieldService.generateImageToVideo.mockResolvedValue({
        requestId: 'req-2',
      });
      mockHiggsFieldService.waitForVideoCompletion.mockResolvedValue({
        videoUrl: 'https://hf.ai/v2.mp4',
      });

      await service.execute(
        { model: VideoTaskModel.HIGGSFIELD, type: 'image-to-video' },
        {
          ...baseContext,
          previousResult: {
            contentType: 'image/png',
            url: 'https://prev.com/image.png',
          },
        },
      );

      expect(mockHiggsFieldService.generateImageToVideo).toHaveBeenCalledWith(
        expect.objectContaining({ imageUrl: 'https://prev.com/image.png' }),
      );
    });

    it('should throw if no imageUrl and no previous result', async () => {
      await expect(
        service.execute(
          { model: VideoTaskModel.HIGGSFIELD, type: 'image-to-video' },
          baseContext,
        ),
      ).rejects.toThrow('requires an imageUrl');
    });

    it('should route FAL video model', async () => {
      useSelfHosted();
      mockFalService.generateVideo.mockResolvedValue({
        url: 'https://fal.ai/video.mp4',
      });

      const result = await service.execute(
        {
          imageUrl: 'https://example.com/img.png',
          model: VideoTaskModel.FAL,
          type: 'image-to-video',
        },
        baseContext,
      );

      expect(result).toEqual({
        contentType: 'video/mp4',
        url: 'https://fal.ai/video.mp4',
      });
    });
  });

  describe('text-to-speech', () => {
    it('should route ELEVENLABS to ElevenLabsService', async () => {
      mockElevenLabsService.textToSpeech.mockResolvedValue({
        audioBase64: 'dGVzdA==',
      });

      const result = await service.execute(
        {
          model: MusicTaskModel.ELEVENLABS,
          text: 'Hello world',
          type: 'text-to-speech',
          voiceId: 'voice-1',
        },
        baseContext,
      );

      expect(result.contentType).toBe('audio/mpeg');
      expect(result.url).toBe('data:audio/mpeg;base64,dGVzdA==');
      expect(mockElevenLabsService.textToSpeech).toHaveBeenCalledWith(
        'voice-1',
        'Hello world',
        'org-123',
        undefined,
        'own-key',
      );
    });

    it('refuses narration without the own ElevenLabs key', async () => {
      mockByokService.lookupApiKeyWithIdentity.mockResolvedValue(undefined);

      await expect(
        service.execute(
          {
            model: MusicTaskModel.ELEVENLABS,
            text: 'Hello world',
            type: 'text-to-speech',
            voiceId: 'voice-1',
          },
          baseContext,
        ),
      ).rejects.toThrow('Connect your ElevenLabs account');
      expect(mockElevenLabsService.textToSpeech).not.toHaveBeenCalled();
    });

    it('should throw if no text provided', async () => {
      await expect(
        service.execute(
          {
            model: MusicTaskModel.ELEVENLABS,
            type: 'text-to-speech',
            voiceId: 'v1',
          },
          { ...baseContext, globalPrompt: undefined },
        ),
      ).rejects.toThrow('requires text');
    });
  });

  describe('text-to-music', () => {
    const lyriaModel = {
      category: ModelCategory.MUSIC,
      endpoint: 'fal-ai/lyria3/pro',
      isActive: true,
      key: MODEL_KEYS.FAL_LYRIA3_PRO,
      provider: ModelProvider.FAL,
    };
    const replicateMusicModel = {
      category: ModelCategory.MUSIC,
      endpoint: 'acme/replicate-music:abc123',
      isActive: true,
      key: 'acme/replicate-music',
      provider: ModelProvider.REPLICATE,
    };

    const resolveTo = (modelDocument: Record<string, unknown>) => {
      mockMusicGenerationService.resolveMusicModel.mockResolvedValue({
        model: modelDocument.key,
        modelDocument,
      });
      mockMusicProviderRegistry.providerFor.mockReturnValue(
        modelDocument.provider === ModelProvider.FAL ? 'fal' : 'replicate',
      );
    };

    it('resolves the saved or registry default when the step names no model', async () => {
      resolveTo(lyriaModel);
      mockByokService.resolveApiKey.mockResolvedValue(null);
      mockMusicProviderRegistry.generate.mockResolvedValue({
        externalId: 'fal-run-1',
        outputUrl: 'https://fal.media/lyria.mp3',
      });

      const result = await service.execute(
        { duration: 12, prompt: 'lo-fi synthwave', type: 'text-to-music' },
        { ...baseContext, brandId: 'brand-1' },
      );

      expect(result).toEqual({
        contentType: 'audio/mpeg',
        url: 'https://fal.media/lyria.mp3',
      });
      expect(mockMusicGenerationService.resolveMusicModel).toHaveBeenCalledWith(
        {
          brandId: 'brand-1',
          explicitModel: undefined,
          organizationId: 'org-123',
        },
      );
      expect(mockByokService.resolveApiKey).toHaveBeenCalledWith(
        'org-123',
        'fal',
      );
      expect(mockMusicProviderRegistry.generate).toHaveBeenCalledWith(
        expect.objectContaining({
          apiKeyOverride: undefined,
          duration: 12,
          model: MODEL_KEYS.FAL_LYRIA3_PRO,
          modelCategory: ModelCategory.MUSIC,
          modelEndpoint: 'fal-ai/lyria3/pro',
          modelProvider: ModelProvider.FAL,
          outputs: 1,
          prompt: 'lo-fi synthwave',
        }),
      );
      expect(mockReplicateService.runModel).not.toHaveBeenCalled();
      expect(
        JSON.stringify(mockMusicProviderRegistry.generate.mock.calls),
      ).not.toContain('musicgen');
    });

    it('keeps an explicit step model strict and dispatches nothing when it is rejected', async () => {
      mockMusicGenerationService.resolveMusicModel.mockRejectedValue(
        new BadRequestException({
          detail: `No active music model is available for "${MODEL_KEYS.REPLICATE_META_MUSICGEN}"`,
          title: 'Music model unavailable',
        }),
      );

      await expect(
        service.execute(
          {
            model: MODEL_KEYS.REPLICATE_META_MUSICGEN,
            prompt: 'lo-fi synthwave',
            type: 'text-to-music',
          },
          { ...baseContext, brandId: 'brand-1' },
        ),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(mockMusicGenerationService.resolveMusicModel).toHaveBeenCalledWith(
        {
          brandId: 'brand-1',
          explicitModel: MODEL_KEYS.REPLICATE_META_MUSICGEN,
          organizationId: 'org-123',
        },
      );
      expect(mockMusicProviderRegistry.generate).not.toHaveBeenCalled();
      expect(mockReplicateService.runModel).not.toHaveBeenCalled();
    });

    it('polls the selected music offer and charges the reserved price once', async () => {
      vi.stubEnv('GENFEED_CLOUD', 'true');
      try {
        useLedger({ catalogCredits: { [lyriaModel.key]: 12 } });
        resolveTo(lyriaModel);
        mockByokService.resolveApiKey.mockResolvedValue(null);
        mockMusicProviderRegistry.generate.mockResolvedValue({
          provider: 'replicate',
          externalId: 'music-job',
        });
        mockReplicateService.getPrediction.mockResolvedValue({
          output: 'https://replicate.delivery/music.mp3',
          status: 'succeeded',
        });
        expect(
          await service.execute({ type: 'text-to-music' }, baseContext),
        ).toEqual({
          contentType: 'audio/mpeg',
          url: 'https://replicate.delivery/music.mp3',
        });
        expect(
          mockMusicProviderRegistry.generate.mock.calls[0][0],
        ).toMatchObject({
          organizationId: 'org-123',
          quote: { modelKey: lyriaModel.key, credits: 12 },
        });
        expect(ledger.charges).toEqual([12]);
        expect(ledger.heldCredits()).toBe(0);
      } finally {
        vi.unstubAllEnvs();
      }
    });

    it('polls a Replicate-hosted resolved model with the organization key', async () => {
      resolveTo(replicateMusicModel);
      mockByokService.resolveApiKey.mockResolvedValue({
        apiKey: 'replicate-key',
      });
      mockMusicProviderRegistry.generate.mockResolvedValue({
        externalId: 'prediction-1',
      });
      mockReplicateService.getPrediction.mockResolvedValue({
        output: ['https://replicate.delivery/music.mp3'],
        status: 'succeeded',
      });

      const result = await service.execute(
        { model: 'acme/replicate-music', type: 'text-to-music' },
        baseContext,
      );

      expect(result).toEqual({
        contentType: 'audio/mpeg',
        url: 'https://replicate.delivery/music.mp3',
      });
      expect(mockByokService.resolveApiKey).toHaveBeenCalledWith(
        'org-123',
        'replicate',
      );
      expect(mockMusicProviderRegistry.generate).toHaveBeenCalledWith(
        expect.objectContaining({
          apiKeyOverride: 'replicate-key',
          duration: 10,
          model: 'acme/replicate-music',
          modelEndpoint: 'acme/replicate-music:abc123',
          prompt: 'a beautiful sunset',
        }),
      );
      expect(mockReplicateService.getPrediction).toHaveBeenCalledWith(
        'prediction-1',
        'replicate-key',
      );
    });

    it('fails when a synchronous provider returns no output URL', async () => {
      resolveTo(lyriaModel);
      mockByokService.resolveApiKey.mockResolvedValue(null);
      mockMusicProviderRegistry.generate.mockResolvedValue({
        externalId: 'fal-run-2',
      });

      await expect(
        service.execute({ type: 'text-to-music' }, baseContext),
      ).rejects.toThrow('returned no output URL');
      expect(mockReplicateService.getPrediction).not.toHaveBeenCalled();
    });

    it('should throw when a text-to-music step has no prompt available', async () => {
      await expect(
        service.execute(
          { type: 'text-to-music' },
          { ...baseContext, globalPrompt: undefined },
        ),
      ).rejects.toThrow('requires prompt');
      expect(
        mockMusicGenerationService.resolveMusicModel,
      ).not.toHaveBeenCalled();
    });
  });

  describe('image-to-video - ComfyUI', () => {
    it('should route COMFYUI to ManagedInferenceRuntimeService and poll for completion', async () => {
      mockManagedInferenceRuntimeService.generateManagedVideoForOrg.mockResolvedValue(
        {
          jobId: 'job-123',
        },
      );
      mockManagedInferenceRuntimeService.pollManagedJobForOrg
        .mockResolvedValueOnce({ status: 'processing' })
        .mockResolvedValueOnce({
          output: { video_url: 'https://comfy.ai/video.mp4' },
          status: 'completed',
        });
      const setTimeoutSpy = vi
        .spyOn(globalThis, 'setTimeout')
        .mockImplementation(((callback: TimerHandler) => {
          if (typeof callback === 'function') {
            callback();
          }
          return 0 as unknown as ReturnType<typeof globalThis.setTimeout>;
        }) as unknown as typeof globalThis.setTimeout);

      const result = await service.execute(
        {
          imageUrl: 'https://example.com/img.png',
          model: VideoTaskModel.COMFYUI,
          type: 'image-to-video',
        },
        baseContext,
      );

      expect(result).toEqual({
        contentType: 'video/mp4',
        url: 'https://comfy.ai/video.mp4',
      });
      expect(
        mockManagedInferenceRuntimeService.generateManagedVideoForOrg,
      ).toHaveBeenCalled();
      expect(
        mockManagedInferenceRuntimeService.pollManagedJobForOrg,
      ).toHaveBeenCalledWith('org-123', 'videos', 'job-123');

      setTimeoutSpy.mockRestore();
    });

    it('should throw when ManagedInferenceRuntimeService is not available', async () => {
      mockManagedInferenceRuntimeService.generateManagedVideoForOrg.mockResolvedValue(
        null,
      );

      await expect(
        service.execute(
          {
            imageUrl: 'https://example.com/img.png',
            model: VideoTaskModel.COMFYUI,
            type: 'image-to-video',
          },
          baseContext,
        ),
      ).rejects.toThrow('Managed videos instance not available');
    });

    it('should throw when ComfyUI job fails', async () => {
      mockManagedInferenceRuntimeService.generateManagedVideoForOrg.mockResolvedValue(
        {
          jobId: 'job-fail',
        },
      );
      mockManagedInferenceRuntimeService.pollManagedJobForOrg.mockResolvedValue(
        {
          status: 'failed',
        },
      );
      const setTimeoutSpy = vi
        .spyOn(globalThis, 'setTimeout')
        .mockImplementation(((callback: TimerHandler) => {
          if (typeof callback === 'function') {
            callback();
          }
          return 0 as unknown as ReturnType<typeof globalThis.setTimeout>;
        }) as unknown as typeof globalThis.setTimeout);

      const error = await service
        .execute(
          {
            imageUrl: 'https://example.com/img.png',
            model: VideoTaskModel.COMFYUI,
            type: 'image-to-video',
          },
          baseContext,
        )
        .catch((caught: unknown) => caught);

      expect(error).toBeInstanceOf(Error);
      expect((error as Error).message).toBe('ComfyUI job job-fail failed');

      setTimeoutSpy.mockRestore();
    });

    it('should timeout after 10 minutes', async () => {
      mockManagedInferenceRuntimeService.generateManagedVideoForOrg.mockResolvedValue(
        {
          jobId: 'job-timeout',
        },
      );
      mockManagedInferenceRuntimeService.pollManagedJobForOrg.mockResolvedValue(
        {
          status: 'processing',
        },
      );
      const dateNowSpy = vi
        .spyOn(Date, 'now')
        .mockReturnValueOnce(0)
        .mockReturnValueOnce(0)
        .mockReturnValueOnce(610001);
      const setTimeoutSpy = vi
        .spyOn(globalThis, 'setTimeout')
        .mockImplementation(((callback: TimerHandler) => {
          if (typeof callback === 'function') {
            callback();
          }
          return 0 as unknown as ReturnType<typeof globalThis.setTimeout>;
        }) as unknown as typeof globalThis.setTimeout);

      const error = await service
        .execute(
          {
            imageUrl: 'https://example.com/img.png',
            model: VideoTaskModel.COMFYUI,
            type: 'image-to-video',
          },
          baseContext,
        )
        .catch((caught: unknown) => caught);

      expect(error).toBeInstanceOf(Error);
      expect((error as Error).message).toBe(
        'ComfyUI job job-timeout timed out',
      );

      dateNowSpy.mockRestore();
      setTimeoutSpy.mockRestore();
    });
  });

  describe('image-to-video - configuration options', () => {
    beforeEach(useOwnVideoKey);

    it('sends the DoP model key and ignores step sizing the endpoint cannot take', async () => {
      mockHiggsFieldService.generateImageToVideo.mockResolvedValue({
        requestId: 'req-1',
      });
      mockHiggsFieldService.waitForVideoCompletion.mockResolvedValue({
        videoUrl: 'https://hf.ai/video.mp4',
      });

      await service.execute(
        {
          aspectRatio: '16:9',
          duration: 10,
          imageUrl: 'https://example.com/img.png',
          model: VideoTaskModel.HIGGSFIELD,
          type: 'image-to-video',
        },
        baseContext,
      );

      // DoP sizes the clip from the source image, so neither value is sent.
      expect(mockHiggsFieldService.generateImageToVideo).toHaveBeenCalledWith({
        imageUrl: 'https://example.com/img.png',
        modelKey: MODEL_KEYS.HIGGSFIELD_DOP_TURBO,
        organizationId: 'org-123',
        prompt: 'a beautiful sunset',
      });
    });
  });

  describe('text-to-image - configuration options', () => {
    it('sends the size of the step aspect ratio', async () => {
      mockFalService.generateImage.mockResolvedValue({
        url: 'https://fal.ai/image.png',
      });

      await service.execute(
        {
          aspectRatio: '9:16',
          model: ImageTaskModel.FAL,
          type: 'text-to-image',
        },
        baseContext,
      );

      expect(mockFalService.generateImage).toHaveBeenCalledWith(
        'fal-ai/flux/dev',
        expect.objectContaining({
          image_size: { height: 1024, width: 576 },
        }),
      );
    });

    it('sends a square size when the step names no aspect ratio', async () => {
      mockFalService.generateImage.mockResolvedValue({
        url: 'https://fal.ai/image.png',
      });

      await service.execute(
        {
          model: ImageTaskModel.FAL,
          type: 'text-to-image',
        },
        baseContext,
      );

      expect(mockFalService.generateImage).toHaveBeenCalledWith(
        'fal-ai/flux/dev',
        expect.objectContaining({
          image_size: { height: 1024, width: 1024 },
        }),
      );
    });
  });

  describe('text-to-speech - configuration options', () => {
    it('should use step text over global prompt', async () => {
      mockElevenLabsService.textToSpeech.mockResolvedValue({
        audioBase64: 'dGVzdA==',
      });

      await service.execute(
        {
          model: MusicTaskModel.ELEVENLABS,
          text: 'Step text',
          type: 'text-to-speech',
          voiceId: 'voice-1',
        },
        { ...baseContext, globalPrompt: 'Global prompt' },
      );

      expect(mockElevenLabsService.textToSpeech).toHaveBeenCalledWith(
        'voice-1',
        'Step text',
        'org-123',
        undefined,
        'own-key',
      );
    });

    it('should use global prompt when step text is missing', async () => {
      mockElevenLabsService.textToSpeech.mockResolvedValue({
        audioBase64: 'dGVzdA==',
      });

      await service.execute(
        {
          model: MusicTaskModel.ELEVENLABS,
          type: 'text-to-speech',
          voiceId: 'voice-1',
        },
        { ...baseContext, globalPrompt: 'Global prompt' },
      );

      expect(mockElevenLabsService.textToSpeech).toHaveBeenCalledWith(
        'voice-1',
        'Global prompt',
        'org-123',
        undefined,
        'own-key',
      );
    });
  });

  describe('text-to-speech - unsupported models', () => {
    it('should throw for unsupported TTS models', async () => {
      await expect(
        service.execute(
          {
            model: MusicTaskModel.REPLICATE,
            text: 'Hello',
            type: 'text-to-speech',
            voiceId: 'v1',
          },
          baseContext,
        ),
      ).rejects.toThrow('not yet supported');
    });
  });

  describe('image-to-video - FAL with step prompt', () => {
    beforeEach(useOwnVideoKey);

    it('should pass step prompt to FAL service', async () => {
      useSelfHosted();
      mockFalService.generateVideo.mockResolvedValue({
        url: 'https://fal.ai/video.mp4',
      });

      await service.execute(
        {
          imageUrl: 'https://example.com/img.png',
          model: VideoTaskModel.FAL,
          prompt: 'Animate this image',
          type: 'image-to-video',
        },
        baseContext,
      );

      expect(mockFalService.generateVideo).toHaveBeenCalledWith(
        'fal-ai/minimax/video-01-live',
        expect.objectContaining({
          prompt: 'Animate this image',
        }),
      );
    });
  });

  describe('charges', () => {
    const musicModel = 'acme/replicate-music';
    const imageStep: PipelineStep = {
      model: ImageTaskModel.FAL,
      type: 'text-to-image',
    };
    const speechStep: PipelineStep = {
      model: MusicTaskModel.ELEVENLABS,
      text: 'Hello world',
      type: 'text-to-speech',
      voiceId: 'voice-1',
    };
    const musicStep: PipelineStep = { type: 'text-to-music' };
    const videoStep = (model: VideoTaskModel): PipelineStep => ({
      imageUrl: 'https://example.com/img.png',
      model,
      type: 'image-to-video',
    });

    beforeEach(() => {
      vi.stubEnv('GENFEED_CLOUD', 'true');
      useLedger({ catalogCredits: { [musicModel]: 12 } });
      mockFalService.generateImage.mockResolvedValue({
        url: 'https://fal.ai/image.png',
      });
      mockFalService.generateVideo.mockResolvedValue({
        url: 'https://fal.ai/video.mp4',
      });
      mockHiggsFieldService.generateImageToVideo.mockResolvedValue({
        requestId: 'req-1',
      });
      mockHiggsFieldService.waitForVideoCompletion.mockResolvedValue({
        videoUrl: 'https://hf.ai/video.mp4',
      });
      mockElevenLabsService.textToSpeech.mockResolvedValue({
        audioBase64: 'dGVzdA==',
      });
      mockMusicGenerationService.resolveMusicModel.mockResolvedValue({
        model: musicModel,
        modelDocument: {
          endpoint: 'acme/replicate-music:abc123',
          key: musicModel,
          provider: ModelProvider.REPLICATE,
        },
      });
      mockMusicProviderRegistry.providerFor.mockReturnValue('replicate');
      mockMusicProviderRegistry.generate.mockResolvedValue({
        externalId: 'prediction-1',
        outputUrl: 'https://replicate.delivery/music.mp3',
      });
    });

    afterEach(() => {
      vi.unstubAllEnvs();
    });

    it('runs Klein with the requested aspect and the same fixed target on an own key', async () => {
      mockByokService.resolveApiKey.mockResolvedValue({ apiKey: 'own-key' });
      mockReplicateService.runModel.mockResolvedValue('pred');
      mockReplicateService.getPrediction.mockResolvedValue({
        status: 'succeeded',
        output: ['https://img.test/image.jpg'],
      });
      const result = await service.execute(
        {
          model: ImageTaskModel.FLUX_2_KLEIN,
          type: 'text-to-image',
          aspectRatio: '9:16',
        },
        baseContext,
      );
      expect(result).toEqual({
        contentType: 'image/jpeg',
        url: 'https://img.test/image.jpg',
      });
      expect(mockReplicateService.runModel).toHaveBeenCalledWith(
        MODEL_KEYS.REPLICATE_BLACK_FOREST_LABS_FLUX_2_KLEIN_4B,
        expect.objectContaining({
          aspect_ratio: '9:16',
          output_megapixels: '1',
          images: [],
        }),
        'own-key',
        undefined,
        undefined,
        false,
      );
      expect(mockFalService.generateImage).not.toHaveBeenCalled();
      expect(ledger.charges).toEqual([]);
    });
    it('charges the two-credit minimum for the exact hosted Klein input', async () => {
      mockByokService.resolveApiKey.mockResolvedValue(null);
      mockReplicateService.runModel.mockResolvedValue('pred');
      mockReplicateService.getPrediction.mockResolvedValue({
        status: 'succeeded',
        output: ['https://img.test/image.jpg'],
      });
      await service.execute(
        { model: ImageTaskModel.FLUX_2_KLEIN, type: 'text-to-image' },
        baseContext,
      );
      expect(ledger.charges).toEqual([2]);
      expect(ledger.heldCredits()).toBe(0);
    });
    it.each([
      ['image', imageStep, 8],
      ['music', musicStep, 12],
    ])('charges one %s step once', async (_name, step, credits) => {
      await service.execute(step, baseContext);

      expect(ledger.charges).toEqual([credits]);
      expect(ledger.heldCredits()).toBe(0);
    });

    it('does not charge narration on the own ElevenLabs key', async () => {
      useLedger({ balance: 0 });

      await service.execute(speechStep, baseContext);

      expect(ledger.charges).toEqual([]);
    });

    it('prices an image on the size it asks the provider for', async () => {
      await service.execute({ ...imageStep, aspectRatio: '9:16' }, baseContext);

      expect(mockFalService.generateImage).toHaveBeenCalledWith(
        'fal-ai/flux/dev',
        expect.objectContaining({ image_size: { height: 1024, width: 576 } }),
      );
      expect(ledger.charges).toEqual([4]);
    });

    it('charges a retry of the same step once, and another step again', async () => {
      await service.execute(imageStep, baseContext);
      await service.execute(imageStep, baseContext);
      expect(ledger.charges).toHaveLength(1);

      await service.execute(imageStep, {
        ...baseContext,
        workloadId: 'execution-1:generate-2',
      });
      expect(ledger.charges).toHaveLength(2);
    });

    describe('when our fal account is out of credit', () => {
      beforeEach(() => {
        const refusal = new FalOutOfCreditError({ isCustomerKey: false });
        mockFalService.generateImage.mockRejectedValue(refusal);
        mockFalService.generateVideo.mockRejectedValue(refusal);
        mockReplicateService.runModel.mockResolvedValue('prediction-1');
        mockReplicateService.getPrediction.mockResolvedValue({
          output: 'https://replicate.example/out',
          status: 'succeeded',
        });
      });

      it('makes the image on Replicate and charges the usual price once', async () => {
        await expect(service.execute(imageStep, baseContext)).resolves.toEqual({
          contentType: 'image/png',
          url: 'https://replicate.example/out',
        });
        expect(ledger.charges).toEqual([8]);
      });

      it('makes the video on Replicate from the same first frame', async () => {
        vi.stubEnv('GENFEED_CLOUD', '');

        await expect(
          service.execute(videoStep(VideoTaskModel.FAL), baseContext),
        ).resolves.toEqual({
          contentType: 'video/mp4',
          url: 'https://replicate.example/out',
        });
        expect(mockReplicateService.runModel.mock.calls[0]?.[1]).toEqual({
          first_frame_image: 'https://example.com/img.png',
          prompt: 'a beautiful sunset',
        });
      });
    });

    it('charges nothing when the provider fails, and keeps nothing held', async () => {
      mockFalService.generateImage.mockRejectedValue(
        new Error('provider down'),
      );
      mockElevenLabsService.textToSpeech.mockRejectedValue(
        new Error('provider down'),
      );
      mockMusicProviderRegistry.generate.mockResolvedValue({
        externalId: 'prediction-1',
      });
      mockReplicateService.getPrediction.mockResolvedValue({
        status: 'failed',
      });

      for (const step of [imageStep, speechStep, musicStep]) {
        await expect(service.execute(step, baseContext)).rejects.toThrow(
          /provider down|prediction-1 failed/,
        );
      }

      expect(ledger.charges).toEqual([]);
      expect(ledger.heldCredits()).toBe(0);
    });

    it('refuses a step the balance cannot cover before calling the provider', async () => {
      useLedger({ balance: 1, catalogCredits: { [musicModel]: 12 } });

      for (const step of [imageStep, musicStep]) {
        await expect(service.execute(step, baseContext)).rejects.toThrow(
          InsufficientCreditsException,
        );
      }

      expect(mockFalService.generateImage).not.toHaveBeenCalled();
      expect(mockMusicProviderRegistry.generate).not.toHaveBeenCalled();
      expect(ledger.balance()).toBe(1);
    });

    it('refuses a model without a price before calling the provider', async () => {
      useLedger();

      for (const step of [
        musicStep,
        videoStep(VideoTaskModel.FAL),
        videoStep(VideoTaskModel.HIGGSFIELD),
      ]) {
        await expect(service.execute(step, baseContext)).rejects.toMatchObject({
          status: 503,
        });
      }

      expect(mockMusicProviderRegistry.generate).not.toHaveBeenCalled();
      expect(mockFalService.generateVideo).not.toHaveBeenCalled();
      expect(mockHiggsFieldService.generateImageToVideo).not.toHaveBeenCalled();
    });

    it('is free on the organization key, even with an empty balance', async () => {
      useLedger({ balance: 0 });
      mockByokService.resolveApiKey.mockResolvedValue({ apiKey: 'own-key' });

      for (const step of [musicStep, videoStep(VideoTaskModel.HIGGSFIELD)]) {
        await expect(service.execute(step, baseContext)).resolves.toMatchObject(
          {
            url: expect.any(String),
          },
        );
      }

      expect(ledger.charges).toEqual([]);
    });

    it('is free on a self-hosted install', async () => {
      vi.stubEnv('GENFEED_CLOUD', '');
      useLedger({ balance: 0 });

      for (const step of [imageStep, speechStep, musicStep]) {
        await expect(service.execute(step, baseContext)).resolves.toMatchObject(
          {
            url: expect.any(String),
          },
        );
      }

      expect(ledger.charges).toEqual([]);
    });
  });
});
