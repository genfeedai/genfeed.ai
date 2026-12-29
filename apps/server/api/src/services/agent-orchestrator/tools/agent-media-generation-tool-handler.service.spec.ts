import { PersistedVideoGenerationException } from '@api/helpers/exceptions/persisted-video-generation/persisted-video-generation.exception';
import { AgentGenerationScopeService } from '@api/services/agent-orchestrator/tools/agent-generation-scope.service';
import { AgentMediaAssetGenerationService } from '@api/services/agent-orchestrator/tools/agent-media-asset-generation.service';
import { resolveGenerationReferences } from '@api/services/agent-orchestrator/tools/agent-media-generation-references';
import { AgentMediaGenerationToolHandler } from '@api/services/agent-orchestrator/tools/agent-media-generation-tool-handler.service';
import { AgentMediaTextGenerationService } from '@api/services/agent-orchestrator/tools/agent-media-text-generation.service';
import { AgentMediaTransformService } from '@api/services/agent-orchestrator/tools/agent-media-transform.service';
import { AgentMediaTurboRunService } from '@api/services/agent-orchestrator/tools/agent-media-turbo-run.service';
import type { ToolExecutionContext } from '@api/services/agent-orchestrator/tools/agent-tool-executor.service';
import { AgentVideoPieceGateService } from '@api/services/agent-orchestrator/tools/agent-video-piece-gate.service';
import { AgentWritingModelService } from '@api/services/agent-orchestrator/tools/agent-writing-model.service';
import { testConversationModelChoice } from '@api/services/router/conversation-model-choice.fixture';
import { testMediaTaskModel } from '@api/services/router/media-task-model.fixture';
import { testTextTaskModel } from '@api/services/text-task-model/text-task-model.fixture';
import { getToolByName } from '@genfeedai/actions';
import { AgentGenerationMode, AiActionType } from '@genfeedai/contracts';
import { MODEL_KEYS } from '@genfeedai/contracts/constants';
import { SystemWorkflowDispatchClass } from '@genfeedai/contracts/queue';
import { HttpException, HttpStatus } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';

function createHandler(scope?: AgentGenerationScopeService) {
  const aiActionsService = {
    execute: vi.fn(),
  };
  const brandedContentActions = {
    generateSocial: vi.fn(),
  };
  const newslettersService = {
    generateDraft: vi.fn(),
  };
  const gateway = {
    generateArticle: vi.fn(),
    generateAvatarVideo: vi.fn(),
    generateImage: vi.fn(),
    editImage: vi.fn(),
    generateMusic: vi.fn(),
    generateVideo: vi.fn(),
    generateVoice: vi.fn(),
    mergeVideos: vi.fn(),
    reframeImage: vi.fn(),
    upscaleImage: vi.fn(),
  };
  const upscaleGateway = {
    quoteVideoUpscale: vi.fn(),
    upscaleVideo: vi.fn(),
  };
  const onboardingHandler = {
    checkOnboardingStatus: vi.fn().mockResolvedValue({ nextActions: [] }),
    completeJourneyMission: vi.fn().mockResolvedValue(undefined),
  };
  const brandsService = {
    // resolveGenerationBrand (#5219) re-validates every candidate brandId
    // against the organization, so resolve to the brand that was queried.
    findOne: vi.fn(async (query: { id?: string }) =>
      query.id ? { id: query.id } : null,
    ),
  };
  const logger = { error: vi.fn(), warn: vi.fn() };
  const assetGeneration = new AgentMediaAssetGenerationService(
    logger as never,
    { ingredientsEndpoint: 'https://cdn.example.com/ingredients' } as never,
    gateway as never,
    onboardingHandler as never,
    brandsService as never,
    testMediaTaskModel(),
    undefined,
    undefined,
    scope,
  );
  const handler = new AgentMediaGenerationToolHandler(
    new AgentMediaTextGenerationService(
      aiActionsService as never,
      brandedContentActions as never,
      newslettersService as never,
      gateway as never,
      brandsService as never,
      { findOne: vi.fn().mockResolvedValue(null) } as never,
      textGenerationCredits as never,
      {} as never,
      { getSocialGenerationContext: vi.fn().mockResolvedValue([]) } as never,
      {
        resolveBrandedSourceIds: vi
          .fn()
          .mockImplementation(
            async (
              _org: string,
              _brand: string,
              selection: { sourceIds?: string[] } | undefined,
            ) => selection?.sourceIds,
          ),
      } as never,
      { generate: vi.fn() } as never,
      {
        build: vi.fn().mockResolvedValue({
          model: null,
          reasonCode: 'no_brand_rules',
          status: 'none',
        }),
      } as never,
      new AgentWritingModelService(
        testConversationModelChoice(),
        testTextTaskModel(),
      ),
    ),
    assetGeneration,
    new AgentMediaTurboRunService(
      logger as never,
      {} as never,
      { findOne: vi.fn().mockResolvedValue(null) } as never,
      { queueTurboRun: vi.fn().mockResolvedValue('job-1') } as never,
    ),
    new AgentMediaTransformService(
      assetGeneration,
      gateway as never,
      {} as never,
      upscaleGateway as never,
      {} as never,
      {} as never,
    ),
    {
      refusal: vi.fn().mockResolvedValue(null),
      record: vi.fn().mockResolvedValue(undefined),
    } as never,
    { refusal: async () => null } as never,
    { isAvailable: async () => true } as never,
  );

  return {
    aiActionsService,
    brandedContentActions,
    brandsService,
    gateway,
    handler,
    newslettersService,
    onboardingHandler,
    upscaleGateway,
  };
}

const context = {
  brandId: 'brand-1',
  organizationId: 'organization-1',
  userId: 'user-1',
};

/** A completed receipt-backed social generation holding `posts`. */
function socialDraft(posts: string[], receiptState = 'ready') {
  return {
    hasNewDispatch: true,
    kind: 'completed',
    result: {
      maxCharacters: 280,
      platform: 'twitter',
      posts,
      receiptId: 'receipt-1',
      receiptState,
    },
  };
}

// Plain functions so suite-level mock resets cannot turn admission off.
const textGenerationCredits = {
  checkOrganizationCreditsAvailable: async () => true,
  deductCreditsFromOrganization: async () => undefined,
};

describe('FLUX generation source admission', () => {
  it('rejects combined character and explicit references exceeding ten without truncating', async () => {
    const result = await resolveGenerationReferences({
      ctx: context,
      modelKey: MODEL_KEYS.REPLICATE_BLACK_FOREST_LABS_FLUX_3_IMAGE,
      explicitReferences: Array.from({ length: 10 }, (_, i) => `image-${i}`),
      handles: ['character'],
      personasService: {
        resolveCharacterHandles: async () => ({
          characters: [
            { handle: 'character', ingredientIds: ['character-image'] },
          ],
          unresolvedHandles: [],
        }),
      },
    });
    expect(result.error).toMatchObject({ success: false, creditsUsed: 0 });
    expect(result.references).toEqual([]);
  });

  it('keeps all ten unique sources when a character duplicates an explicit reference', async () => {
    const references = Array.from({ length: 10 }, (_, i) => `image-${i}`);
    const result = await resolveGenerationReferences({
      ctx: context,
      modelKey: MODEL_KEYS.REPLICATE_BLACK_FOREST_LABS_FLUX_3_IMAGE,
      explicitReferences: references,
      handles: ['character'],
      personasService: {
        resolveCharacterHandles: async () => ({
          characters: [{ handle: 'character', ingredientIds: [references[0]] }],
          unresolvedHandles: [],
        }),
      },
    });
    expect(result.error).toBeUndefined();
    expect(result.references).toEqual(references);
  });

  it('trims extra character references instead of refusing, keeping explicit sources', async () => {
    const characterImages = Array.from({ length: 14 }, (_, i) => `anna-${i}`);
    const explicit = ['image-a', 'image-b', 'image-c'];
    const result = await resolveGenerationReferences({
      ctx: context,
      modelKey: MODEL_KEYS.REPLICATE_BLACK_FOREST_LABS_FLUX_3_IMAGE,
      explicitReferences: explicit,
      handles: ['anna'],
      personasService: {
        resolveCharacterHandles: async () => ({
          characters: [{ handle: 'anna', ingredientIds: characterImages }],
          unresolvedHandles: [],
        }),
      },
    });
    expect(result.error).toBeUndefined();
    expect(result.references).toEqual([
      ...characterImages.slice(0, 7),
      ...explicit,
    ]);
  });
});

describe('character references across handles', () => {
  const pictures = (name: string, count: number) =>
    Array.from({ length: count }, (_, index) => `${name}-${index}`);
  const personasService = (characters: Record<string, number>) => ({
    resolveCharacterHandles: async () => ({
      characters: Object.entries(characters).map(([handle, count]) => ({
        handle,
        ingredientIds: pictures(handle, count),
      })),
      unresolvedHandles: [],
    }),
  });

  it('never lets a character with many pictures push out the next one', async () => {
    const result = await resolveGenerationReferences({
      ctx: context,
      handles: ['anna', 'bob'],
      personasService: personasService({ anna: 14, bob: 2 }),
    });
    expect(result.references).toEqual([
      ...pictures('anna', 6),
      ...pictures('bob', 2),
    ]);
    expect(result.notices).toEqual([
      'The model takes 8 reference images here, so 6 of 14 pictures of @anna were sent.',
    ]);
  });

  it('says nothing when every picture fits', async () => {
    const result = await resolveGenerationReferences({
      ctx: context,
      handles: ['anna', 'bob'],
      personasService: personasService({ anna: 3, bob: 2 }),
    });
    expect(result.references).toEqual([
      ...pictures('anna', 3),
      ...pictures('bob', 2),
    ]);
    expect(result.notices).toEqual([]);
  });

  it('reports the caller images a one-image model has no room for', async () => {
    const result = await resolveGenerationReferences({
      ctx: context,
      explicitReferences: ['product'],
      handles: ['anna'],
      modelKey: MODEL_KEYS.REPLICATE_BLACK_FOREST_LABS_FLUX_KONTEXT_PRO,
      personasService: personasService({ anna: 2 }),
    });
    expect(result.references).toEqual(['anna-0']);
    expect(result.notices).toEqual([
      'The model takes 1 reference image here, so 1 of 2 pictures of @anna was sent.',
      'The model takes 1 reference image here, so 1 of your other reference images was not sent.',
    ]);
  });
});

describe('character pictures of a generated video', () => {
  function createService(
    savedModel: string | undefined,
    { pictureCount }: { pictureCount: number },
  ) {
    const generateVideo = vi.fn(async (_input: unknown) => ({
      id: 'video-1',
      status: 'processing',
    }));
    const service = new AgentMediaAssetGenerationService(
      { error: vi.fn(), warn: vi.fn() } as never,
      { ingredientsEndpoint: 'https://cdn.example.com/ingredients' } as never,
      { generateVideo } as never,
      {
        checkOnboardingStatus: async () => ({ nextActions: [] }),
        completeJourneyMission: async () => undefined,
      } as never,
      { findOne: async () => ({ id: context.brandId }) } as never,
      testMediaTaskModel({ 'image-to-video': savedModel, video: savedModel }),
      undefined,
      {
        resolveCharacterHandles: async () => ({
          characters: [
            {
              handle: 'anna',
              ingredientIds: Array.from(
                { length: pictureCount },
                (_, index) => `anna-${index}`,
              ),
            },
          ],
          unresolvedHandles: [],
        }),
      } as never,
    );
    return { generateVideo, service };
  }

  it('says which pictures the saved default model had no room for', async () => {
    const { generateVideo, service } = createService(
      MODEL_KEYS.REPLICATE_MINIMAX_HAILUO_2_3,
      { pictureCount: 3 },
    );

    const result = await service.generateVideo(
      { characterHandles: ['anna'], prompt: 'Anna waves' },
      context,
    );

    expect(result.success).toBe(true);
    expect(result.data?.notice).toBe(
      'The model takes 1 reference image here, so 1 of 3 pictures of @anna was sent.',
    );
    expect(JSON.stringify(generateVideo.mock.calls[0]?.[0])).toContain(
      'anna-0',
    );
    expect(JSON.stringify(generateVideo.mock.calls[0]?.[0])).not.toContain(
      'anna-1',
    );
  });

  it('adds no notice when every picture was sent', async () => {
    const { service } = createService(undefined, { pictureCount: 1 });

    const result = await service.generateVideo(
      { characterHandles: ['anna'], prompt: 'Anna waves' },
      context,
    );

    expect(result.success).toBe(true);
    expect(result.data).not.toHaveProperty('notice');
  });
});

