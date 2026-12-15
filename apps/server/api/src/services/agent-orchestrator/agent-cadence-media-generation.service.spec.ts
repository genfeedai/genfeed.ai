import { testMcpApprovalPricing } from '@api/collections/mcp-approvals/schemas/mcp-approval-pricing.fixture';
import { approvalGenerationConstraint } from '@api/collections/mcp-approvals/schemas/mcp-approval-pricing.schema';
import type { McpApprovalPricingService } from '@api/collections/mcp-approvals/services/mcp-approval-pricing.service';
import { AgentCadenceMediaGenerationService } from '@api/services/agent-orchestrator/agent-cadence-media-generation.service';
import type { IAgentGenerationGateway } from '@api/services/agent-orchestrator/gateway/agent-generation-gateway.interface';
import type { AgentGenerationEstimateService } from '@api/services/router/agent-generation-estimate.service';
import { ActivitySource } from '@genfeedai/contracts';
import {
  DEFAULT_AGENT_IMAGE_ASPECT_RATIO,
  DEFAULT_AGENT_VIDEO_DURATION_SECONDS,
  resolveAgentGenerationDimensions,
} from '@genfeedai/contracts/constants';
import { AgentGenerationQuoteUnavailableReason } from '@genfeedai/contracts/interfaces';
import { asConfigService } from '@libs/config/config.mock';
import { describe, expect, it, vi } from 'vitest';

const scope = {
  brandId: 'brand',
  organizationId: 'organization',
  userId: 'user',
};

function setup() {
  const pricing = testMcpApprovalPricing();
  const estimate = {
    estimate: vi.fn().mockResolvedValue({
      credits: pricing.credits,
      isAvailable: true,
      modelKey: pricing.snapshot.modelKey,
    }),
  };
  const approvals = { prepare: vi.fn().mockResolvedValue(pricing) };
  const gateway = {
    generateImage: vi.fn().mockResolvedValue({
      data: {
        attributes: { cdnUrl: 'https://cdn.genfeed.ai/images/image.png' },
        id: 'image',
      },
    }),
    generateVideo: vi.fn().mockResolvedValue({
      data: {
        attributes: { cdnUrl: 'https://cdn.genfeed.ai/videos/video.mp4' },
        id: 'video',
      },
    }),
  };
  const service = new AgentCadenceMediaGenerationService(
    estimate as unknown as AgentGenerationEstimateService,
    approvals as unknown as McpApprovalPricingService,
    gateway as unknown as IAgentGenerationGateway,
    asConfigService({
      ingredientsEndpoint: 'https://cdn.genfeed.ai/ingredients',
    }),
  );
  return { approvals, estimate, gateway, pricing, service };
}

