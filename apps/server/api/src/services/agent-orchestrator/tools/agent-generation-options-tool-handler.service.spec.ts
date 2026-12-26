import { AvatarVideoBillingService } from '@api/collections/videos/services/avatar-video-billing.service';
import { avatar6Snapshot } from '@api/helpers/utils/credits/avatar-duration-quote.fixture';
import { testModelCreditQuote } from '@api/helpers/utils/credits/model-billable-quote.fixture';
import { AgentGenerationCostToolHandler } from '@api/services/agent-orchestrator/tools/agent-generation-cost-tool-handler.service';
import { AgentGenerationOptionsToolHandler } from '@api/services/agent-orchestrator/tools/agent-generation-options-tool-handler.service';
import type { ToolExecutionContext } from '@api/services/agent-orchestrator/tools/agent-tool-executor.service';
import { AgentGenerationEstimateService } from '@api/services/router/agent-generation-estimate.service';
import { testMediaTaskModel } from '@api/services/router/media-task-model.fixture';
import { ModelCategory } from '@genfeedai/contracts';
import { setRuntimeMarginMultiplier } from '@genfeedai/pricing';
import { ForbiddenException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';

const ctx = {
  brandId: 'thread-brand',
  organizationId: 'org-1',
  userId: 'user-1',
} as ToolExecutionContext;

const SETTINGS = { isEnabled: true, source: 'organization' };
const COST = {
  balance: 42,
  estimate: { credits: 7, status: 'available' },
};
const MODELS = [
  {
    key: 'black-forest-labs/flux-3-image',
    label: 'FLUX.3',
    type: 'image',
  },
];

function setup() {
  const settings = {
    get: vi.fn().mockResolvedValue({
      creditsUsed: 0,
      data: SETTINGS,
      success: true,
    }),
  };
  const wallet = new AgentGenerationCostToolHandler(
    {
      getOrganizationCreditsBalance: async (organizationId: string) => {
        if (organizationId !== ctx.organizationId)
          throw new ForbiddenException();
        return 42;
      },
    } as never,
    {} as never,
    {} as never,
    {} as never,
    { refusal: async () => null } as never,
  );
  const cost = {
    readBalance: wallet.readBalance.bind(wallet),
    execute: vi.fn().mockResolvedValue({
      creditsUsed: 0,
      data: COST,
      success: true,
    }),
  };
  const modelKey = 'heygen/heygen-avatar-6-turbo';
  const snapshot = avatar6Snapshot(modelKey, 11);
  const quoteSnapshotByKey = vi.fn().mockResolvedValue(snapshot);
  const resolveOrganizationConnection = vi.fn().mockResolvedValue({
    binding: { kind: 'platform', organizationId: ctx.organizationId },
  });
  const billing = new AvatarVideoBillingService(
    {} as never,
    {} as never,
    { quoteSnapshotByKey } as never,
    {} as never,
    {} as never,
    {} as never,
    { resolveOrganizationConnection } as never,
    {} as never,
    {} as never,
  );
  const models = {
    validateModelForOrg: vi.fn().mockResolvedValue({ key: modelKey }),
    listCallableGenerationModels: vi.fn().mockResolvedValue(MODELS),
    listPublicModelSamples: vi.fn().mockResolvedValue([]),
  };
  const voices = {
    summarize: vi.fn().mockResolvedValue({
      hasConnectedAccount: false,
      hint: 'No ElevenLabs account is connected.',
      voices: [],
    }),
  };
  return {
    cost,
    snapshot,
    quoteSnapshotByKey,
    resolveOrganizationConnection,
    handler: new AgentGenerationOptionsToolHandler(
      settings as never,
      cost as never,
      models as never,
      voices as never,
      billing,
    ),
    models,
    settings,
    voices,
  };
}

describe('AgentGenerationOptionsToolHandler', () => {
  it('adds public samples of the model the estimate priced', async () => {
    const { cost, handler, models } = setup();
    const samples = [
      { id: 's1', kind: 'image', url: 'https://cdn.genfeed.ai/s1.webp' },
    ];
    models.listPublicModelSamples.mockImplementation(async (key: string) =>
      key === 'router/pick' ? samples : [],
    );
    cost.execute.mockResolvedValue({
      creditsUsed: 0,
      data: { balance: 42, estimate: { credits: 7, modelKey: 'router/pick' } },
      success: true,
    });
    const image = await handler.execute(
      { modelKey: 'Auto', prompt: 'a cat', type: 'image' },
      ctx,
    );
    expect(image.data).toMatchObject({ samples });
    const music = await handler.execute({ type: 'music' }, ctx);
    expect(music.data).not.toHaveProperty('samples');
  });

  const request = {
    type: 'avatar',
    duration: 11,
    modelKey: 'heygen/heygen-avatar-6-turbo',
  };
  it('quotes Turbo from the reviewed snapshot without returning private pricing inputs', async () => {
    const {
      handler,
      snapshot,
      models,
      resolveOrganizationConnection,
      quoteSnapshotByKey,
    } = setup();
    const result = await handler.execute(request, ctx);
    expect(result).toMatchObject({
      creditsUsed: 0,
      data: {
        cost: {
          balance: 42,
          estimate: {
            status: 'estimated',
            billingMode: 'platform',
            credits: snapshot.credits,
            providerEstimateUsd: snapshot.providerCostUsd,
            estimatedSeconds: 11,
          },
        },
      },
    });
    expect(JSON.stringify(result)).not.toContain('pricingProfile');
    expect(models.validateModelForOrg).toHaveBeenCalledWith(
      request.modelKey,
      ctx.organizationId,
    );
    expect(resolveOrganizationConnection).toHaveBeenCalledWith(
      ctx.organizationId,
    );
    expect(quoteSnapshotByKey).toHaveBeenCalledWith(request.modelKey, {
      duration: 11,
      selectors: { resolution: '1080p' },
    });
  });

  it('keeps the provider estimate for a BYOK render and rounds narration up', async () => {
    const { handler, resolveOrganizationConnection, quoteSnapshotByKey } =
      setup();
    const snapshot = avatar6Snapshot('heygen/heygen-avatar-6', 11, 3.33, '2k');
    quoteSnapshotByKey.mockResolvedValue(snapshot);
    resolveOrganizationConnection.mockResolvedValue({
      binding: { kind: 'byok', organizationId: ctx.organizationId },
      apiKey: 'private-key',
    });
    const result = await handler.execute(
      {
        ...request,
        duration: 10.1,
        resolution: '2k',
        modelKey: snapshot.modelKey,
      },
      ctx,
    );
    expect(result.data).toMatchObject({
      cost: {
        estimate: {
          credits: 0,
          providerEstimateUsd: snapshot.providerCostUsd,
          billingMode: 'byok',
          estimatedSeconds: 11,
          resolution: '2k',
        },
      },
    });
    expect(JSON.stringify(result)).not.toContain('private-key');
  });

  it.each([
    { duration: undefined },
    { duration: 0 },
    { duration: Infinity },
    { resolution: '720p' },
    { outputs: 2 },
    { modelKey: 'unknown' },
  ])('refuses unsupported input %j', async (overrides) => {
    const { handler } = setup();
    expect(
      (await handler.execute({ ...request, ...overrides }, ctx)).data,
    ).toMatchObject({
      cost: { estimate: { status: 'unavailable', credits: null } },
    });
  });

  it.each(['disabled', 'other organization', 'missing price'])(
    'withholds the quote for %s',
    async (reason) => {
      const {
        handler,
        models,
        resolveOrganizationConnection,
        quoteSnapshotByKey,
        snapshot,
      } = setup();
      if (reason === 'disabled')
        models.validateModelForOrg.mockRejectedValue(new ForbiddenException());
      if (reason === 'other organization')
        resolveOrganizationConnection.mockResolvedValue({
          binding: { kind: 'byok', organizationId: 'other' },
        });
      if (reason === 'missing price')
        quoteSnapshotByKey.mockResolvedValue({
          ...snapshot,
          providerCostUsd: null,
        });
      expect((await handler.execute(request, ctx)).data).toMatchObject({
        models: [],
        cost: { estimate: { status: 'unavailable', credits: null } },
      });
    },
  );

  it('lists saved voices and the connection state for type voice', async () => {
    const { handler } = setup();

    const result = await handler.execute({ type: 'voice' }, ctx);

    expect(result.data).toMatchObject({
      hasConnectedAccount: false,
      hint: 'No ElevenLabs account is connected.',
      voices: [],
    });
  });

  it('leaves voices out for other types', async () => {
    const { handler } = setup();

    const result = await handler.execute({ type: 'image' }, ctx);

    expect(result.data).not.toHaveProperty('voices');
  });

  it('returns settings and callable models when no type is given', async () => {
    const { cost, handler, models, settings } = setup();

    const result = await handler.execute({ brandId: 'brand-2' }, ctx);

    expect(settings.get).toHaveBeenCalledWith({ brandId: 'brand-2' }, ctx);
    expect(models.listCallableGenerationModels).toHaveBeenCalledWith(
      'org-1',
      undefined,
    );
    expect(cost.execute).not.toHaveBeenCalled();
    expect(result).toEqual({
      creditsUsed: 0,
      data: { models: MODELS, settings: SETTINGS },
      success: true,
    });
    expect(result.data).not.toHaveProperty('cost');
  });

  it('returns settings, callable models for the type, and the estimate when a type is given', async () => {
    const { cost, handler, models } = setup();
    const params = { duration: 8, modelKey: 'model-1', type: 'video' };

    const result = await handler.execute(params, ctx);

    expect(models.listCallableGenerationModels).toHaveBeenCalledWith(
      'org-1',
      'video',
    );
    expect(cost.execute).toHaveBeenCalledWith(params, ctx);
    expect(result).toEqual({
      creditsUsed: 0,
      data: { cost: COST, models: MODELS, settings: SETTINGS },
      success: true,
    });
  });

  it.each(['image', 'image-edit', 'video', 'voice', 'music', 'avatar'])(
    'accepts type %s',
    async (type) => {
      const { handler } = setup();

      const result = await handler.execute({ type }, ctx);

      expect(result.success).toBe(true);
      expect(result.data).toHaveProperty('cost');
    },
  );

  it('treats a null type as absent', async () => {
    const { cost, handler, models } = setup();

    const result = await handler.execute({ type: null }, ctx);

    expect(cost.execute).not.toHaveBeenCalled();
    expect(models.listCallableGenerationModels).toHaveBeenCalledWith(
      'org-1',
      undefined,
    );
    expect(result.data).toEqual({ models: MODELS, settings: SETTINGS });
  });

  it.each(['gif', 1, ''])(
    'rejects the invalid type %s before reading anything',
    async (type) => {
      const { cost, handler, models, settings } = setup();

      await expect(handler.execute({ type }, ctx)).rejects.toThrow(
        'type must be one of: image, video, voice, music, avatar, image-edit',
      );
      expect(settings.get).not.toHaveBeenCalled();
      expect(cost.execute).not.toHaveBeenCalled();
      expect(models.listCallableGenerationModels).not.toHaveBeenCalled();
    },
  );

  it('does not charge credits in either mode', async () => {
    const { handler } = setup();

    expect((await handler.execute({}, ctx)).creditsUsed).toBe(0);
    expect((await handler.execute({ type: 'image' }, ctx)).creditsUsed).toBe(0);
  });

  it('#6199: returns a non-null estimate for a model admission quotes from configured provider USD', async () => {
    setRuntimeMarginMultiplier(1);
    const row = {
      category: ModelCategory.IMAGE,
      cost: 0,
      isActive: true,
      isDeleted: false,
      key: 'google/nano-banana-2-lite',
      organizationId: null,
      pricingType: 'flat',
      provider: 'replicate',
      providerCostUsd: 0.04,
    };
    const estimate = new AgentGenerationEstimateService(
      { selectModel: vi.fn() } as never,
      { validateModelForOrg: vi.fn(async () => row) } as never,
      { error: vi.fn(), warn: vi.fn() } as never,
      testModelCreditQuote({ findOne: async () => row } as never),
      { buildPrompt: vi.fn() } as never,
      testMediaTaskModel(),
    );
    const handler = new AgentGenerationOptionsToolHandler(
      {
        get: vi
          .fn()
          .mockResolvedValue({ creditsUsed: 0, data: SETTINGS, success: true }),
      } as never,
      new AgentGenerationCostToolHandler(
        { getOrganizationCreditsBalance: vi.fn(async () => 42) } as never,
        estimate,
        { estimateSpeech: vi.fn() } as never,
        testMediaTaskModel(),
        { refusal: async () => null } as never,
      ),
      {
        listCallableGenerationModels: vi.fn(async () => []),
        listPublicModelSamples: vi.fn(async () => []),
      } as never,
      { summarize: vi.fn() } as never,
      {} as never,
    );

    const result = await handler.execute(
      { modelKey: row.key, type: 'image' },
      ctx,
    );

    expect(result.data).toMatchObject({
      cost: {
        estimate: { credits: expect.any(Number), status: 'estimated' },
      },
    });
  });
});