describe('AgentMediaGenerationToolHandler ownership', () => {
  it('routes each public media tool to exactly one family owner (generate routes by type below)', async () => {
    const result = { creditsUsed: 0, success: true };
    const textGeneration = {
      aiAction: vi.fn().mockResolvedValue(result),
      generateContent: vi.fn().mockResolvedValue(result),
    };
    const assetGeneration = {
      generateAsIdentity: vi.fn().mockResolvedValue(result),
      generateImage: vi.fn().mockResolvedValue(result),
    };
    const turboRun = {
      generateTurboContent: vi.fn().mockResolvedValue(result),
    };
    const transformGeneration = {
      transformMedia: vi.fn().mockResolvedValue(result),
    };
    const handler = new AgentMediaGenerationToolHandler(
      textGeneration as never,
      assetGeneration as never,
      turboRun as never,
      transformGeneration as never,
      {
        refusal: vi.fn().mockResolvedValue(null),
        record: vi.fn().mockResolvedValue(undefined),
      } as never,
      { refusal: async () => null } as never,
      { isAvailable: async () => true } as never,
    );
    const params = { prompt: 'A launch visual' };

    await handler.aiAction(params, context);
    await handler.generateContent(params, context);
    await handler.generate({ ...params, type: 'image' }, context);
    await handler.transformMedia(params, context);
    await handler.generateAsIdentity(
      { ...params, text: 'Identity line' },
      context,
    );
    await handler.generateTurboContent(params, context);

    expect(textGeneration.aiAction).toHaveBeenCalledWith(params, context);
    expect(textGeneration.generateContent).toHaveBeenCalledWith(
      params,
      context,
    );
    expect(assetGeneration.generateImage).toHaveBeenCalledWith(params, context);
    expect(transformGeneration.transformMedia).toHaveBeenCalledWith(
      params,
      context,
    );
    expect(assetGeneration.generateAsIdentity).toHaveBeenCalledWith(
      { ...params, text: 'Identity line' },
      context,
    );
    expect(turboRun.generateTurboContent).toHaveBeenCalledWith(params, context);
    for (const owner of [
      textGeneration,
      assetGeneration,
      turboRun,
      transformGeneration,
    ]) {
      for (const method of Object.values(owner)) {
        expect(method).toHaveBeenCalledOnce();
      }
    }
  });
});

describe('AgentMediaGenerationToolHandler generateAsIdentity script', () => {
  function createIdentityHandler(
    script: Record<string, unknown> = {
      creditsUsed: 1,
      data: { content: '  A script in the brand voice.  ', type: 'script' },
      success: true,
    },
  ) {
    const textGeneration = {
      generateContent: vi.fn().mockResolvedValue(script),
    };
    const assetGeneration = {
      generateAsIdentity: vi
        .fn()
        .mockResolvedValue({ creditsUsed: 0, success: true }),
    };
    const handler = new AgentMediaGenerationToolHandler(
      textGeneration as never,
      assetGeneration as never,
      {} as never,
      {} as never,
      {
        refusal: vi.fn().mockResolvedValue(null),
        record: vi.fn().mockResolvedValue(undefined),
      } as never,
      { refusal: async () => null } as never,
      { isAvailable: async () => true } as never,
    );
    return { assetGeneration, handler, textGeneration };
  }

  it('makes a separate video after another clip, and still refuses a further clip', async () => {
    const context = {
      brandId: 'brand-1',
      organizationId: 'org-1',
      threadId: 'thread-1',
      userId: 'user-1',
    } as ToolExecutionContext;
    const generateVideo = vi
      .fn()
      .mockResolvedValue({ creditsUsed: 0, success: true });
    const counts = new Map<string, number>();
    const handler = new AgentMediaGenerationToolHandler(
      {} as never,
      { generateVideo } as never,
      {} as never,
      {} as never,
      new AgentVideoPieceGateService(
        {
          generateKey: (...parts: string[]) => parts.join(':'),
          get: async (key: string) => counts.get(key) ?? null,
          incrWithExpire: async (key: string) =>
            counts.set(key, (counts.get(key) ?? 0) + 1),
        } as never,
        { list: async () => [] } as never,
        { canStartWork: async () => true } as never,
        { warn: vi.fn() } as never,
      ),
      { refusal: async () => null } as never,
      { isAvailable: async () => true } as never,
    );
    const clip = { prompt: 'A dog runs on a beach', type: 'video' };

    expect(await handler.generate(clip, context)).toMatchObject({
      success: true,
    });
    expect(await handler.generate(clip, context)).toMatchObject({
      success: false,
    });
    expect(
      await handler.generate({ ...clip, isSeparateVideo: true }, context),
    ).toMatchObject({ success: true });
    expect(generateVideo).toHaveBeenCalledTimes(2);
  });

  it('rejects portrait motion without a compatible model before writing a script', async () => {
    const { handler, textGeneration, assetGeneration } =
      createIdentityHandler();
    const result = await handler.generateAsIdentity(
      {
        photoIngredientId: 'portrait',
        motion: { prompt: 'nod' },
        topic: 'Launch week',
      },
      context,
    );
    expect(result).toMatchObject({
      success: false,
      creditsUsed: 0,
      error: expect.stringContaining('Motion requires'),
    });
    expect(textGeneration.generateContent).not.toHaveBeenCalled();
    expect(assetGeneration.generateAsIdentity).not.toHaveBeenCalled();
  });

  it('keeps automatic engine selection for a trained look with motion', async () => {
    const { handler, assetGeneration } = createIdentityHandler();
    const params = { text: 'Welcome', motion: { prompt: 'nod' } };
    expect(await handler.generateAsIdentity(params, context)).toMatchObject({
      success: true,
    });
    expect(assetGeneration.generateAsIdentity).toHaveBeenCalledWith(
      params,
      context,
    );
  });

  it('speaks user-written text verbatim without writing a script', async () => {
    const { assetGeneration, handler, textGeneration } =
      createIdentityHandler();

    await handler.generateAsIdentity(
      { text: 'My own words', topic: 'ignored' },
      context,
    );

    expect(textGeneration.generateContent).not.toHaveBeenCalled();
    expect(assetGeneration.generateAsIdentity).toHaveBeenCalledWith(
      { text: 'My own words', topic: 'ignored' },
      context,
    );
  });

  it('writes the script from a topic through the script path, then speaks it', async () => {
    const { assetGeneration, handler, textGeneration } =
      createIdentityHandler();

    const result = await handler.generateAsIdentity(
      { platform: 'tiktok', topic: ' Launch week ' },
      context,
    );

    expect(textGeneration.generateContent).toHaveBeenCalledWith(
      { platform: 'tiktok', topic: 'Launch week', type: 'script' },
      context,
    );
    expect(assetGeneration.generateAsIdentity).toHaveBeenCalledWith(
      {
        platform: 'tiktok',
        text: 'A script in the brand voice.',
        topic: ' Launch week ',
      },
      context,
    );
    expect(result).toMatchObject({ creditsUsed: 1, success: true });
  });

  it('stops before the render when the script cannot be written', async () => {
    const failure = {
      creditsUsed: 0,
      error: 'Brand context is unavailable for this script. Please retry.',
      success: false,
    };
    const { assetGeneration, handler } = createIdentityHandler(failure);

    await expect(
      handler.generateAsIdentity({ topic: 'Launch week' }, context),
    ).resolves.toBe(failure);
    expect(assetGeneration.generateAsIdentity).not.toHaveBeenCalled();
  });

  it('does not render an empty script', async () => {
    const { assetGeneration, handler } = createIdentityHandler({
      creditsUsed: 1,
      data: { content: '   ', type: 'script' },
      success: true,
    });

    const result = await handler.generateAsIdentity(
      { topic: 'Launch week' },
      context,
    );

    expect(result).toMatchObject({ success: false });
    expect(assetGeneration.generateAsIdentity).not.toHaveBeenCalled();
  });

  it('asks for text or a topic when neither is given', async () => {
    const { assetGeneration, handler, textGeneration } =
      createIdentityHandler();

    await expect(
      handler.generateAsIdentity({}, context),
    ).resolves.toMatchObject({
      error: 'text or topic is required',
      success: false,
    });
    expect(textGeneration.generateContent).not.toHaveBeenCalled();
    expect(assetGeneration.generateAsIdentity).not.toHaveBeenCalled();
  });
});

describe('AgentMediaGenerationToolHandler avatar brand scope', () => {
  it('uses the selected portrait and saved narration without a script or synthesized voice', async () => {
    const { gateway, handler } = createHandler();
    gateway.generateAvatarVideo.mockResolvedValue({ data: { id: 'video-1' } });
    const options = {
      aspectRatio: '16:9',
      photoIngredientId: 'portrait',
      audioIngredientId: 'audio',
      model: 'heygen/heygen-avatar-6-turbo',
      motion: { expressiveness: 'less', prompt: 'Smile' },
    };
    const result = await handler.generate(
      { type: 'avatar', ...options },
      context,
    );
    expect(result).toMatchObject({
      success: true,
      data: { kind: 'video', id: 'video-1' },
    });
    expect(result.nextActions).toMatchObject([
      { description: expect.stringContaining('saved narration') },
    ]);
    expect(gateway.generateAvatarVideo.mock.calls[0][0].body).toEqual({
      ...options,
      useIdentity: true,
    });
  });

  it.each([
    { audioIngredientId: 'audio', voiceId: 'clone' },
    { audioIngredientId: 'audio', prompt: 'words' },
    { audioIngredientId: 'audio', isVerbatim: true },
    { photoIngredientId: ' ', prompt: 'words' },
    { photoIngredientId: null, prompt: 'words' },
    {
      model: 'heygen/avatar-v',
      photoIngredientId: 'portrait',
      prompt: 'words',
    },
    { model: 'unknown', prompt: 'words' },
    { motion: { expressiveness: 'high' }, prompt: 'words' },
    { motion: { prompt: 'nod' }, model: 'heygen/avatar-iv', prompt: 'words' },
    { aspectRatio: '4:5', prompt: 'words' },
  ])(
    'refuses invalid avatar inputs before script generation: %j',
    async (options) => {
      const { handler, gateway } = createHandler();
      expect(
        await handler.generate({ type: 'avatar', ...options }, context),
      ).toMatchObject({ success: false, creditsUsed: 0 });
      expect(gateway.generateAvatarVideo).not.toHaveBeenCalled();
    },
  );

  it('rejects a foreign brand before forwarding Library inputs', async () => {
    const scope = new AgentGenerationScopeService({
      findOneSelect: async ({ organizationId }: { organizationId: string }) =>
        organizationId === 'other-organization' ? { id: 'foreign' } : null,
    } as never);
    const { gateway, handler } = createHandler(scope);
    const result = await handler.generate(
      {
        type: 'avatar',
        brandId: 'foreign',
        audioIngredientId: 'audio',
        photoIngredientId: 'portrait',
      },
      { organizationId: 'organization-1', userId: 'user-1' },
    );
    expect(result).toMatchObject({ success: false, creditsUsed: 0 });
    expect(gateway.generateAvatarVideo).not.toHaveBeenCalled();
  });

  it('renders the identity of the brand the call names when the context has none', async () => {
    const { gateway, handler } = createHandler();
    gateway.generateAvatarVideo.mockResolvedValue({ data: { id: 'video-1' } });

    await handler.generate(
      {
        brandId: 'brand-2',
        photoIngredientId: 'portrait',
        voiceId: 'clone',
        isVerbatim: true,
        prompt: 'Hello there',
        type: 'avatar',
      },
      { organizationId: 'organization-1', userId: 'user-1' } as never,
    );

    expect(gateway.generateAvatarVideo).toHaveBeenCalledWith(
      expect.objectContaining({
        body: expect.objectContaining({
          photoIngredientId: 'portrait',
          clonedVoiceId: 'clone',
          text: 'Hello there',
          useIdentity: true,
        }),
        principal: {
          brandId: 'brand-2',
          organizationId: 'organization-1',
          userId: 'user-1',
        },
      }),
    );
  });

  it('stops without rendering when no brand can be resolved', async () => {
    const { gateway, handler } = createHandler();

    const result = await handler.generate(
      { isVerbatim: true, prompt: 'Hello there', type: 'avatar' },
      { organizationId: 'organization-1', userId: 'user-1' } as never,
    );

    expect(result.success).toBe(false);
    expect(gateway.generateAvatarVideo).not.toHaveBeenCalled();
  });
});

