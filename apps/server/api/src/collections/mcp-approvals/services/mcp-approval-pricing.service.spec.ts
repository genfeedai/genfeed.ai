import { resolveDurationSettlement } from '@api/collections/credits/services/generation-duration-settlement';
import { testMcpApprovalPricing } from '@api/collections/mcp-approvals/schemas/mcp-approval-pricing.fixture';
import {
  approvalGenerationConstraint,
  approvalGenerationQuote,
} from '@api/collections/mcp-approvals/schemas/mcp-approval-pricing.schema';
import { McpApprovalPricingService } from '@api/collections/mcp-approvals/services/mcp-approval-pricing.service';
import { estimateAvatarSpeechSeconds } from '@api/collections/videos/services/avatar-video-duration.util';
import { photoAnimationSnapshot } from '@api/helpers/utils/credits/avatar-duration-quote.fixture';
import type { ToolExecutionContext } from '@api/services/agent-orchestrator/tools/agent-tool-executor.service';
import type { ByokService } from '@api/services/byok/byok.service';
import type { AgentGenerationEstimateService } from '@api/services/router/agent-generation-estimate.service';
import { resolveAgentGenerationDimensions } from '@genfeedai/contracts/constants';
import { describe, expect, it, vi } from 'vitest';

function build(credits = 2, lengthRefusal: unknown = null) {
  const estimate = vi
    .fn()
    .mockResolvedValue({ credits, isAvailable: true, modelKey: 'selected' });
  const service = new McpApprovalPricingService(
    {
      estimateWithSnapshot: estimate,
    } as unknown as AgentGenerationEstimateService,
    {} as never,
    {} as never,
    { refusal: async () => lengthRefusal } as never,
  );
  const context: ToolExecutionContext = {
    organizationId: 'org-1',
    userId: 'user-1',
  };
  return { service, estimate, context };
}