describe('AgentCadenceMediaGenerationService', () => {
  it('freezes the routed model into the approval pricing constraint', async () => {
    const s = setup();
    const quote = await s.service.quote(
      'image',
      'instagram',
      'Visual for launch',
      scope,
      1000,
    );
    expect(s.estimate.estimate).toHaveBeenCalledWith(
      expect.objectContaining({
        category: 'image',
        organizationId: 'organization',
        prompt: 'Visual for launch',
      }),
      { maxCredits: undefined },
    );
    expect(s.approvals.prepare).toHaveBeenCalledWith(
      'generate',
      {
        aspectRatio: DEFAULT_AGENT_IMAGE_ASPECT_RATIO,
        model: s.pricing.snapshot.modelKey,
        type: 'image',
      },
      scope,
    );
    expect(quote).toEqual({
      aspectRatio: DEFAULT_AGENT_IMAGE_ASPECT_RATIO,
      brandId: 'brand',
      constraint: approvalGenerationConstraint(s.pricing),
      credits: s.pricing.credits,
      isAvailable: true,
      kind: 'image',
      modelKey: s.pricing.snapshot.modelKey,
    });
  });

  it('routes video at the default duration it will execute with', async () => {
    const s = setup();
    await s.service.quote('video', 'twitter', 'Teaser', scope, 1000);
    expect(s.estimate.estimate).toHaveBeenCalledWith(
      expect.objectContaining({
        category: 'video',
        duration: DEFAULT_AGENT_VIDEO_DURATION_SECONDS,
      }),
      { maxCredits: undefined },
    );
  });

  it.each([
    ['tiktok', '9:16'],
    ['instagram', '9:16'],
    ['twitter', '16:9'],
    ['linkedin', '16:9'],
  ])('prices and renders a %s video at %s', async (platform, aspectRatio) => {
    const s = setup();
    const quote = await s.service.quote(
      'video',
      platform,
      'Teaser',
      scope,
      1000,
    );
    if (!quote.isAvailable) throw new Error('expected a quote');
    await s.service.generate(quote, 'Teaser', {
      organizationId: 'organization',
      runId: 'run',
      sourceActionId: 'opportunity:video',
      strategyId: 'strategy',
      userId: 'user',
    });
    const { height, width } = resolveAgentGenerationDimensions(aspectRatio);
    expect(s.gateway.generateVideo.mock.calls[0][0].body).toMatchObject({
      height,
      width,
    });
    expect(s.estimate.estimate.mock.calls[0][0]).toMatchObject({ aspectRatio });
    expect(s.approvals.prepare.mock.calls[0][1]).toMatchObject({ aspectRatio });
  });

  describe('when the first-choice model costs more than the budget', () => {
    function setupPrices(prices: Record<string, number>, fallback: string) {
      const s = setup();
      s.estimate.estimate.mockImplementation(
        async (_input: unknown, options?: { maxCredits?: number }) => {
          const modelKey =
            options?.maxCredits === undefined ? 'premium/video' : fallback;
          return { credits: prices[modelKey], isAvailable: true, modelKey };
        },
      );
      s.approvals.prepare.mockImplementation(
        async (_tool: string, { model }: { model: string }) =>
          prices[model] === 0
            ? {
                ...testMcpApprovalPricing(480),
                billingMode: 'byok',
                credits: 0,
              }
            : testMcpApprovalPricing(prices[model]),
      );
      return s;
    }

    it('quotes the next model that fits', async () => {
      const s = setupPrices(
        { 'cheap/video': 84, 'premium/video': 480 },
        'cheap/video',
      );
      expect(
        await s.service.quote('video', 'twitter', 'Teaser', scope, 99),
      ).toMatchObject({
        credits: 84,
        isAvailable: true,
        modelKey: 'cheap/video',
      });
      expect(s.estimate.estimate).toHaveBeenLastCalledWith(
        expect.objectContaining({ category: 'video' }),
        { maxCredits: 99 },
      );
    });

    it('returns the cheapest price found when none fits', async () => {
      const s = setupPrices(
        { 'cheap/video': 84, 'premium/video': 480 },
        'cheap/video',
      );
      expect(
        await s.service.quote('video', 'twitter', 'Teaser', scope, 10),
      ).toMatchObject({ credits: 84, modelKey: 'cheap/video' });
    });

    it("keeps the first choice when the organization's own key makes it free", async () => {
      const s = setupPrices(
        { 'cheap/video': 84, 'premium/video': 0 },
        'cheap/video',
      );
      expect(
        await s.service.quote('video', 'twitter', 'Teaser', scope, 10),
      ).toMatchObject({ credits: 0, modelKey: 'premium/video' });
    });
  });

  it('reports an unquotable route without preparing consent', async () => {
    const s = setup();
    s.estimate.estimate.mockResolvedValue({
      credits: null,
      isAvailable: false,
      modelKey: null,
      unavailableReason:
        AgentGenerationQuoteUnavailableReason.MODEL_UNAVAILABLE,
    });
    const quote = await s.service.quote(
      'image',
      'twitter',
      'Visual',
      scope,
      1000,
    );
    expect(quote).toEqual({
      isAvailable: false,
      reason: expect.stringContaining('MODEL_UNAVAILABLE'),
    });
    expect(s.approvals.prepare).not.toHaveBeenCalled();
  });

  it('reports a model without exact billable evidence as unavailable', async () => {
    const s = setup();
    s.approvals.prepare.mockRejectedValue(new Error('quote is unavailable'));
    const quote = await s.service.quote(
      'image',
      'twitter',
      'Visual',
      scope,
      1000,
    );
    expect(quote.isAvailable).toBe(false);
  });

  it('dispatches the pinned model under the approved quote and waits for the asset', async () => {
    const s = setup();
    const quote = await s.service.quote(
      'image',
      'twitter',
      'Visual',
      scope,
      1000,
    );
    if (!quote.isAvailable) throw new Error('expected a quote');
    const result = await s.service.generate(quote, 'Visual with copy', {
      organizationId: 'organization',
      runId: 'run',
      sourceActionId: 'opportunity:image',
      strategyId: 'strategy',
      userId: 'user',
    });
    const dimensions = resolveAgentGenerationDimensions(
      DEFAULT_AGENT_IMAGE_ASPECT_RATIO,
    );
    expect(s.gateway.generateImage).toHaveBeenCalledWith({
      approvedGenerationQuote: quote.constraint,
      body: {
        agentStrategyId: 'strategy',
        brandId: 'brand',
        height: dimensions.height,
        model: s.pricing.snapshot.modelKey,
        prompt: 'Visual with copy',
        sourceActionId: 'opportunity:image',
        text: 'Visual with copy',
        waitForCompletion: true,
        width: dimensions.width,
        workflowExecutionId: 'run',
      },
      creditsAttribution: {
        description: 'Cadence image generation',
        source: ActivitySource.IMAGE_GENERATION,
      },
      principal: scope,
    });
    expect(result).toEqual({
      ingredientId: 'image',
      isGenerated: true,
      mediaUrl: 'https://cdn.genfeed.ai/images/image.png',
    });
  });

  it('returns a reason instead of throwing when the provider fails', async () => {
    const s = setup();
    s.gateway.generateVideo.mockRejectedValue(new Error('Gateway timeout'));
    const quote = await s.service.quote(
      'video',
      'twitter',
      'Teaser',
      scope,
      1000,
    );
    if (!quote.isAvailable) throw new Error('expected a quote');
    const result = await s.service.generate(quote, 'Teaser', {
      organizationId: 'organization',
      runId: 'run',
      sourceActionId: 'opportunity:video',
      strategyId: 'strategy',
      userId: 'user',
    });
    expect(result).toEqual({
      isGenerated: false,
      reason: expect.stringContaining('Gateway timeout'),
    });
  });
});