describe('AgentMediaGenerationToolHandler generate', () => {
  function createRoutingHandler({ isCodedMotionAvailable = true } = {}) {
    const result = { creditsUsed: 0, success: true };
    const assetGeneration = {
      generateAsIdentity: vi.fn().mockResolvedValue(result),
      generateImage: vi.fn().mockResolvedValue(result),
      generateMusic: vi.fn().mockResolvedValue(result),
      generateVideo: vi.fn().mockResolvedValue(result),
      generateVoice: vi.fn().mockResolvedValue(result),
    };
    const handler = new AgentMediaGenerationToolHandler(
      {} as never,
      assetGeneration as never,
      {} as never,
      {} as never,
      {
        refusal: vi.fn().mockResolvedValue(null),
        record: vi.fn().mockResolvedValue(undefined),
      } as never,
      { refusal: async () => null } as never,
      { isAvailable: async () => isCodedMotionAvailable } as never,
    );
    return { assetGeneration, handler, result };
  }

  function expectNoGeneration(
    assetGeneration: ReturnType<typeof createRoutingHandler>['assetGeneration'],
  ) {
    for (const method of Object.values(assetGeneration)) {
      expect(method).not.toHaveBeenCalled();
    }
  }

  it('routes type image to image generation without the type key', async () => {
    const { assetGeneration, handler, result } = createRoutingHandler();

    await expect(
      handler.generate(
        { aspectRatio: '1:1', prompt: 'A red apple', type: 'image' },
        context,
      ),
    ).resolves.toBe(result);

    expect(assetGeneration.generateImage).toHaveBeenCalledWith(
      { aspectRatio: '1:1', prompt: 'A red apple' },
      context,
    );
    expect(assetGeneration.generateVideo).not.toHaveBeenCalled();
  });

  it('routes type video to video generation', async () => {
    const { assetGeneration, handler } = createRoutingHandler();

    await handler.generate(
      { duration: 8, prompt: 'A coast at dawn', type: 'video' },
      context,
    );

    expect(assetGeneration.generateVideo).toHaveBeenCalledWith(
      { duration: 8, prompt: 'A coast at dawn' },
      context,
    );
    expect(assetGeneration.generateImage).not.toHaveBeenCalled();
  });

  it('maps an idempotencyKey to a stable organization-scoped sourceActionId, never to the type key', async () => {
    const { assetGeneration, handler } = createRoutingHandler();
    const params = {
      idempotencyKey: 'padel-clip-1',
      prompt: 'A coast at dawn',
      type: 'video',
    };

    await handler.generate(params, context);
    await handler.generate(params, context);
    await handler.generate(params, { ...context, organizationId: 'org-2' });

    const [first, second, other] = assetGeneration.generateVideo.mock.calls;
    expect(first[0]).toEqual({ prompt: 'A coast at dawn' });
    expect(first[1].sourceActionId).toMatch(/^idem:[0-9a-f]{40}$/);
    expect(second[1].sourceActionId).toBe(first[1].sourceActionId);
    expect(other[1].sourceActionId).not.toBe(first[1].sourceActionId);
  });

  it('declares idempotencyKey on the generate tool as an optional bounded string', () => {
    const tool = getToolByName('generate');

    expect(tool?.parameters.properties.idempotencyKey).toMatchObject({
      maxLength: 80,
      minLength: 1,
      type: 'string',
    });
    expect(tool?.parameters.required).not.toContain('idempotencyKey');
  });

  it('lets the Agent action id win over a caller idempotencyKey', async () => {
    const { assetGeneration, handler } = createRoutingHandler();

    await handler.generate(
      { idempotencyKey: 'k', prompt: 'A coast', type: 'image' },
      { ...context, sourceActionId: 'action-1' },
    );

    expect(assetGeneration.generateImage.mock.calls[0][1].sourceActionId).toBe(
      'action-1',
    );
  });

  it('sets no sourceActionId when no usable idempotencyKey is sent', async () => {
    const { assetGeneration, handler } = createRoutingHandler();

    await handler.generate(
      { idempotencyKey: '   ', prompt: 'A coast', type: 'video' },
      context,
    );
    await handler.generate(
      { idempotencyKey: 'x'.repeat(81), prompt: 'A coast', type: 'video' },
      context,
    );

    for (const call of assetGeneration.generateVideo.mock.calls) {
      expect(call[1].sourceActionId).toBeUndefined();
    }
  });

  it('rejects idempotencyKey on a voice call like any other field of another type', async () => {
    const { assetGeneration, handler } = createRoutingHandler();

    const result = await handler.generate(
      { idempotencyKey: 'k', prompt: 'Hello', type: 'voice' },
      context,
    );

    expect(result).toMatchObject({ success: false });
    expect(result.error).toContain('idempotencyKey');
    expectNoGeneration(assetGeneration);
  });

  it.each([
    'Create a five-second branded motion graphics video with simple shapes',
    'Render a kinetic typography title card',
    'An animated logo reveal for the launch',
  ])(
    'sends %s to the visual-code tools, not a provider video (#7680)',
    async (prompt) => {
      const { assetGeneration, handler } = createRoutingHandler();

      const result = await handler.generate({ prompt, type: 'video' }, context);

      expect(result).toMatchObject({ creditsUsed: 0, success: false });
      expect(result.error).toContain('quote_visual_code_generation');
      expect(assetGeneration.generateVideo).not.toHaveBeenCalled();
    },
  );

  it('says coded motion is unavailable, and runs no provider video, while the renderer is down', async () => {
    const { assetGeneration, handler } = createRoutingHandler({
      isCodedMotionAvailable: false,
    });

    const result = await handler.generate(
      { prompt: 'An animated logo reveal for the launch', type: 'video' },
      context,
    );

    expect(result).toMatchObject({ creditsUsed: 0, success: false });
    expect(result.error).toContain('not available here right now');
    expect(result.error).not.toContain('quote_visual_code_generation');
    expect(assetGeneration.generateVideo).not.toHaveBeenCalled();
  });

  it('still runs a motion prompt as a provider video when the person picked Video or confirmed the card', async () => {
    const { assetGeneration, handler } = createRoutingHandler();
    const prompt = 'A motion graphics style intro for my channel';

    await handler.generate(
      { prompt, type: 'video' },
      { ...context, generationMode: AgentGenerationMode.VIDEO },
    );
    await handler.generate(
      { prompt, type: 'video' },
      { ...context, confirmationOrigin: 'thread-ui-action' },
    );

    expect(assetGeneration.generateVideo).toHaveBeenCalledTimes(2);
  });

  it('maps the prompt to text for voice', async () => {
    const { assetGeneration, handler } = createRoutingHandler();

    await handler.generate(
      { prompt: 'Welcome to the show', type: 'voice', voiceId: 'voice-1' },
      context,
    );

    expect(assetGeneration.generateVoice).toHaveBeenCalledWith(
      { text: 'Welcome to the show', voiceId: 'voice-1' },
      context,
    );
  });

  it('speaks the prompt verbatim for an avatar when isVerbatim is set', async () => {
    const { assetGeneration, handler } = createRoutingHandler();

    await handler.generate(
      {
        aspectRatio: '9:16',
        isVerbatim: true,
        prompt: 'Hi, I am Vincent.',
        type: 'avatar',
        voiceId: 'voice-1',
      },
      context,
    );

    expect(assetGeneration.generateAsIdentity).toHaveBeenCalledWith(
      {
        aspectRatio: '9:16',
        text: 'Hi, I am Vincent.',
        voiceId: 'voice-1',
      },
      context,
    );
  });

  it('tags an avatar render as a video for cards and clients', async () => {
    const { assetGeneration, handler } = createRoutingHandler();
    assetGeneration.generateAsIdentity.mockResolvedValue({
      creditsUsed: 0,
      data: { id: 'video-1', status: 'processing' },
      success: true,
    });

    const output = await handler.generate(
      { isVerbatim: true, prompt: 'Hello', type: 'avatar' },
      context,
    );

    expect(output.data).toEqual({
      id: 'video-1',
      kind: 'video',
      status: 'processing',
    });
  });

  it('rejects an image-only field on an avatar call', async () => {
    const { assetGeneration, handler } = createRoutingHandler();

    const output = await handler.generate(
      { outputs: 2, prompt: 'Launch week', type: 'avatar' },
      context,
    );

    expect(output).toMatchObject({
      error: 'outputs does not apply to type avatar',
      success: false,
    });
    expectNoGeneration(assetGeneration);
  });

  it('maps the prompt to text for music so the runtime never sees undefined text', async () => {
    const { assetGeneration, handler } = createRoutingHandler();

    await handler.generate(
      { duration: 20, prompt: 'bright synthwave', type: 'music' },
      context,
    );

    expect(assetGeneration.generateMusic).toHaveBeenCalledWith(
      { duration: 20, text: 'bright synthwave' },
      context,
    );
  });

  it('trims the prompt before the voice and music mapping', async () => {
    const { assetGeneration, handler } = createRoutingHandler();

    await handler.generate({ prompt: '  hello  ', type: 'voice' }, context);

    expect(assetGeneration.generateVoice).toHaveBeenCalledWith(
      { text: 'hello' },
      context,
    );
  });

  it.each([
    ['image', { type: 'image', duration: 5, prompt: 'x' }, 'duration'],
    [
      'image',
      { audioUrl: 'https://a.test/a.mp3', prompt: 'x', type: 'image' },
      'audioUrl',
    ],
    ['video', { outputs: 2, prompt: 'x', type: 'video' }, 'outputs'],
    [
      'voice',
      { aspectRatio: '1:1', prompt: 'x', type: 'voice' },
      'aspectRatio',
    ],
    ['music', { prompt: 'x', type: 'music', voiceId: 'voice-1' }, 'voiceId'],
  ])(
    'rejects a parameter that does not apply to type %s',
    async (type, params, key) => {
      const { assetGeneration, handler } = createRoutingHandler();

      const result = await handler.generate(params, context);

      expect(result).toEqual({
        creditsUsed: 0,
        error: `${key} does not apply to type ${type}`,
        success: false,
      });
      expectNoGeneration(assetGeneration);
    },
  );

  it('lists every inapplicable parameter with plural wording', async () => {
    const { assetGeneration, handler } = createRoutingHandler();

    const result = await handler.generate(
      {
        audioUrl: 'https://a.test/a.mp3',
        duration: 5,
        prompt: 'x',
        type: 'image',
      },
      context,
    );

    expect(result.success).toBe(false);
    expect(result.error).toBe('audioUrl, duration do not apply to type image');
    expectNoGeneration(assetGeneration);
  });

  it('ignores null and undefined values for inapplicable parameters', async () => {
    const { assetGeneration, handler } = createRoutingHandler();

    await handler.generate(
      { duration: null, outputs: undefined, prompt: 'x', type: 'image' },
      context,
    );

    expect(assetGeneration.generateImage).toHaveBeenCalledOnce();
  });

  it.each([
    ['missing', {}],
    ['unknown', { type: 'hologram' }],
    ['non-string', { type: 3 }],
    ['legacy per-kind', { type: 'generate_image' }],
  ])('rejects a %s type', async (_label, extra) => {
    const { assetGeneration, handler } = createRoutingHandler();

    const result = await handler.generate({ prompt: 'x', ...extra }, context);

    expect(result).toEqual({
      creditsUsed: 0,
      error: 'type must be one of: image, video, voice, music, avatar',
      success: false,
    });
    expectNoGeneration(assetGeneration);
  });

  it.each([
    ['missing', {}],
    ['empty', { prompt: '' }],
    ['blank', { prompt: '   ' }],
    ['non-string', { prompt: 42 }],
  ])('rejects a %s prompt for every type', async (_label, extra) => {
    for (const type of ['image', 'video', 'voice', 'music']) {
      const { assetGeneration, handler } = createRoutingHandler();

      const result = await handler.generate({ type, ...extra }, context);

      expect(result).toEqual({
        creditsUsed: 0,
        error: 'prompt is required',
        success: false,
      });
      expectNoGeneration(assetGeneration);
    }
  });

  it('tags the result data with the generated kind for cards and clients', async () => {
    const { assetGeneration, handler } = createRoutingHandler();
    assetGeneration.generateMusic.mockResolvedValue({
      creditsUsed: 0,
      data: { id: 'music-1', status: 'generated' },
      success: true,
    });

    const output = await handler.generate(
      { prompt: 'bright synthwave', type: 'music' },
      context,
    );

    expect(output.data).toEqual({
      id: 'music-1',
      kind: 'music',
      status: 'generated',
    });
  });

  it('keeps a kind the runtime already set', async () => {
    const { assetGeneration, handler } = createRoutingHandler();
    assetGeneration.generateImage.mockResolvedValue({
      creditsUsed: 0,
      data: { id: 'image-1', kind: 'avatar' },
      success: true,
    });

    const output = await handler.generate(
      { prompt: 'A red apple', type: 'image' },
      context,
    );

    expect(output.data).toEqual({ id: 'image-1', kind: 'avatar' });
  });

  it('passes a music model through and rejects one for voice', async () => {
    const { assetGeneration, handler } = createRoutingHandler();

    await handler.generate(
      { model: 'music-model-1', prompt: 'calm piano', type: 'music' },
      context,
    );
    expect(assetGeneration.generateMusic).toHaveBeenCalledWith(
      { model: 'music-model-1', text: 'calm piano' },
      context,
    );

    const voice = await handler.generate(
      { model: 'voice-model-1', prompt: 'Hello', type: 'voice' },
      context,
    );
    expect(voice).toMatchObject({
      error: 'model does not apply to type voice',
      success: false,
    });
    expect(assetGeneration.generateVoice).not.toHaveBeenCalled();
  });
});