describe('MCP approval selected-model pricing', () => {
  it('prepares immutable canonical tariff evidence without caller estimates', async () => {
    const { service, estimate, context } = build();
    const pricing = testMcpApprovalPricing();
    estimate.mockResolvedValue({
      credits: pricing.credits,
      isAvailable: true,
      modelKey: pricing.snapshot.modelKey,
      snapshot: pricing.snapshot,
    });
    await expect(
      service.prepare(
        'generate',
        { type: 'image', model: 'selected-model', maximumCredits: 999 },
        context,
      ),
    ).resolves.toEqual(pricing);
  });

  it('freezes BYOK as a zero Genfeed charge without storing a decrypted key', async () => {
    const { estimate, context } = build();
    const pricing = testMcpApprovalPricing();
    estimate.mockResolvedValue({
      credits: pricing.credits,
      isAvailable: true,
      modelKey: pricing.snapshot.modelKey,
      snapshot: pricing.snapshot,
    });
    const resolveApiKey = vi
      .fn()
      .mockResolvedValue({ apiKey: 'never-store-this-key' });
    const service = new McpApprovalPricingService(
      {
        estimateWithSnapshot: estimate,
      } as unknown as AgentGenerationEstimateService,
      {} as never,
      {} as never,
      { refusal: async () => null } as never,
      { resolveApiKey } as unknown as ByokService,
    );
    const prepared = await service.prepare(
      'generate',
      { type: 'image', model: 'selected-model' },
      context,
    );
    expect(prepared).toMatchObject({
      credits: 0,
      billingMode: 'byok',
      snapshot: pricing.snapshot,
    });
    expect(JSON.stringify(prepared)).not.toContain('never-store-this-key');
    expect(resolveApiKey).toHaveBeenCalledWith('org-1', 'replicate');
  });

  it('refuses to create consent when the concrete model cannot be quoted', async () => {
    const { service, context } = build();
    await expect(
      service.prepare('generate', { type: 'image' }, context),
    ).rejects.toThrow('quote is unavailable');
  });

  it('preserves nonvisual generation confirmation without changing its billing owner', async () => {
    const { service, estimate, context } = build();
    await expect(
      service.prepare('generate', { type: 'voice', prompt: 'Hello' }, context),
    ).resolves.toBeNull();
    expect(estimate).not.toHaveBeenCalled();
  });
  it('quotes the selected image and concrete Agent output count instead of the image floor', async () => {
    const { service, estimate, context } = build();
    await expect(
      service.quote(
        'generate',
        {
          type: 'image',
          model: 'flux-schnell',
          outputs: 2.6,
          aspectRatio: '9:16',
          maximumCredits: 999,
        },
        context,
      ),
    ).resolves.toMatchObject({ credits: 2 });
    expect(estimate).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        organizationId: 'org-1',
        category: 'image',
        modelKey: 'flux-schnell',
        outputs: 3,
        dimensions: resolveAgentGenerationDimensions('9:16'),
      }),
    );
    expect(estimate.mock.calls[0][0]).not.toHaveProperty('maximumCredits');
  });

  it('uses the exact video duration and provider-native resolution for the 64-credit quote', async () => {
    const { service, estimate, context } = build(64);
    await expect(
      service.quote(
        'generate',
        {
          type: 'video',
          model: 'hailuo-fast',
          duration: 6,
          resolution: '768p',
        },
        context,
      ),
    ).resolves.toMatchObject({ credits: 64 });
    expect(estimate).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        modelKey: 'hailuo-fast',
        duration: 6,
        resolution: '768p',
        outputs: 1,
      }),
    );
  });

  it('uses trusted context overrides with the same precedence as dispatch', async () => {
    const { service, estimate, context } = build();
    await service.quote(
      'generate',
      {
        type: 'image',
        model: 'caller-model',
        outputs: 8,
        resolution: '4k',
        aspectRatio: '1:1',
      },
      {
        ...context,
        generationSettings: {
          model: 'trusted-model',
          outputs: 2,
          resolution: '1k',
          aspectRatio: '16:9',
        },
      },
    );
    expect(estimate).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        modelKey: 'trusted-model',
        outputs: 2,
        resolution: '1k',
        dimensions: resolveAgentGenerationDimensions('16:9'),
      }),
    );
  });

  it.each([
    { characterHandles: ['vincent'] },
    { references: ['ingredient-1'] },
    { imageUrl: 'https://example.com/a.png' },
  ])(
    'quotes an image request that carries reference inputs: %j',
    async (references) => {
      const { service, estimate, context } = build();
      await expect(
        service.quote(
          'generate',
          { type: 'image', model: 'gpt-image-2', ...references },
          context,
        ),
      ).resolves.toMatchObject({ credits: 2, isAvailable: true });
      expect(estimate).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ category: 'image', modelKey: 'gpt-image-2' }),
      );
    },
  );

  it('quotes an image with an attachment', async () => {
    const { service, estimate, context } = build();
    await service.quote(
      'generate',
      { type: 'image', model: 'gpt-image-2' },
      { ...context, attachmentUrls: ['https://example.com/a.png'] },
    );
    expect(estimate).toHaveBeenCalledOnce();
  });

  it('refuses a clip longer than any model makes without pricing it', async () => {
    const { service, estimate, context } = build(2, {
      creditsUsed: 0,
      error: 'The longest single clip available is 45 seconds',
      success: false,
    });

    await expect(
      service.prepare(
        'generate',
        { type: 'video', duration: 60, prompt: 'A film' },
        context,
      ),
    ).rejects.toThrow('The longest single clip available is 45 seconds');
    expect(estimate).not.toHaveBeenCalled();
  });

  it('names the input to change when a quote is unavailable', async () => {
    const { service, estimate, context } = build();
    estimate.mockResolvedValue({
      credits: null,
      isAvailable: false,
      modelKey: null,
      unavailableReason: 'INSUFFICIENT_INPUT',
    });
    await expect(
      service.prepare('generate', { type: 'image' }, context),
    ).rejects.toThrow(/Pass model with a key from get_generation_options/);
    estimate.mockResolvedValue({
      credits: null,
      isAvailable: false,
      modelKey: null,
      unavailableDetail: 'FLUX.3 returns one image per request.',
      unavailableReason: 'MISSING_SETTING',
    });
    await expect(
      service.prepare(
        'generate',
        { type: 'image', model: 'flux', outputs: 2 },
        context,
      ),
    ).rejects.toThrow('quote is unavailable: FLUX.3 returns one image');
  });

  it('freezes the router choice when an image request names no model', async () => {
    const { service, estimate, context } = build();
    await expect(
      service.quote(
        'generate',
        { type: 'image', prompt: 'A red car', outputs: 2 },
        { ...context, generationPriority: 'speed' as never },
      ),
    ).resolves.toMatchObject({ credits: 2 });
    const request = estimate.mock.calls[0][0];
    expect(request).toMatchObject({
      category: 'image',
      outputs: 2,
      prioritize: 'speed',
      prompt: 'A red car',
    });
    expect(request).not.toHaveProperty('modelKey');
  });

  it('quotes the saved model for the brand, and the router only for Auto', async () => {
    const { service, estimate, context } = build();
    const brandContext = { ...context, brandId: 'brand-1' };
    await service.quote('generate', { type: 'image' }, brandContext);
    await service.quote(
      'generate',
      { type: 'image', brandId: 'brand-2', model: 'Auto', prompt: 'A car' },
      brandContext,
    );
    const [unset, auto] = estimate.mock.calls.map(([request]) => request);
    expect(unset).toMatchObject({ brandId: 'brand-1' });
    expect(unset).not.toHaveProperty('autoSelectModel');
    expect(unset).not.toHaveProperty('modelKey');
    expect(auto).toMatchObject({ autoSelectModel: true, brandId: 'brand-2' });
    expect(auto).not.toHaveProperty('modelKey');
  });

  it('routes a video on the words it speaks', async () => {
    const { service, estimate, context } = build();
    await service.quote(
      'generate',
      {
        type: 'video',
        prompt: 'A founder talks to the camera',
        structuredPrompt: { speech: 'We built this in a week' },
      },
      context,
    );
    expect(estimate).toHaveBeenCalledWith(
      expect.objectContaining({ speech: 'We built this in a week' }),
    );
  });

  it('quotes what the conversation picked, knowing whether an image goes in', async () => {
    const { service, estimate, context } = build();
    const inThread = { ...context, threadId: 'thread-1' };
    await service.quote(
      'generate',
      { type: 'image', prompt: 'A car' },
      inThread,
    );
    await service.quote(
      'generate',
      { type: 'image', prompt: 'A car' },
      { ...inThread, attachmentUrls: ['https://example.com/a.png'] },
    );
    expect(estimate.mock.calls.map(([request]) => request)).toMatchObject([
      { hasImageInput: false, threadId: 'thread-1' },
      { hasImageInput: true, threadId: 'thread-1' },
    ]);
  });

  it.each([
    { type: 'voice', model: 'voice' },
    { type: 'video', model: 'model', imageUrl: 'https://example.com/a' },
    { type: 'video', model: 'model', characterHandles: ['vincent'] },
    { type: 'image', model: 'model', endFrame: 'https://example.com/a' },
    { type: 'video', model: 'model', videoReferences: ['ingredient-1'] },
  ])('keeps unresolved concrete requests unknown: %j', async (args) => {
    const { service, estimate, context } = build();
    await expect(
      service.quote('generate', args, context),
    ).resolves.toMatchObject({ credits: null, isAvailable: false });
    expect(estimate).not.toHaveBeenCalled();
  });

  it('leaves other tool pricing to its existing owner', async () => {
    const { service, estimate, context } = build();
    await expect(
      service.quote('get_articles', {}, context),
    ).resolves.toBeNull();
    expect(estimate).not.toHaveBeenCalled();
  });
});

