import { BeatApiVideoGenerationProviderAdapter } from '@api/collections/videos/services/providers/beatapi-video-generation-provider.adapter';
import { FalVideoGenerationProviderAdapter } from '@api/collections/videos/services/providers/fal-video-generation-provider.adapter';
import { FliqVideoGenerationProviderAdapter } from '@api/collections/videos/services/providers/fliq-video-generation-provider.adapter';
import { HeyGenVideoGenerationProviderAdapter } from '@api/collections/videos/services/providers/heygen-video-generation-provider.adapter';
import { HiggsFieldVideoGenerationProviderAdapter } from '@api/collections/videos/services/providers/higgsfield-video-generation-provider.adapter';
import { KlingAiVideoGenerationProviderAdapter } from '@api/collections/videos/services/providers/klingai-video-generation-provider.adapter';
import { ReplicateVideoGenerationProviderAdapter } from '@api/collections/videos/services/providers/replicate-video-generation-provider.adapter';
import { VoyagerVideoGenerationProviderAdapter } from '@api/collections/videos/services/providers/voyager-video-generation-provider.adapter';
import type { DispatchVideoGenerationParams } from '@api/collections/videos/services/video-generation.types';
import { VideoGenerationProviderDispatchService } from '@api/collections/videos/services/video-generation-provider-dispatch.service';
import { ModelProvider } from '@genfeedai/contracts';
import { MODEL_KEYS } from '@genfeedai/contracts/constants';
import { beforeEach, describe, expect, it, vi } from 'vitest';