describe('AgentMediaGenerationToolHandler text previews', () => {
  it.each([
    ['adapt-platform', AiActionType.ADAPT_PLATFORM],
    ['add-hashtags', AiActionType.ADD_HASHTAGS],
    ['analytics-insight', AiActionType.ANALYTICS_INSIGHT],
    ['content-suggest', AiActionType.CONTENT_SUGGEST],
    ['enhance', AiActionType.ENHANCE_PROMPT],
    ['enhance-prompt', AiActionType.ENHANCE_PROMPT],
    ['expand', AiActionType.EXPAND],
    ['explain-metric', AiActionType.EXPLAIN_METRIC],
    ['grammar-check', AiActionType.GRAMMAR_CHECK],
    ['hashtags', AiActionType.ADD_HASHTAGS],
    ['hook-generator', AiActionType.HOOK_GENERATOR],
    ['rewrite', AiActionType.REWRITE],
    ['seo-optimize', AiActionType.SEO_OPTIMIZE],
    ['shorten', AiActionType.SHORTEN],
    ['suggest-keywords', AiActionType.SUGGEST_KEYWORDS],
    ['tone-adjust', AiActionType.TONE_ADJUST],
    ['unknown-action', AiActionType.ENHANCE_PROMPT],
  ])('maps %s to the preserved AI action', async (action, expectedAction) => {
    const { aiActionsService, handler } = createHandler();
    aiActionsService.execute.mockResolvedValue({
      result: 'Shorter copy',
      tokensUsed: 14,
    });

    const result = await handler.aiAction(
      { action, text: 'Long copy' },
      context,
    );

    expect(aiActionsService.execute).toHaveBeenCalledWith(
      'organization-1',
      expect.objectContaining({ action: expectedAction, content: 'Long copy' }),
      expect.anything(),
    );
    expect(result).toEqual({
      creditsUsed: 1,
      data: { result: 'Shorter copy', tokensUsed: 14 },
      success: true,
    });
  });

  it('translates into the requested language', async () => {
    const { aiActionsService, handler } = createHandler();
    aiActionsService.execute.mockResolvedValue({
      result: 'Copia larga',
      tokensUsed: 14,
    });

    const result = await handler.aiAction(
      { action: 'translate', language: 'Spanish', text: 'Long copy' },
      context,
    );

    expect(aiActionsService.execute).toHaveBeenCalledWith(
      'organization-1',
      {
        action: 'translate',
        content: 'Long copy',
        context: { language: 'Spanish' },
      },
      expect.anything(),
    );
    expect(result).toMatchObject({
      data: { result: 'Copia larga' },
      success: true,
    });
  });

  it('asks for the language instead of guessing one', async () => {
    const { aiActionsService, handler } = createHandler();

    const result = await handler.aiAction(
      { action: 'translate', text: 'Long copy' },
      context,
    );

    expect(aiActionsService.execute).not.toHaveBeenCalled();
    expect(result).toEqual({
      creditsUsed: 0,
      error: 'language is required to translate text.',
      success: false,
    });
  });

  it('emits a platform-aware output card for generated social content', async () => {
    const { brandedContentActions, handler } = createHandler();
    brandedContentActions.generateSocial.mockResolvedValue(
      socialDraft(['Shipping is a feature. Momentum is the moat. #ship']),
    );

    const result = await handler.generateContent(
      { platform: 'twitter', topic: 'shipping velocity', type: 'post' },
      context,
    );

    expect(result.nextActions?.[0]).toMatchObject({
      brandedReceipt: { id: 'receipt-1', state: 'ready' },
      contentFormat: 'social_post',
      platform: 'twitter',
      textContent: 'Shipping is a feature. Momentum is the moat. #ship',
      type: 'content_preview_card',
    });
    expect(result.data).toMatchObject({
      content: 'Shipping is a feature. Momentum is the moat. #ship',
      hashtags: ['ship'],
      receiptId: 'receipt-1',
      receiptState: 'ready',
    });
  });

  it('writes social drafts from the thread brand and the selected Knowledge through the seam', async () => {
    const { brandedContentActions, handler } = createHandler();
    brandedContentActions.generateSocial.mockResolvedValue(
      socialDraft(['Thursday is ship day.'], 'needs_review'),
    );

    const result = await handler.generateContent(
      { platform: 'twitter', topic: 'ship day', type: 'post' },
      {
        ...context,
        knowledgeSelection: { sourceIds: ['source-1'], spaceIds: ['space-1'] },
      },
    );

    expect(brandedContentActions.generateSocial).toHaveBeenCalledWith(
      expect.objectContaining({
        actor: { organizationId: 'organization-1', userId: 'user-1' },
        brandId: 'brand-1',
        isThread: false,
        knowledgeSourceIds: ['source-1'],
        knowledgeSpaceIds: ['space-1'],
        platform: 'twitter',
        topic: 'ship day',
        variants: 1,
      }),
    );
    expect(
      brandedContentActions.generateSocial.mock.calls[0][0].requestKey,
    ).toMatch(/^[0-9a-f-]{36}$/u);
    expect(result.nextActions?.[0]).toMatchObject({
      brandedReceipt: { id: 'receipt-1', state: 'needs_review' },
      type: 'content_preview_card',
    });
  });

  it('stops a Knowledge purpose selection with no visible matching sources', async () => {
    const { brandedContentActions, handler } = createHandler();

    const result = await handler.generateContent(
      { platform: 'twitter', topic: 'ship day', type: 'post' },
      {
        ...context,
        knowledgeSelection: { purposes: ['BRAND_TRUTH'] } as never,
      },
    );

    expect(result).toMatchObject({
      data: { code: 'knowledge_selection_empty' },
      success: false,
    });
    expect(brandedContentActions.generateSocial).not.toHaveBeenCalled();
  });

  it('requires a topic before any generation', async () => {
    const { brandedContentActions, handler } = createHandler();

    const result = await handler.generateContent(
      { platform: 'twitter', type: 'post' },
      context,
    );

    expect(result).toMatchObject({
      error: 'A topic is required to generate content.',
      success: false,
    });
    expect(brandedContentActions.generateSocial).not.toHaveBeenCalled();
  });

  it('reports a stopped generation with its receipt and charges nothing', async () => {
    const { brandedContentActions, handler } = createHandler();
    brandedContentActions.generateSocial.mockResolvedValue({
      code: 'blocked',
      kind: 'failed',
      message:
        'Your brand voice could not be applied (x). Nothing was written.',
      reasonCode: 'x',
      receiptId: 'receipt-9',
    });

    const result = await handler.generateContent(
      { platform: 'twitter', topic: 'ship day', type: 'post' },
      context,
    );

    expect(result).toEqual({
      creditsUsed: 0,
      data: { code: 'blocked', reasonCode: 'x', receiptId: 'receipt-9' },
      error: 'Your brand voice could not be applied (x). Nothing was written.',
      success: false,
    });
  });

  it('preserves generated thread segments as one structured preview', async () => {
    const { brandedContentActions, handler } = createHandler();
    brandedContentActions.generateSocial.mockResolvedValue(
      socialDraft([
        'The first post hooks the reader.',
        'The second post delivers the proof.',
        'The final post closes the loop.',
      ]),
    );

    const result = await handler.generateContent(
      { platform: 'twitter', topic: 'durable agents', type: 'thread' },
      context,
    );

    expect(brandedContentActions.generateSocial).toHaveBeenCalledWith(
      expect.objectContaining({ isThread: true }),
    );
    expect(result.nextActions?.[0]).toMatchObject({
      brandedReceipt: { id: 'receipt-1', state: 'ready' },
      contentFormat: 'thread',
      platform: 'twitter',
      textContent: 'The first post hooks the reader.',
      tweets: [
        'The first post hooks the reader.',
        'The second post delivers the proof.',
        'The final post closes the loop.',
      ],
      type: 'content_preview_card',
    });
  });

  it('generates a durable newsletter and emits reader metadata', async () => {
    const { handler, newslettersService } = createHandler();
    newslettersService.generateDraft.mockResolvedValue({
      content: '## Weekly signal\n\nThe important update.',
      id: 'newsletter-1',
      label: 'The founder briefing',
      summary: 'The useful parts in three minutes.',
    });

    const result = await handler.generateContent(
      { topic: 'AI content systems', type: 'newsletter' },
      context,
    );

    expect(newslettersService.generateDraft).toHaveBeenCalledWith(
      expect.objectContaining({ topic: 'AI content systems' }),
      {
        brandId: 'brand-1',
        organizationId: 'organization-1',
        userId: 'user-1',
      },
    );
    expect(result.nextActions?.[0]).toMatchObject({
      contentFormat: 'newsletter',
      platform: 'newsletter',
      preheader: 'The useful parts in three minutes.',
      subject: 'The founder briefing',
      textContent: '## Weekly signal\n\nThe important update.',
      type: 'content_preview_card',
    });
  });

  it('emits the generated article body as a text preview', async () => {
    const { gateway, handler } = createHandler();
    gateway.generateArticle.mockResolvedValue({
      data: {
        attributes: {
          content: '# Durable agents\n\nMake the output observable.',
          label: 'Durable agents',
        },
        id: 'article-1',
      },
    });

    const result = await handler.generateContent(
      { topic: 'agent architecture', type: 'article' },
      context,
    );

    expect(result.nextActions?.[0]).toMatchObject({
      contentFormat: 'article',
      textContent: '# Durable agents\n\nMake the output observable.',
      title: 'Durable agents',
      type: 'content_preview_card',
    });
  });

  it('generates standard articles through the generation gateway', async () => {
    const { gateway, handler } = createHandler();
    gateway.generateArticle.mockResolvedValue({ data: [] });

    await handler.generateContent(
      { topic: 'agent architecture', type: 'article' },
      context,
    );

    expect(gateway.generateArticle).toHaveBeenCalledWith({
      body: expect.objectContaining({
        count: 1,
        prompt: 'agent architecture',
        type: 'standard',
      }),
      principal: context,
    });
  });

  it('generates long-form X articles with the x-article generation type', async () => {
    const { gateway, handler } = createHandler();
    gateway.generateArticle.mockResolvedValue({ data: [] });

    await handler.generateContent(
      {
        targetWordCount: 3000,
        tone: 'analytical',
        topic: 'agent evaluation',
        type: 'x-article',
      },
      context,
    );

    expect(gateway.generateArticle).toHaveBeenCalledWith({
      body: expect.objectContaining({
        generateHeaderImage: true,
        prompt: 'agent evaluation',
        targetWordCount: 3000,
        tone: 'analytical',
        type: 'x-article',
      }),
      principal: context,
    });
  });

  it('reads the first resource when the route answers with a collection', async () => {
    const { gateway, handler } = createHandler();
    // `type: 'standard'` is serialized as a JSON:API collection, so the handler
    // has to unwrap `data[0]` rather than `data`.
    gateway.generateArticle.mockResolvedValue({
      data: [
        {
          attributes: {
            content: '# Durable agents\n\nMake the output observable.',
            label: 'Durable agents',
          },
          id: 'article-1',
        },
      ],
    });

    const result = await handler.generateContent(
      { topic: 'agent architecture', type: 'article' },
      context,
    );

    expect(result.nextActions?.[0]).toMatchObject({
      contentFormat: 'article',
      textContent: '# Durable agents\n\nMake the output observable.',
      title: 'Durable agents',
      type: 'content_preview_card',
    });
  });
});

describe('AgentMediaGenerationToolHandler saved article drafts', () => {
  it('persists the article through the generations endpoint and returns its id', async () => {
    const { gateway, handler } = createHandler();
    gateway.generateArticle.mockResolvedValue({
      data: [
        {
          attributes: {
            content: '# Durable agents',
            label: 'Durable agents',
            summary: 'Make the output observable.',
          },
          id: 'article-saved-1',
        },
      ],
    });

    const result = await handler.generateContent(
      { topic: 'agent architecture', type: 'article' },
      context,
    );

    expect(gateway.generateArticle).toHaveBeenCalledWith({
      body: expect.objectContaining({ count: 1, type: 'standard' }),
      principal: {
        brandId: context.brandId,
        organizationId: context.organizationId,
        userId: context.userId,
      },
    });
    expect(result).toMatchObject({
      creditsUsed: 0,
      data: {
        articleId: 'article-saved-1',
        content: '# Durable agents',
        title: 'Durable agents',
        type: 'standard',
      },
      isBillingDelegated: true,
      success: true,
    });
    expect(result.nextActions?.[0]).toMatchObject({
      ctas: [
        { href: '/publishing/posts/article-saved-1', label: 'Open article' },
      ],
    });
  });

  it('forwards keywords and tone, and folds audience and length into the prompt like create_article did', async () => {
    const { gateway, handler } = createHandler();
    gateway.generateArticle.mockResolvedValue({ data: [] });

    await handler.generateContent(
      {
        keywords: ['agents', 'evals'],
        length: 'long',
        targetAudience: 'platform engineers',
        tone: 'technical',
        topic: 'agent architecture',
        type: 'article',
      },
      context,
    );

    expect(gateway.generateArticle).toHaveBeenCalledWith({
      body: expect.objectContaining({
        keywords: ['agents', 'evals'],
        prompt:
          'agent architecture\n\nWrite it for this audience: platform engineers. Length: long.',
        tone: 'technical',
        type: 'standard',
      }),
      principal: context,
    });
  });

  it('keeps the article prompt within the 500 character endpoint limit', async () => {
    const { gateway, handler } = createHandler();
    gateway.generateArticle.mockResolvedValue({ data: [] });

    await handler.generateContent(
      { length: 'short', topic: 'a'.repeat(600), type: 'article' },
      context,
    );

    const body = gateway.generateArticle.mock.calls[0][0].body as {
      prompt: string;
    };
    expect(body.prompt).toHaveLength(500);
  });

  it('returns no article id when generation yields no resource', async () => {
    const { gateway, handler } = createHandler();
    gateway.generateArticle.mockResolvedValue({ data: [] });

    const result = await handler.generateContent(
      { topic: 'agent architecture', type: 'article' },
      context,
    );

    expect(result.data?.articleId).toBeUndefined();
    expect(result.nextActions).toEqual([]);
  });
});