describe('avatar approval estimates', () => {
  const context = { organizationId: 'org', userId: 'user' };
  const quote = vi.fn();
  const pricing = new McpApprovalPricingService(
    {} as never,
    {} as never,
    {} as never,
    { refusal: async () => null } as never,
    undefined,
    { quote } as never,
  );

  it.each([
    [true, 2, 26],
    [false, 30, 392],
  ] as const)(
    'freezes the render and script total for verbatim=%s',
    async (isVerbatim, seconds, total) => {
      quote.mockImplementation(async ({ text }) => {
        const estimatedSeconds = estimateAvatarSpeechSeconds(text);
        return {
          billingMode: 'platform',
          modelKey: 'heygen/avatar',
          estimatedSeconds,
          credits: estimatedSeconds * 13,
        };
      });
      const evidence = await pricing.prepare(
        'generate',
        {
          type: 'avatar',
          prompt: 'This is a short line',
          isVerbatim,
          voiceId: 'voice',
          brandId: 'brand',
          estimatedCredits: 999,
        },
        context,
      );
      expect(quote).toHaveBeenCalledWith(
        expect.objectContaining({ clonedVoiceId: 'voice' }),
        { ...context, brandId: 'brand' },
      );
      expect(approvalGenerationQuote(evidence)).toMatchObject({
        credits: total,
        pricingSummary: expect.stringContaining(`${seconds} seconds`),
      });
      expect(approvalGenerationConstraint(evidence)).toBeNull();
      expect(approvalGenerationQuote({ ...evidence, credits: 999 })).toBeNull();
    },
  );

  it('settles a measured narration at rendered duration independently of the approval', async () => {
    const snapshot = photoAnimationSnapshot(12);
    quote.mockResolvedValueOnce({
      billingMode: 'platform',
      modelKey: snapshot.modelKey,
      estimatedSeconds: 12,
      credits: snapshot.credits,
    });
    const evidence = await pricing.prepare(
      'generate',
      { type: 'avatar', audioIngredientId: 'audio', prompt: 'A short title' },
      context,
    );
    expect(approvalGenerationQuote(evidence)).toMatchObject({
      credits: 154,
      pricingSummary: expect.stringContaining('12 seconds'),
    });
    expect(
      resolveDurationSettlement(
        snapshot.credits,
        { estimatedSeconds: 12, snapshot },
        8,
      ),
    ).toMatchObject({ actualCredits: 103, settleCredits: 103 });
    expect(
      approvalGenerationQuote(JSON.parse(JSON.stringify(evidence)))?.credits,
    ).toBe(154);
  });

  it('uses the saved narration and selected engine without charging BYOK for speech or script', async () => {
    quote.mockResolvedValueOnce({
      billingMode: 'byok',
      modelKey: 'heygen/heygen-avatar-6-turbo',
      estimatedSeconds: null,
      credits: 0,
    });
    const inputs = {
      photoIngredientId: 'photo',
      audioIngredientId: 'audio',
      model: 'heygen/heygen-avatar-6-turbo',
    };
    const evidence = await pricing.prepare(
      'generate',
      { type: 'avatar', ...inputs },
      context,
    );
    expect(quote).toHaveBeenCalledWith(
      expect.objectContaining(inputs),
      expect.objectContaining(context),
    );
    expect(approvalGenerationQuote(evidence)).toMatchObject({
      credits: 0,
      pricingSummary: expect.stringContaining('BYOK'),
    });
  });
});