describe('VideoGenerationProviderDispatchService', () => {
  const fliqService = { submitVideo: vi.fn() };
  const beatApiService = { submitVideo: vi.fn() };
  const falService = {
    submitQueuedMedia: vi.fn(),
  };
  const klingAIService = {
    queueGenerateTextToVideo: vi.fn(),
  };
  const replicateService = {
    generateTextToVideo: vi.fn(),
  };
  const higgsFieldService = {
    generateImageToVideo: vi.fn(),
    generateMotionTransfer: vi.fn(),
    waitForVideoCompletion: vi.fn(),
  };
  const heyGenService = {
    submitModelVideo: vi.fn(),
  };

  const service = new VideoGenerationProviderDispatchService(
    new KlingAiVideoGenerationProviderAdapter(klingAIService as never),
    new FalVideoGenerationProviderAdapter(falService as never),
    new ReplicateVideoGenerationProviderAdapter(replicateService as never),
    new HiggsFieldVideoGenerationProviderAdapter(higgsFieldService as never),
    new HeyGenVideoGenerationProviderAdapter(heyGenService as never),
    new BeatApiVideoGenerationProviderAdapter(beatApiService as never),
    new FliqVideoGenerationProviderAdapter(fliqService as never),
    new VoyagerVideoGenerationProviderAdapter({ submitJob: vi.fn() } as never),
  );

  const buildParams = (
    overrides: Partial<DispatchVideoGenerationParams> = {},
  ): DispatchVideoGenerationParams => ({
    duration: 8,
    height: 1080,
    imageUrl: 'https://cdn.example.com/reference.png',
    model: MODEL_KEYS.KLINGAI_V2,
    prompt: 'A cinematic sunrise',
    promptParams: {
      prompt: 'A cinematic sunrise',
      resolution: '1080p',
    },
    width: 1920,
    ...overrides,
  });

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('returns an accepted Fliq request for background completion', async () => {
    fliqService.submitVideo.mockResolvedValue('fliq-accepted-1');
    const result = await service.dispatch(
      buildParams({
        model: 'fliq/seedance-2',
        modelEndpoint: 'seedance-2',
        modelProvider: 'fliq',
        imageUrl: undefined,
      }),
    );
    expect(result).toEqual({
      completion: 'polling',
      externalId: 'fliq-accepted-1',
      provider: 'fliq',
    });
  });
  it('dispatches a reviewed BeatAPI offer with a platform credential and accepted request', async () => {
    const params = buildParams({
      model: 'beatapi/seedance-2',
      modelEndpoint: 'seedance-2',
      modelProvider: 'beatapi',
      imageUrl: undefined,
      isRoutedOffer: true,
    });
    const url = 'https://media.example.com/clip.mp4';
    beatApiService.submitVideo.mockResolvedValue(url);
    await expect(service.dispatch(params)).resolves.toEqual({
      completion: 'polling',
      externalId: url,
      provider: 'beatapi',
    });
    await expect(
      service.dispatch({ ...params, apiKeyOverride: 'twin-only' }),
    ).rejects.toThrow('credentials');
    await expect(
      service.dispatch({
        ...params,
        imageUrl: 'https://media.example.com/frame.png',
      }),
    ).rejects.toThrow('text-to-video');
    expect(beatApiService.submitVideo).toHaveBeenCalledTimes(1);
  });

  it('rejects native Kling BYOK before spending the platform credential', async () => {
    const onProviderSubmissionStarted = vi.fn();
    await expect(
      service.dispatch(
        buildParams({ apiKeyOverride: 'org-key', onProviderSubmissionStarted }),
      ),
    ).rejects.toThrow('BYOK');
    expect(klingAIService.queueGenerateTextToVideo).not.toHaveBeenCalled();
    expect(onProviderSubmissionStarted).not.toHaveBeenCalled();
  });
  it('routes KlingAI models with the existing queue payload', async () => {
    klingAIService.queueGenerateTextToVideo.mockResolvedValue('kling-job');

    await expect(service.dispatch(buildParams())).resolves.toEqual({
      completion: 'polling',
      externalId: 'kling-job',
      provider: 'klingai',
    });

    expect(klingAIService.queueGenerateTextToVideo).toHaveBeenCalledWith(
      'A cinematic sunrise',
      {
        height: 1080,
        model: MODEL_KEYS.KLINGAI_V2,
        width: 1920,
      },
      undefined,
      undefined,
    );
    expect(falService.submitQueuedMedia).not.toHaveBeenCalled();
    expect(replicateService.generateTextToVideo).not.toHaveBeenCalled();
  });

  it('routes FAL models and retains the accepted request', async () => {
    falService.submitQueuedMedia.mockResolvedValue(
      'https://fal.example.com/video.mp4',
    );
    const params = buildParams({ model: MODEL_KEYS.FAL_KLING_VIDEO_V3_PRO });

    await expect(service.dispatch(params)).resolves.toEqual({
      completion: 'polling',
      externalId: 'https://fal.example.com/video.mp4',
      provider: 'fal',
    });

    expect(falService.submitQueuedMedia).toHaveBeenCalledWith(
      MODEL_KEYS.FAL_KLING_VIDEO_V3_PRO,
      {
        duration: 8,
        image_url: 'https://cdn.example.com/reference.png',
        prompt: 'A cinematic sunrise',
      },
      undefined,
      undefined,
    );
    expect(klingAIService.queueGenerateTextToVideo).not.toHaveBeenCalled();
    expect(replicateService.generateTextToVideo).not.toHaveBeenCalled();
  });

  it('forwards a resolved BYOK apiKeyOverride to the Fal dispatch call (#5294)', async () => {
    falService.submitQueuedMedia.mockResolvedValue(
      'https://fal.example.com/video.mp4',
    );
    const params = buildParams({
      apiKeyOverride: 'org-fal-key',
      model: MODEL_KEYS.FAL_KLING_VIDEO_V3_PRO,
    });

    await service.dispatch(params);

    expect(falService.submitQueuedMedia).toHaveBeenCalledWith(
      MODEL_KEYS.FAL_KLING_VIDEO_V3_PRO,
      expect.anything(),
      'org-fal-key',
      undefined,
    );
  });

  it('omits absent optional FAL inputs', async () => {
    falService.submitQueuedMedia.mockResolvedValue('fal-job');

    await service.dispatch(
      buildParams({
        duration: undefined,
        imageUrl: undefined,
        model: MODEL_KEYS.FAL_PIXVERSE_V6,
      }),
    );

    expect(falService.submitQueuedMedia).toHaveBeenCalledWith(
      MODEL_KEYS.FAL_PIXVERSE_V6,
      {
        prompt: 'A cinematic sunrise',
      },
      undefined,
      undefined,
    );
  });

  it('routes a non-prefix Fal partner endpoint by provider identity', async () => {
    falService.submitQueuedMedia.mockResolvedValue(
      'https://fal.example.com/h3.mp4',
    );

    await service.dispatch(
      buildParams({
        model: 'fal/minimax/h3/text-to-video',
        modelEndpoint: 'minimax/h3/text-to-video',
        modelProvider: ModelProvider.FAL,
      }),
    );

    expect(falService.submitQueuedMedia).toHaveBeenCalledWith(
      'minimax/h3/text-to-video',
      expect.objectContaining({ prompt: 'A cinematic sunrise' }),
      undefined,
      undefined,
    );
    expect(replicateService.generateTextToVideo).not.toHaveBeenCalled();
  });

  it('keeps a colliding endpoint on Replicate when its provider is Replicate', async () => {
    replicateService.generateTextToVideo.mockResolvedValue('replicate-job');

    await service.dispatch(
      buildParams({
        model: 'minimax/h3/text-to-video',
        modelEndpoint: 'minimax/h3/text-to-video',
        modelProvider: ModelProvider.REPLICATE,
      }),
    );

    expect(replicateService.generateTextToVideo).toHaveBeenCalledWith(
      'minimax/h3/text-to-video',
      expect.any(Object),
      undefined,
      undefined,
    );
    expect(falService.submitQueuedMedia).not.toHaveBeenCalled();
  });

  it('uses Replicate as the fallback with the existing prompt parameters', async () => {
    replicateService.generateTextToVideo.mockResolvedValue('replicate-job');
    const params = buildParams({ model: 'replicate/video-model' });

    await expect(service.dispatch(params)).resolves.toEqual({
      completion: 'polling',
      externalId: 'replicate-job',
      provider: 'replicate',
    });

    expect(replicateService.generateTextToVideo).toHaveBeenCalledWith(
      'replicate/video-model',
      params.promptParams,
      undefined,
      undefined,
    );
    expect(falService.submitQueuedMedia).not.toHaveBeenCalled();
    expect(klingAIService.queueGenerateTextToVideo).not.toHaveBeenCalled();
  });

  it('forwards a resolved BYOK apiKeyOverride to the Replicate dispatch call (#5294)', async () => {
    replicateService.generateTextToVideo.mockResolvedValue('replicate-job');
    const params = buildParams({
      apiKeyOverride: 'org-replicate-key',
      model: 'replicate/video-model',
    });

    await service.dispatch(params);

    expect(replicateService.generateTextToVideo).toHaveBeenCalledWith(
      'replicate/video-model',
      params.promptParams,
      'org-replicate-key',
      undefined,
    );
  });

  it('routes Higgsfield DoP video to background polling', async () => {
    higgsFieldService.generateImageToVideo.mockResolvedValue({
      requestId: 'higgsfield-req-1',
    });
    higgsFieldService.waitForVideoCompletion.mockResolvedValue({
      videoUrl: 'https://higgsfield.example.com/video.mp4',
    });
    const params = buildParams({
      model: MODEL_KEYS.HIGGSFIELD_DOP_TURBO,
      organizationId: 'org-1',
    });

    await expect(service.dispatch(params)).resolves.toEqual({
      completion: 'polling',
      externalId: 'higgsfield-req-1',
      provider: 'higgsfield',
    });

    expect(higgsFieldService.generateImageToVideo).toHaveBeenCalledWith({
      onProviderSubmissionStarted: undefined,
      imageUrl: 'https://cdn.example.com/reference.png',
      modelKey: MODEL_KEYS.HIGGSFIELD_DOP_TURBO,
      organizationId: 'org-1',
      prompt: 'A cinematic sunrise',
    });
    expect(higgsFieldService.waitForVideoCompletion).not.toHaveBeenCalled();
    expect(falService.submitQueuedMedia).not.toHaveBeenCalled();
    expect(klingAIService.queueGenerateTextToVideo).not.toHaveBeenCalled();
    expect(replicateService.generateTextToVideo).not.toHaveBeenCalled();
  });

  it('sends the priced first frame, duration and spoken dialogue to direct HeyGen', async () => {
    heyGenService.submitModelVideo.mockResolvedValue('accepted');
    const prompt = 'She says "Bonjour" as the train arrives.';
    await service.dispatch(
      buildParams({
        isRoutedOffer: true,
        model: MODEL_KEYS.HEYGEN_VIDEO,
        modelProvider: ModelProvider.HEYGEN,
        promptParams: {
          prompt,
          image: 'https://example.org/first.jpg',
          duration: 10,
          resolution: '1080p',
          seed: 0,
        },
      }),
    );
    expect(heyGenService.submitModelVideo).toHaveBeenCalledWith(
      expect.objectContaining({
        prompt,
        imageUrls: ['https://example.org/first.jpg'],
        duration: 10,
        resolution: '1080p',
        seed: 0,
      }),
    );
  });

  it('routes HeyGen Video through HeyGen and not Replicate', async () => {
    heyGenService.submitModelVideo.mockResolvedValue(
      'https://heygen.example.com/video.mp4',
    );
    const params = buildParams({
      model: MODEL_KEYS.HEYGEN_VIDEO,
      modelProvider: ModelProvider.REPLICATE,
    });

    await expect(service.dispatch(params)).resolves.toEqual({
      completion: 'polling',
      externalId: 'https://heygen.example.com/video.mp4',
      provider: 'heygen',
    });
    expect(heyGenService.submitModelVideo).toHaveBeenCalled();
    expect(replicateService.generateTextToVideo).not.toHaveBeenCalled();
    expect(falService.submitQueuedMedia).not.toHaveBeenCalled();
  });
});