describe('AgentMediaGenerationToolHandler social variations', () => {
  it('returns every LinkedIn variation when more than one is requested', async () => {
    const { brandedContentActions, handler } = createHandler();
    brandedContentActions.generateSocial.mockResolvedValue(
      socialDraft(['one #launch', 'two', 'three']),
    );

    const result = await handler.generateContent(
      {
        platform: 'linkedin',
        topic: 'a sales objection',
        type: 'post',
        variationsCount: 3,
      },
      context,
    );

    expect(brandedContentActions.generateSocial).toHaveBeenCalledWith(
      expect.objectContaining({
        brandId: context.brandId,
        platform: 'linkedin',
        variants: 3,
      }),
    );
    expect(result.data).toMatchObject({
      content: 'one #launch',
      variations: [
        { content: 'one #launch', hashtags: ['launch'] },
        { content: 'two' },
        { content: 'three' },
      ],
    });
  });

  it('defaults to one variation and leaves the single-result shape unchanged', async () => {
    const { brandedContentActions, handler } = createHandler();
    brandedContentActions.generateSocial.mockResolvedValue(
      socialDraft(['one']),
    );

    const result = await handler.generateContent(
      { platform: 'linkedin', topic: 'a sales objection', type: 'post' },
      context,
    );

    expect(brandedContentActions.generateSocial).toHaveBeenCalledWith(
      expect.objectContaining({ variants: 1 }),
    );
    expect(result.data).not.toHaveProperty('variations');
  });

  it.each([0, 6, 2.5, '3'])(
    'rejects variationsCount %s without generating',
    async (variationsCount) => {
      const { brandedContentActions, handler } = createHandler();

      const result = await handler.generateContent(
        { topic: 'a sales objection', type: 'post', variationsCount },
        context,
      );

      expect(result).toEqual({
        creditsUsed: 0,
        error: 'variationsCount must be an integer from 1 to 5',
        success: false,
      });
      expect(brandedContentActions.generateSocial).not.toHaveBeenCalled();
    },
  );
});

describe('AgentMediaGenerationToolHandler generateImage', () => {
  it('refuses image generation from an unscoped thread without an explicit brand', async () => {
    const { gateway, handler } = createHandler();

    const result = await handler.generate(
      { type: 'image', prompt: 'organization launch image' },
      { ...context, brandId: undefined },
    );

    expect(result).toMatchObject({
      success: false,
      error: expect.stringContaining('Select a brand before generating'),
    });
    expect(gateway.generateImage).not.toHaveBeenCalled();
  });

  it('accepts confirmed image generation without synchronously waiting for the provider', async () => {
    const { gateway, handler } = createHandler();
    gateway.generateImage.mockResolvedValue({
      data: { attributes: { status: 'PROCESSING' }, id: 'ingredient-queued' },
    });

    const result = await handler.generate(
      { type: 'image', prompt: 'logo for genfeed.ai' },
      context,
    );

    expect(gateway.generateImage).toHaveBeenCalledWith({
      body: expect.objectContaining({ waitForCompletion: false }),
      principal: context,
    });
    expect(result).toMatchObject({
      data: { id: 'ingredient-queued', status: 'processing' },
      success: true,
    });
    expect(result.nextActions?.[0]).toMatchObject({
      assetId: 'ingredient-queued',
      assetKind: 'image',
      status: 'processing',
      type: 'content_preview_card',
    });
  });

  it('runs the model an approval froze instead of routing the image again', async () => {
    const { gateway, handler } = createHandler();
    gateway.generateImage.mockResolvedValue({
      data: { attributes: { status: 'PROCESSING' }, id: 'ingredient-pinned' },
    });
    const approvedGenerationQuote = {
      billingMode: 'credits' as const,
      maximumCredits: 43,
      model: 'openai/gpt-image-2',
      pricingHash: 'hash',
      provider: 'replicate',
      quantities: {},
      unitCredits: 43,
    };

    await handler.generate(
      { type: 'image', prompt: 'logo for genfeed.ai' },
      { ...context, approvedGenerationQuote },
    );

    const { body } = gateway.generateImage.mock.calls[0][0];
    expect(body).toMatchObject({ model: 'openai/gpt-image-2' });
    expect(body).not.toHaveProperty('autoSelectModel');
  });

  it('runs an approved video at the resolution it was priced at', async () => {
    const { gateway, handler } = createHandler();
    gateway.generateVideo.mockResolvedValue({
      data: { attributes: { status: 'PROCESSING' }, id: 'ingredient-pinned' },
    });
    const approvedGenerationQuote = {
      billingMode: 'credits' as const,
      maximumCredits: 315,
      model: 'alibaba/wan-3',
      pricingHash: 'hash',
      provider: 'replicate',
      quantities: { selectors: { resolution: '720p' } },
      unitCredits: 315,
    };

    for (const resolution of [undefined, '1080p']) {
      await handler.generate(
        { type: 'video', prompt: 'A long walk', duration: 30, resolution },
        { ...context, approvedGenerationQuote },
      );
    }

    expect(
      gateway.generateVideo.mock.calls.map(([{ body }]) => [
        body.model,
        body.resolution,
      ]),
    ).toEqual([
      ['alibaba/wan-3', '720p'],
      ['alibaba/wan-3', '1080p'],
    ]);
  });

  it('does not claim success with a blank preview when generation errors', async () => {
    const { gateway, handler } = createHandler();
    gateway.generateImage.mockRejectedValue(
      new Error('Polling timed out after 180s'),
    );

    const result = await handler.generate(
      { type: 'image', prompt: 'logo for genfeed.ai' },
      context,
    );

    expect(result.success).toBe(false);
    expect(result.error).toContain('Polling timed out');
    expect(result.nextActions?.[0]).toMatchObject({
      title: 'Image not ready',
      type: 'completion_summary_card',
    });
    expect(result.nextActions?.[0]).not.toMatchObject({
      type: 'content_preview_card',
    });
  });

  it('does not claim success when the API returns no CDN URL', async () => {
    const { gateway, handler } = createHandler();
    gateway.generateImage.mockResolvedValue({
      data: { attributes: {}, id: 'ingredient-1' },
    });

    const result = await handler.generate(
      { type: 'image', prompt: 'logo for genfeed.ai' },
      context,
    );

    expect(result.success).toBe(false);
    expect(result.error).toMatch(/CDN URL|asset id/i);
  });

  it('does not expose a completed image result from outside the configured CDN', async () => {
    const { gateway, handler } = createHandler();
    gateway.generateImage.mockResolvedValue({
      data: {
        attributes: {
          cdnUrl: 'https://private-provider.example/output.png',
          s3Key: 'images/output.png',
          status: 'GENERATED',
        },
        id: 'ingredient-1',
      },
    });

    const result = await handler.generate(
      { type: 'image', prompt: 'logo for genfeed.ai' },
      context,
    );

    expect(result).toMatchObject({
      data: { id: 'ingredient-1', status: 'failed' },
      error: 'Image generation finished without a usable CDN URL.',
      nextActions: [
        expect.objectContaining({
          assetId: 'ingredient-1',
          primaryCta: {
            href: '/library/assets?type=image&asset=ingredient-1',
            label: 'View Library',
          },
        }),
      ],
      success: false,
    });
    expect(JSON.stringify(result)).not.toContain('private-provider.example');
    expect(JSON.stringify(result)).not.toContain(
      'https://cdn.example.com/images/output.png',
    );
  });

  it('recovers a configured CDN URL from s3Key when no explicit URL exists', async () => {
    const { gateway, handler } = createHandler();
    gateway.generateImage.mockResolvedValue({
      data: {
        attributes: {
          s3Key: 'images/output.png',
          status: 'GENERATED',
        },
        id: 'ingredient-1',
      },
    });

    const result = await handler.generate(
      { type: 'image', prompt: 'logo for genfeed.ai' },
      context,
    );

    expect(result).toMatchObject({
      data: {
        url: 'https://cdn.example.com/images/output.png',
      },
      success: true,
    });
    expect(result.nextActions?.[0]).toMatchObject({
      images: ['https://cdn.example.com/images/output.png'],
    });
  });

  it.each([
    ['a self-hosted local asset', '/local/ingredients/images/output.png'],
    [
      'a public S3 asset',
      'https://bucket.s3.eu-west-1.amazonaws.com/images/output.png',
    ],
  ])('accepts %s as a usable completed image result', async (_label, url) => {
    const { gateway, handler } = createHandler();
    gateway.generateImage.mockResolvedValue({
      data: {
        attributes: { cdnUrl: url, status: 'GENERATED' },
        id: 'ingredient-1',
      },
    });

    const result = await handler.generate(
      { type: 'image', prompt: 'logo for genfeed.ai' },
      context,
    );

    expect(result).toMatchObject({
      data: { id: 'ingredient-1', status: 'generated', url },
      success: true,
    });
    expect(result.nextActions?.[0]).toMatchObject({ images: [url] });
  });

  it('rejects a presigned S3 asset URL as a private generation result', async () => {
    const { gateway, handler } = createHandler();
    gateway.generateImage.mockResolvedValue({
      data: {
        attributes: {
          cdnUrl:
            'https://bucket.s3.eu-west-1.amazonaws.com/images/output.png?X-Amz-Credential=secret&X-Amz-Signature=secret',
          status: 'GENERATED',
        },
        id: 'ingredient-1',
      },
    });

    const result = await handler.generate(
      { type: 'image', prompt: 'logo for genfeed.ai' },
      context,
    );

    expect(result).toMatchObject({
      data: { id: 'ingredient-1', status: 'failed' },
      error: 'Image generation finished without a usable CDN URL.',
      success: false,
    });
    expect(JSON.stringify(result)).not.toContain('X-Amz-Credential');
  });

  it('forwards the thread scope brandId to POST /v1/images', async () => {
    const { gateway, handler } = createHandler();
    gateway.generateImage.mockResolvedValue({
      data: {
        attributes: {
          cdnUrl: 'https://cdn.example.com/logo.png',
        },
        id: 'ingredient-1',
      },
    });

    await handler.generate({ type: 'image', prompt: 'red apple' }, context);

    expect(gateway.generateImage).toHaveBeenCalledWith({
      body: expect.objectContaining({
        autoSelectModel: true,
        brandId: 'brand-1',
        text: expect.any(String),
      }),
      principal: context,
    });
  });

  it('forwards the requested output count to POST /v1/images', async () => {
    const { gateway, handler } = createHandler();
    gateway.generateImage.mockResolvedValue({
      data: {
        attributes: {
          cdnUrl: 'https://cdn.example.com/logo.png',
        },
        id: 'ingredient-1',
      },
    });

    await handler.generate(
      { type: 'image', outputs: 3, prompt: 'logo for genfeed.ai' },
      context,
    );

    expect(gateway.generateImage).toHaveBeenCalledWith({
      body: expect.objectContaining({
        outputs: 3,
        text: expect.any(String),
      }),
      principal: context,
    });
  });

  it('returns a content preview only when a CDN URL is present', async () => {
    const { gateway, handler, onboardingHandler } = createHandler();
    gateway.generateImage.mockResolvedValue({
      data: {
        attributes: {
          cdnUrl: 'https://cdn.example.com/logo.png',
        },
        id: 'ingredient-1',
      },
    });

    const result = await handler.generate(
      { type: 'image', prompt: 'logo for genfeed.ai' },
      context,
    );

    expect(result.success).toBe(true);
    expect(result.nextActions?.[0]).toMatchObject({
      images: ['https://cdn.example.com/logo.png'],
      title: 'Image generated',
      type: 'content_preview_card',
    });
    expect(onboardingHandler.completeJourneyMission).toHaveBeenCalled();
  });
});

