import { AgentMediaTransformService } from '@api/services/agent-orchestrator/tools/agent-media-transform.service';
import { MEDIA_TRANSFORM_OPERATIONS } from '@genfeedai/actions';
import { IngredientCategory } from '@genfeedai/contracts';
import { BadRequestException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';

const context = {
  brandId: 'brand-1',
  organizationId: 'organization-1',
  userId: 'user-1',
};

const success = (data: Record<string, unknown> = {}) => ({
  creditsUsed: 0,
  data,
  success: true,
});

function createService() {
  const assetGeneration = {
    editImage: vi.fn().mockResolvedValue(success({ id: 'edited-1' })),
    reframeImage: vi.fn().mockResolvedValue(success({ id: 'reframed-1' })),
    // Mirrors AgentMediaAssetGenerationService.resolveMediaBrandContext: an
    // explicit brandId, then the thread brand, and a rejection when neither
    // exists (the first organization brand is never picked implicitly).
    resolveMediaBrandContext: vi.fn(
      async (params: Record<string, unknown>, ctx: { brandId?: string }) => {
        const brandId =
          typeof params.brandId === 'string' && params.brandId.trim()
            ? params.brandId.trim()
            : ctx.brandId;
        if (!brandId) {
          return {
            error: {
              creditsUsed: 0,
              error:
                'Select a brand before generating. Pass brandId from get_brands; the first organization brand is not used automatically.',
              success: false,
            },
          };
        }
        return { context: { ...ctx, brandId } };
      },
    ),
    upscaleImage: vi.fn().mockResolvedValue(success({ id: 'upscaled-1' })),
  };
  const upscaleGateway = {
    quoteVideoUpscale: vi
      .fn()
      .mockResolvedValue({ credits: 54, model: 'topazlabs/video-upscale' }),
    upscaleVideo: vi.fn().mockResolvedValue({
      data: { attributes: { status: 'processing' }, id: 'upscaled-video-1' },
    }),
  };
  const translationGateway = {
    translateVideo: vi.fn().mockResolvedValue({
      data: [
        {
          attributes: { language: 'de', status: 'processing' },
          id: 'dubbed-de',
        },
        {
          attributes: { language: 'fr', status: 'processing' },
          id: 'dubbed-fr',
        },
      ],
      unconfirmedIds: [],
    }),
  };
  const gateway = {
    mergeVideos: vi.fn().mockResolvedValue({
      data: { attributes: { status: 'processing' }, id: 'merged-1' },
    }),
  };
  const service = new AgentMediaTransformService(
    assetGeneration as never,
    gateway as never,
    {} as never,
    upscaleGateway as never,
    {} as never,
    translationGateway as never,
  );
  return {
    assetGeneration,
    gateway,
    service,
    translationGateway,
    upscaleGateway,
  };
}

function expectNoWork(
  owners: ReturnType<typeof createService>['assetGeneration'] &
    ReturnType<typeof createService>['gateway'] &
    ReturnType<typeof createService>['upscaleGateway'],
) {
  for (const method of Object.values(owners)) {
    expect(method).not.toHaveBeenCalled();
  }
}

describe('AgentMediaTransformService operation routing', () => {
  it('routes edit to image editing without the operation key and tags an image result', async () => {
    const { assetGeneration, service } = createService();

    const result = await service.transformMedia(
      { imageId: 'source-1', operation: 'edit', prompt: 'Change the sign' },
      context,
    );

    expect(assetGeneration.editImage).toHaveBeenCalledWith(
      { imageId: 'source-1', prompt: 'Change the sign' },
      context,
    );
    expect(result).toMatchObject({
      data: { id: 'edited-1', kind: 'image' },
      success: true,
    });
  });

  it('routes reframe and tags an image result', async () => {
    const { assetGeneration, service } = createService();

    const result = await service.transformMedia(
      { aspectRatio: '9:16', imageId: 'source-1', operation: 'reframe' },
      context,
    );

    expect(assetGeneration.reframeImage).toHaveBeenCalledWith(
      { aspectRatio: '9:16', imageId: 'source-1' },
      context,
    );
    expect(result.data).toMatchObject({ id: 'reframed-1', kind: 'image' });
  });

  it('routes upscale by image URL and tags an image result', async () => {
    const { assetGeneration, service } = createService();

    const result = await service.transformMedia(
      { imageUrl: 'https://cdn.example.com/a.png', operation: 'upscale' },
      context,
    );

    expect(assetGeneration.upscaleImage).toHaveBeenCalledWith(
      { imageUrl: 'https://cdn.example.com/a.png' },
      context,
    );
    expect(result.data).toMatchObject({ id: 'upscaled-1', kind: 'image' });
  });

  it('does not tag a failed result', async () => {
    const { assetGeneration, service } = createService();
    assetGeneration.editImage.mockResolvedValue({
      creditsUsed: 0,
      error: 'Image editing failed',
      success: false,
    });

    const result = await service.transformMedia(
      { imageId: 'source-1', operation: 'edit', prompt: 'x' },
      context,
    );

    expect(result).toEqual({
      creditsUsed: 0,
      error: 'Image editing failed',
      success: false,
    });
  });

  it.each([
    ['a missing operation', {}],
    ['an unknown operation', { operation: 'crop' }],
    ['a legacy tool name as the operation', { operation: 'edit_image' }],
  ])('rejects %s', async (_label, params) => {
    const { assetGeneration, gateway, service, upscaleGateway } =
      createService();

    const result = await service.transformMedia(params, context);

    expect(result).toEqual({
      creditsUsed: 0,
      error: `operation must be one of: ${MEDIA_TRANSFORM_OPERATIONS.join(', ')}`,
      success: false,
    });
    expectNoWork({ ...assetGeneration, ...gateway, ...upscaleGateway });
  });
});

describe('AgentMediaTransformService inapplicable parameters', () => {
  it.each([
    [
      'merge fields on edit',
      { imageId: 'i', ids: ['a', 'b'], operation: 'edit', prompt: 'p' },
      'ids does not apply to operation edit',
    ],
    [
      'a prompt on reframe',
      { imageId: 'i', operation: 'reframe', prompt: 'p' },
      'prompt does not apply to operation reframe',
    ],
    [
      'imageId on upscale',
      { imageId: 'i', imageUrl: 'https://x.test/a.png', operation: 'upscale' },
      'imageId does not apply to operation upscale',
    ],
    [
      'image fields on merge',
      { ids: ['a', 'b'], imageId: 'i', operation: 'merge', prompt: 'p' },
      'imageId, prompt do not apply to operation merge',
    ],
  ])('rejects %s', async (_label, params, message) => {
    const { assetGeneration, gateway, service, upscaleGateway } =
      createService();

    const result = await service.transformMedia(params, context);

    expect(result).toEqual({ creditsUsed: 0, error: message, success: false });
    expectNoWork({ ...assetGeneration, ...gateway, ...upscaleGateway });
  });

  it('ignores null and undefined values for inapplicable fields', async () => {
    const { assetGeneration, service } = createService();

    const result = await service.transformMedia(
      {
        ids: undefined,
        imageId: 'source-1',
        operation: 'edit',
        prompt: 'x',
        transition: null,
      },
      context,
    );

    expect(result.success).toBe(true);
    expect(assetGeneration.editImage).toHaveBeenCalledOnce();
  });
});

describe('AgentMediaTransformService required fields', () => {
  it.each([
    [
      'reframe without imageId',
      { operation: 'reframe' },
      'imageId is required for operation reframe',
    ],
    [
      'reframe with an unsupported ratio',
      { aspectRatio: '21:9', imageId: 'i', operation: 'reframe' },
      'aspectRatio must be one of: 1:1, 16:9, 9:16, 4:3, 3:4 for operation reframe',
    ],
    [
      'upscale without a source',
      { operation: 'upscale' },
      'Give exactly one of imageUrl or videoId for operation upscale',
    ],
    [
      'upscale with both an image and a video',
      { imageUrl: 'https://x.test/a.png', operation: 'upscale', videoId: 'v' },
      'Give exactly one of imageUrl or videoId for operation upscale',
    ],
    [
      'an image upscale with video options',
      {
        imageUrl: 'https://x.test/a.png',
        operation: 'upscale',
        targetFps: 30,
        targetResolution: '1080p',
      },
      'targetFps, targetResolution apply only to operation upscale with videoId',
    ],
    [
      'upscale_quote without videoId',
      { operation: 'upscale_quote' },
      'videoId is required for operation upscale_quote',
    ],
    [
      'merge with one clip',
      { ids: ['only'], operation: 'merge' },
      'ids must list at least two video ids',
    ],
    [
      'merge with a blank clip id',
      { ids: ['a', ' '], operation: 'merge' },
      'ids must list at least two video ids',
    ],
  ])('rejects %s', async (_label, params, message) => {
    const { assetGeneration, gateway, service, upscaleGateway } =
      createService();

    const result = await service.transformMedia(params, context);

    expect(result).toEqual({ creditsUsed: 0, error: message, success: false });
    expectNoWork({ ...assetGeneration, ...gateway, ...upscaleGateway });
  });
});

describe('AgentMediaTransformService video upscale', () => {
  it('upscales a Library video through the upscale gateway and tags a video result', async () => {
    const { assetGeneration, service, upscaleGateway } = createService();

    const result = await service.transformMedia(
      {
        model: 'topazlabs/video-upscale',
        operation: 'upscale',
        targetFps: 30,
        targetResolution: '1080p',
        videoId: 'video-1',
      },
      context,
    );

    expect(upscaleGateway.upscaleVideo).toHaveBeenCalledWith({
      body: {
        model: 'topazlabs/video-upscale',
        targetFps: 30,
        targetResolution: '1080p',
      },
      principal: {
        brandId: 'brand-1',
        organizationId: 'organization-1',
        userId: 'user-1',
      },
      resourceId: 'video-1',
    });
    expect(assetGeneration.upscaleImage).not.toHaveBeenCalled();
    expect(result.data).toMatchObject({
      id: 'upscaled-video-1',
      kind: 'video',
      sourceVideoId: 'video-1',
      status: 'processing',
    });
  });

  it('quotes a video upscale with the defaults and renders nothing', async () => {
    const { service, upscaleGateway } = createService();

    const result = await service.transformMedia(
      { operation: 'upscale_quote', videoId: 'video-1' },
      context,
    );

    expect(upscaleGateway.upscaleVideo).not.toHaveBeenCalled();
    expect(result).toEqual({
      creditsUsed: 0,
      data: {
        credits: 54,
        model: 'topazlabs/video-upscale',
        sourceVideoId: 'video-1',
        targetFps: 30,
        targetResolution: '1080p',
      },
      success: true,
    });
  });

  it('keeps the brand limit of the calling API key on upscales, quotes and merges', async () => {
    const { gateway, service, upscaleGateway } = createService();
    const limited = {
      ...context,
      apiKeyContext: { allowedBrandIds: ['brand-2'] },
    } as typeof context;

    await service.transformMedia(
      { operation: 'upscale', videoId: 'video-1' },
      limited,
    );
    await service.transformMedia(
      { operation: 'upscale_quote', videoId: 'video-1' },
      limited,
    );
    await service.transformMedia(
      { ids: ['clip-1', 'clip-2'], operation: 'merge' },
      limited,
    );

    const limit = { allowedBrandIds: ['brand-2'] };
    expect(
      upscaleGateway.upscaleVideo.mock.calls[0]?.[0].principal,
    ).toMatchObject(limit);
    expect(upscaleGateway.quoteVideoUpscale.mock.calls[0]?.[0]).toMatchObject(
      limit,
    );
    expect(gateway.mergeVideos.mock.calls[0]?.[0].principal).toMatchObject(
      limit,
    );
  });

  it('rejects image fields on a quote before pricing anything', async () => {
    const { service, upscaleGateway } = createService();

    const result = await service.transformMedia(
      {
        imageUrl: 'https://x.test/a.png',
        operation: 'upscale_quote',
        videoId: 'v',
      },
      context,
    );

    expect(result).toEqual({
      creditsUsed: 0,
      error: 'imageUrl does not apply to operation upscale_quote',
      success: false,
    });
    expect(upscaleGateway.quoteVideoUpscale).not.toHaveBeenCalled();
  });
});

describe('AgentMediaTransformService translate', () => {
  const call = {
    languages: ['de', 'fr'],
    operation: 'translate',
    videoId: 'video-1',
  };

  it('dubs the video as the calling user and returns one video per language', async () => {
    const { service, translationGateway } = createService();

    const result = await service.transformMedia(call, context);

    expect(translationGateway.translateVideo).toHaveBeenCalledWith({
      body: { languages: ['de', 'fr'] },
      principal: context,
      resourceId: 'video-1',
    });
    expect(result).toMatchObject({
      data: {
        id: 'dubbed-de',
        kind: 'video',
        notStarted: [],
        sourceVideoId: 'video-1',
        status: 'processing',
        videos: [
          { id: 'dubbed-de', language: 'de' },
          { id: 'dubbed-fr', language: 'fr' },
        ],
      },
      isBillingDelegated: true,
      nextActions: [{ assetId: 'dubbed-de' }, { assetId: 'dubbed-fr' }],
      success: true,
    });
  });

  it('names the languages that did not start', async () => {
    const { service, translationGateway } = createService();
    translationGateway.translateVideo.mockResolvedValue({
      data: [{ attributes: { language: 'fr' }, id: 'dubbed-fr' }],
      unconfirmedIds: [],
    });

    const result = await service.transformMedia(call, context);

    expect(result.data).toMatchObject({
      id: 'dubbed-fr',
      notStarted: ['de'],
      unconfirmed: [],
    });
  });

  it('says which video the provider did not confirm, so nobody pays for it twice', async () => {
    const { service, translationGateway } = createService();
    translationGateway.translateVideo.mockResolvedValue({
      data: [
        { attributes: { language: 'de' }, id: 'dubbed-de' },
        { attributes: { language: 'fr' }, id: 'dubbed-fr' },
      ],
      unconfirmedIds: ['dubbed-de'],
    });

    const result = await service.transformMedia(call, context);

    expect(result).toMatchObject({
      data: { notStarted: [], unconfirmed: ['dubbed-de'] },
      nextActions: [
        {
          description: expect.stringContaining('do not start it again'),
          title: 'Video translation unconfirmed',
        },
        { title: 'Video translation started' },
      ],
      success: true,
    });
  });

  it('keeps the brand limit of the calling API key', async () => {
    const { service, translationGateway } = createService();

    await service.transformMedia(call, {
      ...context,
      apiKeyContext: { allowedBrandIds: ['brand-2'] },
    } as typeof context);

    expect(
      translationGateway.translateVideo.mock.calls[0]?.[0].principal,
    ).toMatchObject({ allowedBrandIds: ['brand-2'] });
  });

  it.each([
    ['no key limit', undefined, ['brand-1']],
    ['a key that covers the brand', ['brand-1', 'brand-2'], ['brand-1']],
    ['a key that does not cover the brand', ['brand-2'], []],
  ])(
    'keeps a thread on videos of its own brand with %s',
    async (_label, keyBrandIds, allowedBrandIds) => {
      const { service, translationGateway } = createService();

      await service.transformMedia(call, {
        ...context,
        ...(keyBrandIds
          ? { apiKeyContext: { allowedBrandIds: keyBrandIds } }
          : {}),
        validatedScope: { brandId: 'brand-1' },
      } as typeof context);

      expect(
        translationGateway.translateVideo.mock.calls[0]?.[0].principal,
      ).toMatchObject({ allowedBrandIds });
    },
  );

  it.each([
    [
      'no video',
      { languages: ['de'] },
      'videoId is required for operation translate',
    ],
    [
      'no languages',
      { videoId: 'video-1' },
      'languages must list at least one language code',
    ],
    [
      'an empty language list',
      { languages: [], videoId: 'video-1' },
      'languages must list at least one language code',
    ],
  ])('rejects %s before any paid work', async (_label, params, error) => {
    const { service, translationGateway } = createService();

    const result = await service.transformMedia(
      { ...params, operation: 'translate' },
      context,
    );

    expect(result).toMatchObject({ error, success: false });
    expect(translationGateway.translateVideo).not.toHaveBeenCalled();
  });

  it('passes the refusal on', async () => {
    const { service, translationGateway } = createService();
    translationGateway.translateVideo.mockRejectedValue(
      new BadRequestException('Only completed videos can be translated'),
    );

    const result = await service.transformMedia(call, context);

    expect(result).toMatchObject({
      error: 'Only completed videos can be translated',
      success: false,
    });
  });
});

describe('AgentMediaTransformService merge', () => {
  it('merges through the gateway as the calling user in their organization and brand', async () => {
    const { gateway, service } = createService();

    const result = await service.transformMedia(
      {
        ids: ['clip-1', 'clip-2'],
        isCaptionsEnabled: true,
        music: 'music-1',
        musicVolume: 40,
        operation: 'merge',
        transition: 'fade',
        transitionDuration: 0.5,
      },
      context,
    );

    expect(gateway.mergeVideos).toHaveBeenCalledWith({
      body: {
        category: IngredientCategory.VIDEO,
        ids: ['clip-1', 'clip-2'],
        isCaptionsEnabled: true,
        music: 'music-1',
        musicVolume: 40,
        transition: 'fade',
        transitionDuration: 0.5,
      },
      principal: {
        brandId: 'brand-1',
        organizationId: 'organization-1',
        userId: 'user-1',
      },
    });
    expect(result).toMatchObject({
      creditsUsed: 0,
      data: { id: 'merged-1', kind: 'video', status: 'processing' },
      success: true,
    });
    expect(result.isBillingDelegated).toBeUndefined();
    expect(result.nextActions?.[0]).toMatchObject({
      assetId: 'merged-1',
      assetKind: 'video',
      type: 'content_preview_card',
    });
  });

  it('merges under an explicit brandId when the call has no thread brand', async () => {
    const { gateway, service } = createService();

    await service.transformMedia(
      { brandId: 'brand-2', ids: ['clip-1', 'clip-2'], operation: 'merge' },
      { ...context, brandId: undefined },
    );

    expect(gateway.mergeVideos).toHaveBeenCalledWith({
      body: { category: IngredientCategory.VIDEO, ids: ['clip-1', 'clip-2'] },
      principal: {
        brandId: 'brand-2',
        organizationId: 'organization-1',
        userId: 'user-1',
      },
    });
  });

  it('rejects a merge that has neither an explicit nor a thread brand', async () => {
    const { gateway, service } = createService();

    const result = await service.transformMedia(
      { ids: ['clip-1', 'clip-2'], operation: 'merge' },
      { ...context, brandId: undefined },
    );

    expect(result).toMatchObject({
      creditsUsed: 0,
      error: expect.stringContaining('Select a brand'),
      success: false,
    });
    expect(gateway.mergeVideos).not.toHaveBeenCalled();
  });

  it.each([
    ['zoomEaseCurve', { zoomEaseCurve: 'easyinoutexpo' }],
    ['zoomConfigs', { zoomConfigs: [{ clip: 1 }] }],
  ])('rejects %s before any merge starts', async (_field, zoom) => {
    const { gateway, service } = createService();

    const result = await service.transformMedia(
      { ids: ['clip-1', 'clip-2'], operation: 'merge', ...zoom },
      context,
    );

    expect(result).toEqual({
      creditsUsed: 0,
      error: 'Zoom effects are not supported when merging videos',
      success: false,
    });
    expect(gateway.mergeVideos).not.toHaveBeenCalled();
  });

  it('rejects a transition ease curve instead of silently dropping it', async () => {
    const { gateway, service } = createService();

    const result = await service.transformMedia(
      {
        ids: ['clip-1', 'clip-2'],
        operation: 'merge',
        transition: 'fade',
        transitionEaseCurve: 'easyinoutsine',
      },
      context,
    );

    expect(result).toEqual({
      creditsUsed: 0,
      error: 'Transition ease curves are not supported when merging videos',
      success: false,
    });
    expect(gateway.mergeVideos).not.toHaveBeenCalled();
  });

  it('reports a merge that returns no output id', async () => {
    const { gateway, service } = createService();
    gateway.mergeVideos.mockResolvedValue({ data: null });

    const result = await service.transformMedia(
      { ids: ['clip-1', 'clip-2'], operation: 'merge' },
      context,
    );

    expect(result).toEqual({
      creditsUsed: 0,
      error: 'Video merge did not return an output id',
      success: false,
    });
  });

  it('turns a gateway rejection, such as DTO validation or a foreign clip, into a failed result', async () => {
    const { gateway, service } = createService();
    gateway.mergeVideos.mockRejectedValue(new Error('Video clip not found'));

    const result = await service.transformMedia(
      { ids: ['clip-1', 'clip-2'], operation: 'merge' },
      context,
    );

    expect(result).toEqual({
      creditsUsed: 0,
      error: 'Video clip not found',
      success: false,
    });
  });
});
