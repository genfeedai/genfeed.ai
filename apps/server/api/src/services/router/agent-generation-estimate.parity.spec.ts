import { readFileSync } from 'node:fs';
import {
  GENERATION_CREDIT_PARITY_CASES,
  type GenerationCreditParityCase,
} from '@api/helpers/utils/credits/generation-credit-parity.fixture';
import { testModelCreditQuote } from '@api/helpers/utils/credits/model-billable-quote.fixture';
import type { FalJsonSchema } from '@api/services/integrations/fal/services/fal-contract';
import { FalSchemaFamily } from '@api/services/integrations/fal/services/fal-contract';
import { AgentGenerationEstimateService } from '@api/services/router/agent-generation-estimate.service';
import { testMediaTaskModel } from '@api/services/router/media-task-model.fixture';
import { AgentGenerationQuoteUnavailableReason } from '@genfeedai/contracts/interfaces';
import { setRuntimeMarginMultiplier } from '@genfeedai/pricing';
import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * #4813 Quote side of the parity matrix. The charge side lives beside the
 * image/video credits services; both assert the same `expectedCredits`.
 */
describe('AgentGenerationEstimateService parity with charging', () => {
  const selectModel = vi.fn();
  const validateModelForOrg = vi.fn();
  const buildPrompt = vi.fn();
  const service = new AgentGenerationEstimateService(
    { selectModel } as never,
    { validateModelForOrg } as never,
    { warn: vi.fn() } as never,
    testModelCreditQuote({
      findOne: async () => validateModelForOrg(),
    } as never),
    { buildPrompt } as never,
    testMediaTaskModel(),
  );

  function modelRow(parityCase: GenerationCreditParityCase) {
    return {
      category: parityCase.category,
      cost: parityCase.model.cost,
      isFree: parityCase.model.isFree,
      reviewedPricing: parityCase.model.reviewedPricing,
      rateVersion: parityCase.model.rateVersion,
      costPerUnit: parityCase.model.costPerUnit ?? null,
      isActive: true,
      isDeleted: false,
      key: parityCase.model.key,
      minCost: parityCase.model.minCost ?? null,
      organizationId: null,
      pricingType: parityCase.model.pricingType ?? null,
      provider: parityCase.model.provider,
    };
  }

  beforeEach(() => {
    vi.clearAllMocks();
    buildPrompt.mockReset();
    setRuntimeMarginMultiplier(1);
  });

  it('prepares HeyGen Video 1 first frame and sound before comparing offers', async () => {
    const modelKey = 'fal/heygen/heygen-video/text-to-video';
    validateModelForOrg.mockResolvedValue({
      key: modelKey,
      category: 'video',
      provider: 'fal',
      endpoint: modelKey.slice(4),
      isActive: true,
    });
    const quoteSnapshotByKey = vi.fn().mockResolvedValue({ credits: 74 });
    const estimator = new AgentGenerationEstimateService(
      { selectModel } as never,
      { validateModelForOrg } as never,
      { warn: vi.fn(), error: vi.fn() } as never,
      { quoteSnapshotByKey } as never,
      { buildPrompt } as never,
      testMediaTaskModel(),
    );
    const frame = 'https://example.org/a.png';
    await estimator.estimate({
      category: 'video',
      modelKey,
      organizationId: 'org-1',
      prompt: 'He says "Hello".',
      duration: 10,
      resolution: '1080p',
      referenceUrls: [frame],
    });
    expect(quoteSnapshotByKey.mock.calls[0]?.[1].providerInput).toEqual({
      duration: 10,
      resolution: '1080p',
      prompt: 'He says "Hello".',
      image_url: frame,
      prompt_enhancement: 'disabled',
    });
  });
  it('prepares Gemini Omni Flash first frame before comparing offers', async () => {
    const modelKey = 'fal/google/gemini-omni-flash';
    validateModelForOrg.mockResolvedValue({
      key: modelKey,
      category: 'video',
      provider: 'fal',
      endpoint: 'google/gemini-omni-flash/v1.2/text-to-video',
      isActive: true,
    });
    const quoteSnapshotByKey = vi.fn().mockResolvedValue({ credits: 74 });
    const estimator = new AgentGenerationEstimateService(
      { selectModel } as never,
      { validateModelForOrg } as never,
      { warn: vi.fn(), error: vi.fn() } as never,
      { quoteSnapshotByKey } as never,
      { buildPrompt } as never,
      testMediaTaskModel(),
    );
    const frame = 'https://example.org/a.png';
    await estimator.estimate({
      category: 'video',
      modelKey,
      organizationId: 'org-1',
      prompt: 'He says "Hello".',
      duration: 10,
      resolution: '1080p',
      referenceUrls: [frame],
    });
    expect(quoteSnapshotByKey.mock.calls[0]?.[1].providerInput).toEqual({
      duration: 10,
      resolution: '1080p',
      prompt: 'He says "Hello".',
      image_url: frame,
    });
  });
  it('prepares Kling 4.5 frames and draft resolution before comparing offers', async () => {
    const modelKey = 'fal/kling/v4.5-preview/text-to-video';
    validateModelForOrg.mockResolvedValue({
      key: modelKey,
      category: 'video',
      provider: 'fal',
      endpoint: modelKey.slice(4),
      isActive: true,
    });
    const quoteSnapshotByKey = vi.fn().mockResolvedValue({ credits: 74 });
    const estimator = new AgentGenerationEstimateService(
      { selectModel } as never,
      { validateModelForOrg } as never,
      { warn: vi.fn(), error: vi.fn() } as never,
      { quoteSnapshotByKey } as never,
      { buildPrompt } as never,
      testMediaTaskModel(),
    );
    const frame = 'https://example.org/a.png';
    await estimator.estimate({
      category: 'video',
      modelKey,
      organizationId: 'org-1',
      prompt: 'Waves',
      duration: 10,
      resolution: '480p',
      referenceUrls: [frame],
    });
    expect(quoteSnapshotByKey.mock.calls[0]?.[1].providerInput).toEqual({
      duration: 10,
      resolution: '480p',
      prompt: 'Waves',
      start_image_url: frame,
      enable_safety_checker: true,
    });
  });
  it.each(GENERATION_CREDIT_PARITY_CASES)(
    'quotes $expectedCredits credits — $name',
    async (parityCase) => {
      validateModelForOrg.mockResolvedValue(modelRow(parityCase));

      const quote = await service.estimate({
        aspectRatio: parityCase.aspectRatio,
        category: parityCase.category,
        duration: parityCase.duration,
        modelKey: parityCase.model.key,
        organizationId: 'org-1',
        outputs: parityCase.outputs,
        prompt: 'Parity fixture',
        quality: parityCase.quality,
        resolution: parityCase.resolution,
      });

      expect(quote).toEqual({
        credits: parityCase.expectedCredits,
        isAvailable: true,
        modelKey: parityCase.model.key,
      });
      expect(selectModel).not.toHaveBeenCalled();
    },
  );

  it.each([
    ['bytedance/seedance-2.0/text-to-video', 0.000014, 152],
    ['fal-ai/bytedance/seedance/v1.5/pro/text-to-video', 0.0000024, 26],
  ] as const)(
    'uses the reviewed %s defaults and prepared output size in the estimate',
    async (endpoint, unitPriceUsd, expectedCredits) => {
      const fixtures = JSON.parse(
        readFileSync(
          new URL(
            '../../../../workers/test/fixtures/fal/seedance-contracts.json',
            import.meta.url,
          ),
          'utf8',
        ),
      ) as Array<{
        endpoint: string;
        contract: { inputSchema: FalJsonSchema };
      }>;
      const schema = fixtures.find((row) => row.endpoint === endpoint)?.contract
        .inputSchema;
      if (!schema) throw new Error('Missing captured provider schema');
      const key = `fal/${endpoint}`;
      const rates = [
        {
          component: 'output',
          unit: 'video-token',
          unitPriceUsd,
          when: { resolution: '720p' },
          isPerOutput: true,
        },
      ];
      validateModelForOrg.mockResolvedValue({
        category: 'video',
        key,
        endpoint,
        provider: 'fal',
        providerInputSchema: schema,
        providerSchemaFamily: FalSchemaFamily.VIDEO_TEXT,
        isActive: true,
        isDeleted: false,
        isFree: false,
        organizationId: null,
        pricingType: 'conditional',
        providerCostUsd: null,
        cost: 0,
        requiredSelectorKeys: ['resolution'],
        rateVersion: 'captured-native-v1',
        reviewedPricing: {
          version: 'captured-native-v1',
          currency: 'USD',
          sourceUrl: `https://fal.ai/models/${endpoint}`,
          verifiedAt: '2026-10-09T22:07:02.989Z',
          reviewStatus: 'approved',
          invariantSelectors: ['generate_audio'],
          rates,
        },
      });
      buildPrompt.mockResolvedValue({ input: { aspect_ratio: '16:9' } });
      expect(
        await service.estimate({
          category: 'video',
          modelKey: key,
          organizationId: 'org-1',
          prompt: 'A slow pan',
          dimensions: { width: 1920, height: 1080 },
          duration: 5,
        }),
      ).toEqual({ credits: expectedCredits, isAvailable: true, modelKey: key });
      buildPrompt.mockResolvedValue({ input: { aspect_ratio: 'auto' } });
      expect(
        await service.estimate({
          category: 'video',
          modelKey: key,
          organizationId: 'org-1',
          prompt: 'A slow pan',
          dimensions: { width: 1920, height: 1080 },
          duration: 5,
        }),
      ).toMatchObject({ credits: null, isAvailable: false });
      buildPrompt.mockResolvedValue({ input: { aspect_ratio: 'unreviewed' } });
      expect(
        await service.estimate({
          category: 'video',
          modelKey: key,
          organizationId: 'org-1',
          prompt: 'A slow pan',
          dimensions: { width: 1920, height: 1080 },
          duration: 5,
        }),
      ).toMatchObject({
        credits: null,
        isAvailable: false,
        unavailableReason:
          AgentGenerationQuoteUnavailableReason.PRICING_UNRESOLVED,
      });
    },
  );

  /** Seedance 2.6 with the captured 2.5 schema for the same kind of request. */
  function mockStoredSeedance(
    kind: 'image-to-video' | 'reference-to-video',
    providerSchemaFamily: FalSchemaFamily,
  ): string {
    const fixtures = JSON.parse(
      readFileSync(
        new URL(
          '../../../../workers/test/fixtures/fal/seedance-contracts.json',
          import.meta.url,
        ),
        'utf8',
      ),
    ) as Array<{ endpoint: string; contract: { inputSchema: FalJsonSchema } }>;
    const schema = fixtures.find(
      (row) => row.endpoint === `bytedance/seedance-2.5/${kind}`,
    )?.contract.inputSchema;
    if (!schema) throw new Error('Missing captured provider schema');
    const endpoint = `bytedance/seedance-2.6/${kind}`;
    const key = `fal/${endpoint}`;
    validateModelForOrg.mockResolvedValue({
      category: 'video',
      key,
      endpoint,
      provider: 'fal',
      providerInputSchema: schema,
      providerSchemaFamily,
      isActive: true,
      isDeleted: false,
      isFree: false,
      organizationId: null,
      pricingType: 'conditional',
      providerCostUsd: null,
      cost: 0,
      requiredSelectorKeys: ['resolution'],
      rateVersion: 'captured-native-v1',
      reviewedPricing: {
        version: 'captured-native-v1',
        currency: 'USD',
        sourceUrl: `https://fal.ai/models/${endpoint}`,
        verifiedAt: '2026-12-18T00:00:00.000Z',
        reviewStatus: 'approved',
        invariantSelectors: ['generate_audio'],
        rates: [
          {
            component: 'output',
            unit: 'video-token',
            unitPriceUsd: 2.26e-5,
            when: { resolution: '720p' },
            isPerOutput: true,
          },
        ],
      },
    });
    return key;
  }

  it('prices an image-to-video model before its picture is chosen', async () => {
    const key = mockStoredSeedance(
      'image-to-video',
      FalSchemaFamily.VIDEO_IMAGE,
    );
    buildPrompt.mockResolvedValue({ input: {} });
    const request = {
      category: 'video' as const,
      modelKey: key,
      organizationId: 'org-1',
      prompt: 'A slow pan',
      duration: 5,
    };

    const withPicture = await service.estimate({
      ...request,
      referenceUrls: ['https://example.org/a.png'],
    });
    const beforePicture = await service.estimate(request);

    expect(withPicture.credits).toBeGreaterThan(0);
    expect(beforePicture).toEqual(withPicture);
  });

  it('names the length limit when a clip is longer than the model makes', async () => {
    const key = mockStoredSeedance(
      'reference-to-video',
      FalSchemaFamily.VIDEO_REFERENCE,
    );
    buildPrompt.mockRejectedValue(new Error('Unsupported video duration.'));

    const quote = await service.estimate({
      category: 'video',
      modelKey: key,
      organizationId: 'org-1',
      prompt: 'A slow pan',
      duration: 45,
    });

    expect(quote).toMatchObject({
      credits: null,
      isAvailable: false,
      unavailableReason: AgentGenerationQuoteUnavailableReason.MISSING_SETTING,
    });
    expect(quote.unavailableDetail).toContain('45 seconds were requested');
    expect(quote.unavailableDetail).toMatch(/up to \d+ seconds/);
  });
});