describe('AgentMediaGenerationToolHandler generateVideo', () => {
  it('refuses video generation from an unscoped thread without an explicit brand', async () => {
    const { gateway, handler } = createHandler();

    const result = await handler.generate(
      { type: 'video', prompt: 'organization launch video' },
      { ...context, brandId: undefined },
    );

    expect(result).toMatchObject({
      success: false,
      error: expect.stringContaining('Select a brand before generating'),
    });
    expect(gateway.generateVideo).not.toHaveBeenCalled();
  });

  it('accepts confirmed video generation without synchronously waiting for the provider', async () => {
    const { gateway, handler } = createHandler();
    gateway.generateVideo.mockResolvedValue({
      data: { attributes: { status: 'processing' }, id: 'video-queued' },
    });

    const result = await handler.generate(
      { type: 'video', prompt: 'red apple' },
      context,
    );

    expect(gateway.generateVideo).toHaveBeenCalledWith({
      body: expect.objectContaining({ waitForCompletion: false }),
      principal: context,
    });
    expect(result.nextActions?.[0]).toMatchObject({
      assetId: 'video-queued',
      assetKind: 'video',
      status: 'processing',
    });
  });

  it('sends the idempotency key to the video endpoint as a sourceActionId', async () => {
    const { gateway, handler } = createHandler();
    gateway.generateVideo.mockResolvedValue({
      data: { attributes: { status: 'processing' }, id: 'video-queued' },
    });

    await handler.generate(
      { idempotencyKey: 'clip-1', prompt: 'red apple', type: 'video' },
      context,
    );

    const { body } = gateway.generateVideo.mock.calls[0][0];
    expect(body.sourceActionId).toMatch(/^idem:[0-9a-f]{40}$/);
    expect(body).not.toHaveProperty('idempotencyKey');
  });

  it('returns the job id when the endpoint fails after creating the job', async () => {
    const { gateway, handler } = createHandler();
    gateway.generateVideo.mockRejectedValue(
      PersistedVideoGenerationException.from(new Error('boom'), [
        'video-created',
      ]),
    );

    const result = await handler.generate(
      { type: 'video', prompt: 'red apple' },
      context,
    );

    expect(result.success).toBe(false);
    expect(result.data).toMatchObject({ id: 'video-created' });
    expect(result.error).toContain('video-created');
    expect(result.error).toContain('check_job');
    expect(result.nextActions?.[0]).toMatchObject({
      assetId: 'video-created',
      assetKind: 'video',
    });
  });

  it('reports a job the provider refused as failed, not as processing', async () => {
    const { gateway, handler } = createHandler();
    gateway.generateVideo.mockRejectedValue(
      PersistedVideoGenerationException.from(
        new Error('refused'),
        ['video-created'],
        true,
      ),
    );

    const result = await handler.generate(
      { type: 'video', prompt: 'red apple' },
      context,
    );

    expect(result.data).toMatchObject({
      id: 'video-created',
      status: 'failed',
    });
    expect(result.error).not.toContain('may still finish');
  });

  it('keeps the plain error when no job was created', async () => {
    const { gateway, handler } = createHandler();
    gateway.generateVideo.mockRejectedValue(
      new HttpException('Not enough credits', HttpStatus.PAYMENT_REQUIRED),
    );

    const result = await handler.generate(
      { type: 'video', prompt: 'red apple' },
      context,
    );

    expect(result.success).toBe(false);
    expect(result.data).not.toHaveProperty('id');
    expect(result.error).toBe('Not enough credits');
  });

  it('still returns the finished video when onboarding bookkeeping throws', async () => {
    const { gateway, handler, onboardingHandler } = createHandler();
    gateway.generateVideo.mockResolvedValue({
      data: {
        attributes: { status: 'generated' },
        id: 'video-done',
      },
    });
    onboardingHandler.completeJourneyMission.mockRejectedValueOnce(
      new Error('credit grant failed'),
    );

    const result = await handler.generate(
      { type: 'video', prompt: 'red apple' },
      context,
    );

    expect(result.data).toMatchObject({ id: 'video-done' });
    expect(result.nextActions?.[0]).toMatchObject({ assetId: 'video-done' });
  });

  it('flags the draft run of a video and leaves the full render unflagged (#7727)', async () => {
    const { gateway, handler } = createHandler();
    gateway.generateVideo.mockResolvedValue({
      data: { attributes: { status: 'processing' }, id: 'video-queued' },
    });

    await handler.generate(
      { duration: 4, isDraft: true, prompt: 'red apple', type: 'video' },
      context,
    );
    await handler.generate({ prompt: 'red apple', type: 'video' }, context);

    const [draft, full] = gateway.generateVideo.mock.calls.map(
      ([input]) => input.body,
    );
    expect(draft).toMatchObject({ duration: 4, isDraft: true });
    expect(full).not.toHaveProperty('isDraft');
  });

  it('rejects a draft flag on an image, which has no draft render (#7727)', async () => {
    const { gateway, handler } = createHandler();

    const result = await handler.generate(
      { isDraft: true, prompt: 'red apple', type: 'image' },
      context,
    );

    expect(result).toMatchObject({
      error: 'isDraft does not apply to type image',
      success: false,
    });
    expect(gateway.generateImage).not.toHaveBeenCalled();
  });

  it('does not claim success when video generation returns no asset id', async () => {
    const { gateway, handler } = createHandler();
    gateway.generateVideo.mockResolvedValue({
      data: { attributes: { status: 'processing' } },
    });

    const result = await handler.generate(
      { type: 'video', prompt: 'red apple' },
      context,
    );

    expect(result).toMatchObject({
      error: 'Video generation returned no asset id.',
      nextActions: [
        expect.objectContaining({
          title: 'Video not ready',
          type: 'completion_summary_card',
        }),
      ],
      success: false,
    });
  });

  it('turns video provider failures into a retryable agent result', async () => {
    const { gateway, handler } = createHandler();
    gateway.generateVideo.mockRejectedValue(new Error('Provider unavailable'));

    const result = await handler.generate(
      { type: 'video', prompt: 'red apple' },
      context,
    );

    expect(result).toMatchObject({
      error: 'Provider unavailable',
      nextActions: [
        expect.objectContaining({
          title: 'Video not ready',
          type: 'completion_summary_card',
        }),
      ],
      success: false,
    });
  });

  it('forwards the thread scope brandId to POST /v1/videos', async () => {
    const { gateway, handler } = createHandler();
    gateway.generateVideo.mockResolvedValue({
      data: {
        attributes: {
          cdnUrl: 'https://cdn.example.com/clip.mp4',
        },
        id: 'video-1',
      },
    });

    await handler.generate({ type: 'video', prompt: 'red apple' }, context);

    expect(gateway.generateVideo).toHaveBeenCalledWith({
      body: expect.objectContaining({
        autoSelectModel: true,
        brandId: 'brand-1',
        text: expect.any(String),
      }),
      principal: context,
    });
  });

  it('routes an Auto video on the balanced priority Studio uses', async () => {
    const { gateway, handler } = createHandler();
    gateway.generateVideo.mockResolvedValue({
      data: {
        attributes: { cdnUrl: 'https://cdn.example.com/clip.mp4' },
        id: 'video-1',
      },
    });
    const prioritizeFor = async (ctx: ToolExecutionContext) => {
      await handler.generate({ prompt: 'red apple', type: 'video' }, ctx);
      return gateway.generateVideo.mock.lastCall?.[0].body.prioritize;
    };

    // A saved account priority is QUALITY by default; chat no longer reads it.
    expect(
      await prioritizeFor({
        ...context,
        generationPriority: 'quality',
      } as ToolExecutionContext),
    ).toBe('balanced');
    expect(
      await prioritizeFor({ ...context, isBestQualityRequested: true }),
    ).toBe('quality');
    expect(
      await prioritizeFor({
        ...context,
        generationSettings: { aspectRatio: '16:9', prioritize: 'cost' },
      } as ToolExecutionContext),
    ).toBe('cost');
  });

  it('sends an explicit music model instead of auto-selecting one', async () => {
    const { gateway, handler } = createHandler();
    gateway.generateMusic.mockResolvedValue({
      data: { attributes: {}, id: 'music-2' },
    });

    await handler.generate(
      { model: 'music-model-1', prompt: 'calm piano', type: 'music' },
      context,
    );

    const body = gateway.generateMusic.mock.calls[0][0].body;
    expect(body).toMatchObject({ model: 'music-model-1', text: 'calm piano' });
    expect(body).not.toHaveProperty('autoSelectModel');
  });

  it('forwards model-native video controls shared by Agent and MCP', async () => {
    const { gateway, handler } = createHandler();
    gateway.generateVideo.mockResolvedValue({
      data: { attributes: { status: 'processing' }, id: 'video-queued' },
    });

    await handler.generate(
      {
        type: 'video',
        endFrame: 'end-frame-1',
        aspectRatio: '21:9',
        model: 'minimax/h3',
        prompt: 'Continue the movement',
        references: ['image-reference-1'],
        resolution: '2K',
        videoReferences: ['video-reference-1', 'video-reference-2'],
      },
      context,
    );

    expect(gateway.generateVideo).toHaveBeenCalledWith({
      body: expect.objectContaining({
        endFrame: 'end-frame-1',
        aspectRatio: '21:9',
        model: 'minimax/h3',
        references: ['image-reference-1'],
        resolution: '2K',
        videoReferences: ['video-reference-1', 'video-reference-2'],
      }),
      principal: context,
    });
  });

  it('passes an explicit edit source separately from identity and motion references', async () => {
    const { gateway, handler } = createHandler();
    gateway.generateVideo.mockResolvedValue({
      data: { attributes: { status: 'processing' }, id: 'edit-queued' },
    });
    await handler.generate(
      {
        type: 'video',
        sourceVideoId: 'source',
        model: 'kwaivgi/kling-v4-flash',
        prompt: 'Change the outfit',
        references: ['face', 'outfit'],
        videoReferences: ['motion'],
      },
      context,
    );
    expect(gateway.generateVideo).toHaveBeenCalledWith({
      body: expect.objectContaining({
        sourceVideoId: 'source',
        references: ['face', 'outfit'],
        referenceUse: 'identity',
        videoReferences: ['motion'],
      }),
      principal: context,
    });
  });

  it('marks references sent without an image as identity references, not a start frame', async () => {
    const { gateway, handler } = createHandler();
    gateway.generateVideo.mockResolvedValue({
      data: { attributes: { status: 'processing' }, id: 'video-queued' },
    });

    await handler.generate(
      {
        type: 'video',
        model: 'kwaivgi/kling-v4.0',
        prompt: 'The player returns a lob',
        references: ['character-sheet'],
      },
      context,
    );
    await handler.generate(
      {
        type: 'video',
        imageUrl: 'start-frame',
        model: 'kwaivgi/kling-v4.0',
        prompt: 'The player returns a lob',
        references: ['character-sheet'],
      },
      context,
    );

    const [identityCall, startFrameCall] = gateway.generateVideo.mock.calls;
    expect(identityCall[0].body).toMatchObject({
      referenceUse: 'identity',
      references: ['character-sheet'],
    });
    expect(startFrameCall[0].body).toMatchObject({
      references: ['start-frame', 'character-sheet'],
    });
    expect(startFrameCall[0].body).not.toHaveProperty('referenceUse');
  });

  it('preserves avatar provider payloads and attachment ownership', async () => {
    const { gateway, handler } = createHandler();
    gateway.generateVideo.mockResolvedValue({
      data: {
        attributes: { cdnUrl: 'https://cdn.example.com/avatar.mp4' },
        id: 'video-avatar-1',
      },
    });

    await handler.generate(
      {
        type: 'video',
        audioUrl: 'https://cdn.example.com/voice.mp3',
        prompt: 'Say hello',
      },
      { ...context, attachmentUrls: ['https://cdn.example.com/avatar.png'] },
    );

    expect(gateway.generateVideo).toHaveBeenCalledWith({
      body: expect.objectContaining({
        audioUrl: 'https://cdn.example.com/voice.mp3',
        brandId: 'brand-1',
        model: 'kwaivgi/kling-avatar-v2',
        references: ['https://cdn.example.com/avatar.png'],
      }),
      principal: context,
    });
  });
});

describe('AgentMediaGenerationToolHandler API key brand limit', () => {
  it('reaches the image gateway with the limit of the calling key', async () => {
    const { gateway, handler } = createHandler();
    gateway.reframeImage.mockResolvedValue({ data: { id: 'image-2' } });

    await handler.transformMedia(
      { aspectRatio: '9:16', imageId: 'image-1', operation: 'reframe' },
      { ...context, apiKeyContext: { allowedBrandIds: ['brand-2'] } } as never,
    );

    expect(gateway.reframeImage.mock.calls[0]?.[0].principal).toMatchObject({
      allowedBrandIds: ['brand-2'],
    });
  });
});

describe('AgentMediaGenerationToolHandler direct asset families', () => {
  it.each([
    {
      method: 'reframeImage' as const,
      invoke: (handler: AgentMediaGenerationToolHandler) =>
        handler.transformMedia(
          { aspectRatio: '9:16', imageId: 'image-1', operation: 'reframe' },
          context,
        ),
      response: {
        data: {
          attributes: { cdnUrl: 'https://cdn.example.com/reframed.png' },
          id: 'image-2',
        },
      },
      result: {
        data: { id: 'image-2', kind: 'image', sourceImageId: 'image-1' },
        preview: { images: ['https://cdn.example.com/reframed.png'] },
      },
    },
    {
      method: 'generateImage' as const,
      invoke: (handler: AgentMediaGenerationToolHandler) =>
        handler.transformMedia(
          {
            imageUrl: 'https://cdn.example.com/source.png',
            operation: 'upscale',
          },
          context,
        ),
      response: {
        data: {
          attributes: { cdnUrl: 'https://cdn.example.com/upscaled.png' },
          id: 'image-upscaled-1',
        },
      },
      result: {
        data: { id: 'image-upscaled-1', kind: 'image' },
        preview: {
          assetId: 'image-upscaled-1',
          assetKind: 'image',
          images: ['https://cdn.example.com/upscaled.png'],
        },
      },
    },
    {
      method: 'generateMusic' as const,
      invoke: (handler: AgentMediaGenerationToolHandler) =>
        handler.generate(
          { duration: 20, prompt: 'bright synthwave', type: 'music' },
          context,
        ),
      response: {
        data: {
          attributes: { cdnUrl: 'https://cdn.example.com/music.mp3' },
          id: 'music-1',
        },
      },
      result: {
        data: { id: 'music-1', kind: 'music' },
        preview: {
          assetId: 'music-1',
          assetKind: 'music',
          audio: ['https://cdn.example.com/music.mp3'],
        },
      },
    },
    {
      method: 'generateVoice' as const,
      invoke: (handler: AgentMediaGenerationToolHandler) =>
        handler.generate(
          { prompt: 'Voice line', type: 'voice', voiceId: 'voice-profile-1' },
          context,
        ),
      response: {
        data: {
          attributes: { audioUrl: 'https://cdn.example.com/voice.mp3' },
          id: 'voice-1',
        },
      },
      result: {
        data: { id: 'voice-1', kind: 'voice' },
        preview: { audio: ['https://cdn.example.com/voice.mp3'] },
      },
    },
    {
      method: 'generateAvatarVideo' as const,
      invoke: (handler: AgentMediaGenerationToolHandler) =>
        handler.generateAsIdentity({ text: 'Identity line' }, context),
      response: { data: { attributes: {}, id: 'identity-video-1' } },
      result: {
        data: { id: 'identity-video-1', status: 'processing' },
        preview: { title: 'Identity video generating' },
      },
    },
  ])(
    'preserves the $method payload/result contract',
    async ({ invoke, method, response, result }) => {
      const { gateway, handler } = createHandler();
      gateway[method].mockResolvedValue(response);

      const output = await invoke(handler);

      expect(gateway[method]).toHaveBeenCalledWith(
        expect.objectContaining({
          body: expect.any(Object),
          principal: context,
        }),
      );
      expect(output.success).toBe(true);
      expect(output.data).toMatchObject(result.data);
      expect(output.nextActions?.[0]).toMatchObject(result.preview);
    },
  );
});

describe('AgentMediaGenerationToolHandler generateTurboContent (#2696)', () => {
  function createTurboRunHandler() {
    const logger = { error: vi.fn(), warn: vi.fn() };
    const turboRunService = {
      cancelTurboRun: vi
        .fn()
        .mockResolvedValue({ id: 'batch-1', status: 'CANCELLED' }),
      createTurboRun: vi.fn().mockResolvedValue({
        id: 'batch-1',
        status: 'PENDING',
        totalCount: 3,
      }),
    };
    const creditsUtilsService = {
      deductCreditsFromOrganization: vi.fn().mockResolvedValue(undefined),
      releaseReservation: vi.fn().mockResolvedValue(undefined),
      reserveCredits: vi.fn().mockResolvedValue({ id: 'reservation-1' }),
    };
    const turboRunCreditsService = {
      recordUpfrontCharge: vi.fn().mockResolvedValue(true),
      settleTurboRunCredits: vi.fn().mockResolvedValue({ settledCredits: 12 }),
    };
    const turboRunQueueService = {
      queueTurboRun: vi.fn().mockResolvedValue('job-1'),
    };

    const turboRunOwner = new AgentMediaTurboRunService(
      logger as never,
      {} as never,
      { findOne: vi.fn().mockResolvedValue(null) } as never,
      turboRunQueueService as never,
      turboRunService as never,
      undefined,
      creditsUtilsService as never,
      turboRunCreditsService as never,
    );
    const handler = new AgentMediaGenerationToolHandler(
      {} as never,
      {} as never,
      turboRunOwner,
      {} as never,
      {
        refusal: vi.fn().mockResolvedValue(null),
        record: vi.fn().mockResolvedValue(undefined),
      } as never,
      { refusal: async () => null } as never,
      { isAvailable: async () => true } as never,
    );

    return {
      turboRunCreditsService,
      turboRunQueueService,
      turboRunService,
      creditsUtilsService,
      handler,
      logger,
    };
  }

  it('returns early when Turbo runs are not wired', async () => {
    const { handler } = createHandler();

    const result = await handler.generateTurboContent(
      { count: 3, platforms: ['instagram'] },
      context,
    );

    expect(result).toEqual({
      creditsUsed: 0,
      error: 'Turbo run service not available',
      success: false,
    });
  });

  it('denies a batch above the remaining agent cap before creating or reserving', async () => {
    const { handler, turboRunService, creditsUtilsService } =
      createTurboRunHandler();
    const result = await handler.generateTurboContent(
      { count: 3, platforms: ['instagram'] },
      { ...context, creditBudget: 0 },
    );
    expect(result).toMatchObject({ success: false, creditsUsed: 0 });
    expect(turboRunService.createTurboRun).not.toHaveBeenCalled();
    expect(creditsUtilsService.reserveCredits).not.toHaveBeenCalled();
  });

  it('does not reserve credits when createTurboRun rejects invalid platforms', async () => {
    const { turboRunService, creditsUtilsService, handler } =
      createTurboRunHandler();
    turboRunService.createTurboRun.mockRejectedValue(
      new Error('Invalid Turbo run platform(s): myspace'),
    );

    const result = await handler.generateTurboContent(
      { count: 3, platforms: ['myspace'] },
      context,
    );

    expect(result.success).toBe(false);
    expect(result.error).toMatch(/Invalid Turbo run platform/);
    expect(creditsUtilsService.reserveCredits).not.toHaveBeenCalled();
    expect(turboRunService.cancelTurboRun).not.toHaveBeenCalled();
  });

  it('cancels the batch when the credit reserve fails after create', async () => {
    const {
      turboRunCreditsService,
      turboRunQueueService,
      turboRunService,
      creditsUtilsService,
      handler,
    } = createTurboRunHandler();
    creditsUtilsService.reserveCredits.mockRejectedValue(
      new Error('Insufficient credits'),
    );

    const result = await handler.generateTurboContent(
      {
        brandId: 'brand-1',
        count: 3,
        platforms: ['instagram'],
      },
      context,
    );

    expect(result.success).toBe(false);
    expect(result.error).toMatch(/Insufficient credits/);
    expect(result.creditsUsed).toBe(0);
    expect(turboRunService.createTurboRun).toHaveBeenCalled();
    expect(creditsUtilsService.reserveCredits).toHaveBeenCalledWith(
      expect.objectContaining({
        actorUserId: 'user-1',
        amount: expect.any(Number),
        idempotencyKey: 'turbo-run:batch-1',
        organizationId: 'organization-1',
        workloadId: 'batch-1',
        workloadType: 'turbo-run',
      }),
    );
    expect(turboRunService.cancelTurboRun).toHaveBeenCalledWith(
      'batch-1',
      'organization-1',
    );
    expect(turboRunCreditsService.recordUpfrontCharge).not.toHaveBeenCalled();
    expect(turboRunQueueService.queueTurboRun).not.toHaveBeenCalled();
  });

  it('still returns the credit error when cancel after reserve failure also fails', async () => {
    const { turboRunService, creditsUtilsService, handler, logger } =
      createTurboRunHandler();
    creditsUtilsService.reserveCredits.mockRejectedValue(
      new Error('Insufficient credits'),
    );
    turboRunService.cancelTurboRun.mockRejectedValue(
      new Error('cancel failed'),
    );

    const result = await handler.generateTurboContent(
      { brandId: 'brand-1', count: 2, platforms: ['twitter'] },
      context,
    );

    expect(result.success).toBe(false);
    expect(result.error).toMatch(/Insufficient credits/);
    expect(logger.warn).toHaveBeenCalledWith(
      expect.stringContaining(
        'failed to cancel Turbo run after credit reserve failure',
      ),
      expect.objectContaining({ turboRunId: 'batch-1' }),
    );
  });

  it('reserves credits, pins the ledger, and queues the batch on the async path', async () => {
    const {
      turboRunCreditsService,
      turboRunQueueService,
      turboRunService,
      creditsUtilsService,
      handler,
    } = createTurboRunHandler();

    const result = await handler.generateTurboContent(
      {
        brandId: 'brand-1',
        count: 3,
        platforms: ['instagram'],
      },
      context,
    );

    expect(result.success).toBe(true);
    expect(result.isBillingDelegated).toBe(true);
    expect(result.data).toMatchObject({
      turboRunId: 'batch-1',
      totalCount: 3,
    });
    expect(result.creditsUsed).toBeGreaterThan(0);
    expect(turboRunService.createTurboRun).toHaveBeenCalledWith(
      expect.objectContaining({
        brandId: 'brand-1',
        count: 3,
        platforms: ['instagram'],
      }),
      'user-1',
      'organization-1',
    );
    expect(creditsUtilsService.reserveCredits).toHaveBeenCalled();
    expect(
      creditsUtilsService.deductCreditsFromOrganization,
    ).not.toHaveBeenCalled();
    expect(turboRunCreditsService.recordUpfrontCharge).toHaveBeenCalledWith(
      expect.objectContaining({
        turboRunId: 'batch-1',
        organizationId: 'organization-1',
        reservationId: 'reservation-1',
      }),
    );
    expect(turboRunQueueService.queueTurboRun).toHaveBeenCalledWith(
      expect.objectContaining({
        turboRunId: 'batch-1',
        organizationId: 'organization-1',
        userId: 'user-1',
      }),
      SystemWorkflowDispatchClass.INTERACTIVE,
    );
    // Settlement is deferred to the worker on the async path.
    expect(turboRunCreditsService.settleTurboRunCredits).not.toHaveBeenCalled();
  });

  it('cancels and releases when durable queue ownership cannot be recorded', async () => {
    const {
      turboRunCreditsService,
      turboRunQueueService,
      turboRunService,
      handler,
    } = createTurboRunHandler();
    turboRunQueueService.queueTurboRun.mockRejectedValue(
      new Error('database unavailable'),
    );
    turboRunCreditsService.settleTurboRunCredits.mockResolvedValue({
      settledCredits: 0,
    });

    const result = await handler.generateTurboContent(
      { brandId: 'brand-1', count: 3, platforms: ['instagram'] },
      context,
    );

    expect(result).toEqual({
      creditsUsed: 0,
      error: 'database unavailable',
      success: false,
    });
    expect(turboRunService.cancelTurboRun).toHaveBeenCalledWith(
      'batch-1',
      'organization-1',
    );
    expect(turboRunCreditsService.settleTurboRunCredits).toHaveBeenCalledWith({
      turboRunId: 'batch-1',
      organizationId: 'organization-1',
      userId: 'user-1',
    });
  });

  it('releases the hold and cancels when the reservation ledger cannot be pinned', async () => {
    const {
      turboRunCreditsService,
      turboRunQueueService,
      turboRunService,
      creditsUtilsService,
      handler,
    } = createTurboRunHandler();
    turboRunCreditsService.recordUpfrontCharge.mockResolvedValue(false);

    const result = await handler.generateTurboContent(
      { brandId: 'brand-1', count: 3, platforms: ['instagram'] },
      context,
    );

    expect(result).toEqual({
      creditsUsed: 0,
      error: 'Turbo run credit reservation could not be recorded',
      success: false,
    });
    expect(creditsUtilsService.releaseReservation).toHaveBeenCalledWith({
      organizationId: 'organization-1',
      reservationId: 'reservation-1',
    });
    expect(turboRunService.cancelTurboRun).toHaveBeenCalledWith(
      'batch-1',
      'organization-1',
    );
    expect(turboRunQueueService.queueTurboRun).not.toHaveBeenCalled();
  });

  it('releases the hold and cancels when the reservation ledger service is unavailable', async () => {
    const {
      turboRunQueueService,
      turboRunService,
      creditsUtilsService,
      logger,
    } = createTurboRunHandler();
    const turboRunOwner = new AgentMediaTurboRunService(
      logger as never,
      {} as never,
      { findOne: vi.fn().mockResolvedValue(null) } as never,
      turboRunQueueService as never,
      turboRunService as never,
      undefined,
      creditsUtilsService as never,
      undefined,
    );
    const handler = new AgentMediaGenerationToolHandler(
      {} as never,
      {} as never,
      turboRunOwner,
      {} as never,
      {
        refusal: vi.fn().mockResolvedValue(null),
        record: vi.fn().mockResolvedValue(undefined),
      } as never,
      { refusal: async () => null } as never,
      { isAvailable: async () => true } as never,
    );

    const result = await handler.generateTurboContent(
      { brandId: 'brand-1', count: 3, platforms: ['instagram'] },
      context,
    );

    expect(result).toEqual({
      creditsUsed: 0,
      error: 'Turbo run credit reservation could not be recorded',
      success: false,
    });
    expect(creditsUtilsService.releaseReservation).toHaveBeenCalledWith({
      organizationId: 'organization-1',
      reservationId: 'reservation-1',
    });
    expect(turboRunService.cancelTurboRun).toHaveBeenCalledWith(
      'batch-1',
      'organization-1',
    );
    expect(turboRunQueueService.queueTurboRun).not.toHaveBeenCalled();
  });

  it('resolves a credential handle within the caller organization before creating the batch', async () => {
    const credentialsService = {
      findConnectedByHandle: vi
        .fn()
        .mockResolvedValue([{ brandId: 'brand-from-handle' }]),
    };
    const turboRunService = {
      cancelTurboRun: vi.fn(),
      createTurboRun: vi.fn().mockResolvedValue({
        id: 'batch-handle-1',
        status: 'PENDING',
        totalCount: 1,
      }),
    };
    const queue = { queueTurboRun: vi.fn().mockResolvedValue('job-handle-1') };
    const turboRunOwner = new AgentMediaTurboRunService(
      { error: vi.fn(), warn: vi.fn() } as never,
      {} as never,
      { findOne: vi.fn().mockResolvedValue(null) } as never,
      queue as never,
      turboRunService as never,
      credentialsService as never,
      { deductCreditsFromOrganization: vi.fn() } as never,
      { recordUpfrontCharge: vi.fn() } as never,
    );
    const handler = new AgentMediaGenerationToolHandler(
      {} as never,
      {} as never,
      turboRunOwner,
      {} as never,
      {
        refusal: vi.fn().mockResolvedValue(null),
        record: vi.fn().mockResolvedValue(undefined),
      } as never,
      { refusal: async () => null } as never,
      { isAvailable: async () => true } as never,
    );

    await handler.generateTurboContent(
      { count: 1, handle: '@creator', platforms: ['instagram'] },
      { ...context, brandId: undefined },
    );

    expect(credentialsService.findConnectedByHandle).toHaveBeenCalledWith(
      '@creator',
      'organization-1',
    );
    expect(turboRunService.createTurboRun).toHaveBeenCalledWith(
      expect.objectContaining({ brandId: 'brand-from-handle' }),
      'user-1',
      'organization-1',
    );
  });

  it('falls back to the member current brand when a credential has no brand', async () => {
    const createTurboRun = vi.fn().mockResolvedValue({
      id: 'batch-selected-1',
      status: 'PENDING',
      totalCount: 1,
    });
    const turboRunOwner = new AgentMediaTurboRunService(
      { error: vi.fn(), warn: vi.fn() } as never,
      { findOne: vi.fn().mockResolvedValue({ id: 'brand-selected' }) } as never,
      {
        findOne: vi.fn().mockResolvedValue({ currentBrandId: 'member-brand' }),
      } as never,
      { queueTurboRun: vi.fn().mockResolvedValue('job-selected-1') } as never,
      { cancelTurboRun: vi.fn(), createTurboRun } as never,
      {
        findConnectedByHandle: vi.fn().mockResolvedValue([{ brandId: null }]),
      } as never,
      { deductCreditsFromOrganization: vi.fn() } as never,
      { recordUpfrontCharge: vi.fn() } as never,
    );

    await turboRunOwner.generateTurboContent(
      { count: 1, handle: '@creator', platforms: ['instagram'] },
      { ...context, brandId: undefined },
    );

    expect(createTurboRun).toHaveBeenCalledWith(
      expect.objectContaining({ brandId: 'brand-selected' }),
      'user-1',
      'organization-1',
    );
  });
});

describe('media tool skill transport', () => {
  it.each(['image', 'video'] as const)(
    'forwards normalized explicit skills on %s and rejects malformed selections',
    async (kind) => {
      const { gateway, handler } = createHandler();
      const method = kind === 'image' ? 'generateImage' : 'generateVideo';
      gateway[method].mockResolvedValue({
        data: { id: 'queued', attributes: { status: 'processing' } },
      });
      await handler.generate(
        {
          harness: true,
          prompt: 'A coast',
          requestedSkillSlugs: ['Cinema'],
          type: kind,
        },
        context,
      );
      expect(gateway[method]).toHaveBeenCalledWith(
        expect.objectContaining({
          body: expect.objectContaining({
            requestedSkillSlugs: ['cinema'],
            harness: true,
          }),
        }),
      );
      gateway[method].mockClear();
      await expect(
        handler.generate(
          { prompt: 'A coast', requestedSkillSlugs: ['bad_slug'], type: kind },
          context,
        ),
      ).rejects.toThrow();
      expect(gateway[method]).not.toHaveBeenCalled();
    },
  );
});

describe('media tool brand mode transport', () => {
  it.each(['image', 'video'] as const)(
    'forwards only the explicit raw opt-out on %s',
    async (kind) => {
      const { gateway, handler } = createHandler();
      const method = kind === 'image' ? 'generateImage' : 'generateVideo';
      gateway[method].mockResolvedValue({
        data: { id: 'queued', attributes: { status: 'processing' } },
      });
      await handler.generate(
        { brandMode: 'raw', prompt: 'A coast', type: kind },
        context,
      );
      expect(gateway[method]).toHaveBeenCalledWith(
        expect.objectContaining({
          body: expect.objectContaining({ brandMode: 'raw' }),
        }),
      );
      gateway[method].mockClear();
      await handler.generate(
        { brandMode: 'approved_brand', prompt: 'A coast', type: kind },
        context,
      );
      expect(gateway[method].mock.calls[0][0].body).not.toHaveProperty(
        'brandMode',
      );
    },
  );
});

describe('dedicated image editing', () => {
  it('forwards exact editing instructions and preserves every output id without inheriting generation settings', async () => {
    const { gateway, handler } = createHandler();
    gateway.editImage.mockResolvedValue({
      data: {
        id: 'edited-1',
        attributes: {
          status: 'GENERATED',
          cdnUrl: 'https://cdn.example.com/edited.png',
          pendingIngredientIds: ['edited-1', 'edited-2'],
        },
      },
    });
    const result = await handler.transformMedia(
      {
        operation: 'edit',
        imageId: 'source-1',
        prompt: 'Change only the sign',
        references: ['ref-1'],
        maskId: 'mask-1',
        outputs: 2,
        seed: 0,
      },
      {
        ...context,
        generationSettings: { image: { model: 'generation-only-model' } },
      } as never,
    );
    expect(gateway.editImage).toHaveBeenCalledWith({
      principal: context,
      resourceId: 'source-1',
      body: {
        brandId: context.brandId,
        prompt: 'Change only the sign',
        references: ['ref-1'],
        maskId: 'mask-1',
        outputs: 2,
        seed: 0,
        waitForCompletion: true,
      },
    });
    expect(result).toMatchObject({
      success: true,
      isBillingDelegated: true,
      creditsUsed: 0,
      data: {
        kind: 'image',
        sourceImageId: 'source-1',
        outputIds: ['edited-1', 'edited-2'],
      },
    });
  });
});

describe('generation enhancement failure tool signal', () => {
  it.each(['image', 'video'] as const)(
    'exposes failed enhancement in the %s result without failing generation',
    async (kind) => {
      const { gateway, handler } = createHandler();
      const method = kind === 'image' ? 'generateImage' : 'generateVideo';
      gateway[method].mockResolvedValue({
        data: {
          id: 'asset-queued',
          attributes: {
            status: 'processing',
            generationHarness: { status: 'skipped', isEnhancementFailed: true },
          },
        },
      });
      const result = await handler.generate(
        { type: kind, prompt: 'A coast' },
        context,
      );
      expect(result).toMatchObject({
        success: true,
        data: { isEnhancementFailed: true },
      });
    },
  );
});

describe('AgentMediaGenerationToolHandler video upscale', () => {
  it('upscales a video through the gateway as the calling user and reports it as pending', async () => {
    const { handler, upscaleGateway } = createHandler();
    upscaleGateway.upscaleVideo.mockResolvedValue({
      data: { attributes: { status: 'processing' }, id: 'upscaled-1' },
    });

    const result = await handler.transformMedia(
      {
        operation: 'upscale',
        targetFps: 30,
        targetResolution: '1080p',
        videoId: 'video-1',
      },
      context,
    );

    expect(upscaleGateway.upscaleVideo).toHaveBeenCalledWith({
      body: { targetFps: 30, targetResolution: '1080p' },
      principal: {
        brandId: 'brand-1',
        organizationId: 'organization-1',
        userId: 'user-1',
      },
      resourceId: 'video-1',
    });
    expect(result).toMatchObject({
      creditsUsed: 0,
      data: {
        id: 'upscaled-1',
        kind: 'video',
        sourceVideoId: 'video-1',
        status: 'processing',
      },
      isBillingDelegated: true,
      success: true,
    });
  });

  it('returns the API reason when the upscale is refused, with nothing billed here', async () => {
    const { handler, upscaleGateway } = createHandler();
    upscaleGateway.upscaleVideo.mockRejectedValue(
      new HttpException(
        { detail: 'Only completed videos can be upscaled' },
        HttpStatus.BAD_REQUEST,
      ),
    );

    const result = await handler.transformMedia(
      { operation: 'upscale', videoId: 'video-1' },
      context,
    );

    expect(result).toMatchObject({
      creditsUsed: 0,
      error: 'Only completed videos can be upscaled',
      isBillingDelegated: true,
      success: false,
    });
  });

  it('quotes an upscale for the organization and spends nothing', async () => {
    const { handler, upscaleGateway } = createHandler();
    upscaleGateway.quoteVideoUpscale.mockResolvedValue({
      credits: 54,
      model: 'topazlabs/video-upscale',
    });

    const result = await handler.transformMedia(
      { operation: 'upscale_quote', videoId: 'video-1' },
      context,
    );

    expect(upscaleGateway.upscaleVideo).not.toHaveBeenCalled();
    expect(result).toMatchObject({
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

  it('returns why a quote is unavailable instead of throwing', async () => {
    const { handler, upscaleGateway } = createHandler();
    upscaleGateway.quoteVideoUpscale.mockRejectedValue(
      new HttpException(
        {
          detail:
            'The source video length is unknown, so this upscale cannot be priced.',
        },
        HttpStatus.BAD_REQUEST,
      ),
    );

    const result = await handler.transformMedia(
      { operation: 'upscale_quote', videoId: 'video-1' },
      context,
    );

    expect(result).toEqual({
      creditsUsed: 0,
      error:
        'The source video length is unknown, so this upscale cannot be priced.',
      success: false,
    });
  });
});

describe('AgentMediaGenerationToolHandler video piece gate', () => {
  const context = {
    brandId: 'brand-1',
    organizationId: 'org-1',
    userId: 'user-1',
  } as never;

  function buildGated(refusal: unknown, lengthRefusal: unknown = null) {
    const generateVideo = vi
      .fn()
      .mockResolvedValue({ creditsUsed: 0, data: {}, success: true });
    const generateImage = vi
      .fn()
      .mockResolvedValue({ creditsUsed: 0, data: {}, success: true });
    const gate = {
      record: vi.fn().mockResolvedValue(undefined),
      refusal: vi.fn().mockResolvedValue(refusal),
    };
    const handler = new AgentMediaGenerationToolHandler(
      {} as never,
      { generateImage, generateVideo } as never,
      {} as never,
      {} as never,
      gate as never,
      { refusal: async () => lengthRefusal } as never,
      { isAvailable: async () => true } as never,
    );
    return { gate, generateImage, generateVideo, handler };
  }

  it('refuses a further clip before the video is generated', async () => {
    const refusal = { creditsUsed: 0, error: 'plan it', success: false };
    const { gate, generateVideo, handler } = buildGated(refusal);

    const result = await handler.generate(
      { prompt: 'second clip', type: 'video' },
      context,
    );

    expect(result).toBe(refusal);
    expect(generateVideo).not.toHaveBeenCalled();
    expect(gate.record).not.toHaveBeenCalled();
  });

  it('refuses a clip longer than any model makes before it is generated', async () => {
    const tooLong = { creditsUsed: 0, error: 'too long', success: false };
    const { gate, generateVideo, handler } = buildGated(null, tooLong);

    const result = await handler.generate(
      { duration: 60, prompt: 'a film', type: 'video' },
      context,
    );

    expect(result).toBe(tooLong);
    expect(generateVideo).not.toHaveBeenCalled();
    expect(gate.record).not.toHaveBeenCalled();
  });

  it('counts a clip that started and passes the brief id to the gate', async () => {
    const { gate, generateVideo, handler } = buildGated(null);

    const result = await handler.generate(
      { briefId: 'brief_ab12', prompt: 'a clip', type: 'video' },
      context,
    );

    expect(result.success).toBe(true);
    expect(generateVideo).toHaveBeenCalledTimes(1);
    expect(gate.refusal).toHaveBeenCalledWith(
      { briefId: 'brief_ab12', prompt: 'a clip' },
      context,
    );
    expect(gate.record).toHaveBeenCalledTimes(1);
  });

  it('does not gate or count an image', async () => {
    const { gate, generateImage, handler } = buildGated({
      error: 'no',
      success: false,
    });

    await handler.generate({ prompt: 'a still', type: 'image' }, context);

    expect(generateImage).toHaveBeenCalledTimes(1);
    expect(gate.refusal).not.toHaveBeenCalled();
    expect(gate.record).not.toHaveBeenCalled();
  });

  it('does not count a clip that failed to start', async () => {
    const { gate, generateVideo, handler } = buildGated(null);
    generateVideo.mockResolvedValue({
      creditsUsed: 0,
      error: 'provider down',
      success: false,
    });

    await handler.generate({ prompt: 'a clip', type: 'video' }, context);

    expect(gate.record).not.toHaveBeenCalled();
  });
});
