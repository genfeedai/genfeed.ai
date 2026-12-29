import { resolveImageGenerationProvider } from '@api/collections/images/services/image-generation-provider.util';
import { resolveIdeaGenerationParams } from '@api/collections/turbo-projects/services/turbo-project-dispatch.util';
import { KleinPictureError } from '@api/helpers/utils/credits/klein-reference.util';
import { testModelCreditQuote } from '@api/helpers/utils/credits/model-billable-quote.fixture';
import { AgentGenerationEstimateService } from '@api/services/router/agent-generation-estimate.service';
import { EstimateGenerationCreditsDto } from '@api/services/router/dto/estimate-generation-credits.dto';
import { testMediaTaskModel } from '@api/services/router/media-task-model.fixture';
import { VideoLengthUnavailableException } from '@api/services/router/video-length-unavailable.exception';
import { ModelCategory } from '@genfeedai/contracts';
import { MODEL_KEYS } from '@genfeedai/contracts/constants';
import { AgentGenerationQuoteUnavailableReason } from '@genfeedai/contracts/interfaces';
import {
  applyMargin,
  calculateImageGenerationCredits,
  calculateVideoGenerationCredits,
  DEFAULT_GENERATION_MARGIN_MULTIPLIER,
  findReviewedRateSheetEntry,
  setRuntimeMarginMultiplier,
} from '@genfeedai/pricing';
import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { validate } from 'class-validator';
import { beforeEach, describe, expect, it, vi } from 'vitest';

describe('AgentGenerationEstimateService', () => {
  const selectModel = vi.fn();
  const resolveModelKey = vi.fn();
  const logger = { error: vi.fn(), warn: vi.fn() };
  const validateModelForOrg = vi.fn();
  const service = new AgentGenerationEstimateService(
    { resolveModelKey, selectModel } as never,
    { validateModelForOrg } as never,
    logger as never,
    testModelCreditQuote({
      findOne: async () => validateModelForOrg(),
    } as never),
    { buildPrompt: vi.fn() } as never,
    testMediaTaskModel(),
  );
  const input = {
    category: ModelCategory.IMAGE as const,
    organizationId: 'org-1',
    prompt: 'A red car',
  };
  const model = {
    key: 'openai/gpt-image-2',
    provider: 'replicate',
    category: ModelCategory.IMAGE,
    cost: 50,
    isActive: true,
    isDeleted: false,
    organizationId: null,
  };
  const unavailable = (
    unavailableReason: AgentGenerationQuoteUnavailableReason,
  ) => ({
    credits: null,
    isAvailable: false,
    modelKey: null,
    unavailableReason,
  });
  beforeEach(() => {
    vi.clearAllMocks();
    selectModel.mockResolvedValue({
      modelDetails: { key: model.key, cost: 999 },
    });
    validateModelForOrg.mockResolvedValue(model);
  });
  it('returns an actionable error when a reference cannot be measured', async () => {
    selectModel.mockRejectedValueOnce(new KleinPictureError(2));
    expect(await service.estimate(input)).toMatchObject({
      isAvailable: false,
      unavailableDetail:
        "We couldn't measure reference picture 2. Please upload it again or remove it.",
    });
  });
  it('names the longest clip when no model reaches the length', async () => {
    selectModel.mockRejectedValue(new VideoLengthUnavailableException(60, 45));

    const quote = await service.estimate({
      ...input,
      category: ModelCategory.VIDEO,
      duration: 60,
    });

    expect(quote).toMatchObject({
      credits: null,
      isAvailable: false,
      unavailableReason: AgentGenerationQuoteUnavailableReason.MISSING_SETTING,
    });
    expect(quote.unavailableDetail).toContain('45 seconds');
  });
  it('returns both credit figures for a reviewed image count without exposing the rate', async () => {
    const key = 'google/nano-banana-2-lite';
    validateModelForOrg.mockResolvedValue({
      ...model,
      key,
      rateVersion: 'v1',
      reviewedPricing: {
        currency: 'USD',
        reviewStatus: 'approved',
        version: 'v1',
        sourceUrl: 'https://replicate.com/google/nano-banana-2-lite',
        verifiedAt: '2026-01-01T00:00:00.000Z',
        rates: [
          {
            unit: 'output',
            component: 'output',
            unitPriceUsd: 0.034,
            when: {},
          },
        ],
      },
    });
    const result = await service.estimate({ ...input, modelKey: key });
    expect(result.isAvailable).toBe(true);
    expect(result.credits).toBeGreaterThan(0);
    expect(result).toEqual({
      modelKey: key,
      isAvailable: true,
      credits: result.credits,
      estimatedCredits: result.credits,
      maximumCredits: result.credits,
    });
  });
  it('prices a fal model whose rate depends on the quality it is sent with', async () => {
    const key = MODEL_KEYS.FAL_GPT_IMAGE_2_6_FLARE;
    const rate = findReviewedRateSheetEntry(
      'fal',
      'openai/gpt-image-2.6/flare/text-to-image',
    );
    validateModelForOrg.mockResolvedValue({
      ...model,
      key,
      provider: 'fal',
      rateVersion: 'v1',
      reviewedPricing: {
        currency: 'USD',
        rates: rate?.rates,
        reviewStatus: 'approved',
        sourceUrl: rate?.sourceUrl,
        variantRules: rate?.variantRules,
        verifiedAt: rate?.verifiedAt,
        version: 'v1',
      },
    });

    const standard = await service.estimate({ ...input, modelKey: key });
    const high = await service.estimate({
      ...input,
      modelKey: key,
      quality: 'high',
    });
    const low = await service.estimate({
      ...input,
      modelKey: key,
      quality: 'low',
    });

    expect(standard.isAvailable).toBe(true);
    expect(high.credits).toBe(standard.credits);
    expect(low.isAvailable).toBe(true);
    expect(low.credits).toBeLessThan(high.credits ?? 0);
  });
  it('prices Auto and explicit model from the same validated organization row', async () => {
    const auto = await service.estimate({
      ...input,
      outputs: 2,
    });
    const explicit = await service.estimate({
      ...input,
      modelKey: model.key,
      outputs: 2,
    });
    expect(auto).toEqual({
      credits: 100,
      isAvailable: true,
      modelKey: model.key,
    });
    expect(explicit).toEqual(auto);
    expect(selectModel).toHaveBeenCalledTimes(1);
    expect(validateModelForOrg).toHaveBeenCalledWith(model.key, 'org-1');
  });
  it('routes on everything the request decides a model by', async () => {
    const video = {
      category: ModelCategory.VIDEO as const,
      organizationId: 'org-1',
      prompt: 'A founder talks to the camera',
    };
    await service.estimate({
      ...video,
      hasImageInput: true,
      requiresEndFrame: true,
      resolution: '1080p',
      speech: 'We built this in a week',
    });
    expect(selectModel).toHaveBeenLastCalledWith(
      expect.objectContaining({
        hasImageInput: true,
        requiresEndFrame: true,
        resolution: '1080p',
        speech: 'We built this in a week',
      }),
    );
    await service.estimate({ ...video, referenceUrls: [] });
    expect(selectModel).toHaveBeenLastCalledWith(
      expect.objectContaining({ hasImageInput: false }),
    );
  });
  it('quotes a platform-chosen model without the organization list only when asked to', async () => {
    const quote = await service.estimate(
      { ...input, modelKey: model.key, outputs: 2 },
      { isAllowlistSkipped: true },
    );
    expect(quote).toMatchObject({ credits: 100, isAvailable: true });
    expect(validateModelForOrg).toHaveBeenCalledWith(model.key, 'org-1', {
      isAllowlistSkipped: true,
    });
  });
  it('applies video pricing multipliers', async () => {
    validateModelForOrg.mockResolvedValue({
      ...model,
      category: ModelCategory.VIDEO,
      costPerUnit: 10,
      minCost: 50,
      pricingType: 'per-second',
    });
    expect(
      await service.estimate({
        ...input,
        category: ModelCategory.VIDEO,
        duration: 8,
      }),
    ).toMatchObject({ credits: 80, isAvailable: true });
  });
  it('quotes the executed dimensions for per-megapixel models by aspect ratio', async () => {
    validateModelForOrg.mockResolvedValue({
      ...model,
      cost: 1,
      costPerUnit: 4,
      key: 'fal-ai/flux/dev',
      provider: 'fal',
      pricingType: 'per-megapixel',
    });
    const portrait = await service.estimate({
      ...input,
      aspectRatio: '3:4',
      modelKey: 'fal-ai/flux/dev',
    });
    const square = await service.estimate({
      ...input,
      aspectRatio: '1:1',
      modelKey: 'fal-ai/flux/dev',
    });
    expect(portrait).toMatchObject({ credits: 6, isAvailable: true });
    expect(square).toMatchObject({ credits: 5, isAvailable: true });
    expect(
      await service.estimate({ ...input, modelKey: 'fal-ai/flux/dev' }),
    ).toEqual(square);
  });
  it('quotes explicit execution dimensions exactly as the generation charges them', async () => {
    const pricedModel = {
      ...model,
      cost: 1,
      costPerUnit: 4,
      key: 'fal-ai/flux/dev',
      pricingType: 'per-megapixel',
      provider: 'fal',
    };
    validateModelForOrg.mockResolvedValue(pricedModel);
    const idea = resolveIdeaGenerationParams('image');

    const quote = await service.estimate({
      ...input,
      aspectRatio: idea.aspectRatio,
      dimensions: { height: idea.height, width: idea.width },
      modelKey: pricedModel.key,
      outputs: 1,
    });

    // What ImageGenerationCreditsService charges for the dispatched request.
    const charged = calculateImageGenerationCredits({
      height: idea.height,
      imageProvider: resolveImageGenerationProvider(
        pricedModel.key,
        pricedModel.provider,
      ),
      isBatchSupported: false,
      modelKey: pricedModel.key,
      outputs: 1,
      pricing: pricedModel,
      width: idea.width,
    });
    expect(idea).toMatchObject({ height: 1920, width: 1080 });
    expect(quote).toEqual({
      credits: charged.credits,
      isAvailable: true,
      modelKey: pricedModel.key,
    });
    const agentTableQuote = await service.estimate({
      ...input,
      aspectRatio: idea.aspectRatio,
      modelKey: pricedModel.key,
      outputs: 1,
    });
    expect(agentTableQuote.credits).not.toBe(charged.credits);
  });

  it('quotes an explicit video size and duration exactly as the generation charges them', async () => {
    const pricedModel = {
      ...model,
      category: ModelCategory.VIDEO,
      cost: 1,
      costPerUnit: 10,
      key: 'fal-ai/video',
      provider: 'fal',
      pricingType: 'per-second',
    };
    validateModelForOrg.mockResolvedValue(pricedModel);
    const idea = resolveIdeaGenerationParams('video');

    const quote = await service.estimate({
      ...input,
      aspectRatio: idea.aspectRatio,
      category: ModelCategory.VIDEO,
      dimensions: { height: idea.height, width: idea.width },
      duration: idea.duration,
      modelKey: pricedModel.key,
      outputs: 1,
    });

    // What VideoGenerationCreditsService charges for the dispatched request.
    const charged = calculateVideoGenerationCredits({
      duration: idea.duration,
      height: idea.height,
      isBatchSupported: false,
      modelKey: pricedModel.key,
      outputs: 1,
      pricing: pricedModel,
      width: idea.width,
    });
    expect(quote.credits).toBe(charged.credits);
  });

  it('prices output units for native batches and Fal fan-out', async () => {
    validateModelForOrg.mockResolvedValue({
      ...model,
      cost: 6,
      key: 'bytedance/seedream-4.5',
    });
    expect(
      await service.estimate({
        ...input,
        modelKey: 'bytedance/seedream-4.5',
        outputs: 4,
      }),
    ).toMatchObject({ credits: 24, isAvailable: true });
    validateModelForOrg.mockResolvedValue({
      ...model,
      cost: 6,
      key: 'fal-ai/flux/dev',
      provider: 'fal',
    });
    expect(
      await service.estimate({
        ...input,
        modelKey: 'fal-ai/flux/dev',
        outputs: 4,
      }),
    ).toMatchObject({ credits: 24, isAvailable: true });
  });
  it('resolves fan-out from the model row provider, not the key shape', async () => {
    validateModelForOrg.mockResolvedValue({
      ...model,
      cost: 6,
      key: 'bytedance/seedream-4.5',
      provider: 'fal',
    });
    expect(
      await service.estimate({
        ...input,
        modelKey: 'bytedance/seedream-4.5',
        outputs: 4,
      }),
    ).toMatchObject({ credits: 24, isAvailable: true });
  });
  it('defaults a missing video duration to the Agent tool duration', async () => {
    validateModelForOrg.mockResolvedValue({
      ...model,
      category: ModelCategory.VIDEO,
      costPerUnit: 10,
      pricingType: 'per-second',
    });
    expect(
      await service.estimate({ ...input, category: ModelCategory.VIDEO }),
    ).toMatchObject({ credits: 100, isAvailable: true });
  });
  it('names the model whose price cannot be confirmed', async () => {
    validateModelForOrg.mockResolvedValue({ ...model, cost: 0 });
    expect(await service.estimate({ ...input, modelKey: model.key })).toEqual({
      ...unavailable(AgentGenerationQuoteUnavailableReason.PRICING_UNRESOLVED),
      modelKey: model.key,
    });
  });
  it('rejects a zero cost without an explicit free designation', async () => {
    validateModelForOrg.mockResolvedValue({ ...model, cost: 0 });
    expect(await service.estimate(input)).toMatchObject({
      isAvailable: false,
      unavailableReason:
        AgentGenerationQuoteUnavailableReason.PRICING_UNRESOLVED,
    });
  });
  it('moves Auto past a model with no confirmed price to the next one that quotes', async () => {
    selectModel
      .mockResolvedValueOnce({ modelDetails: { key: 'unpriced/model' } })
      .mockResolvedValueOnce({ modelDetails: { key: model.key } });
    // The quote reads the row validated last, as the service's own lookup does.
    let validated = model.key;
    validateModelForOrg.mockImplementation(async (key?: string) => {
      validated = key ?? validated;
      return validated === model.key
        ? model
        : { ...model, key: validated, cost: 0 };
    });
    expect(await service.estimate(input)).toEqual({
      credits: 50,
      isAvailable: true,
      modelKey: model.key,
    });
    expect(selectModel).toHaveBeenLastCalledWith(
      expect.objectContaining({ excludedModelKeys: ['unpriced/model'] }),
    );
  });
  describe('with a credit limit', () => {
    function rank(costs: Record<string, number>) {
      selectModel.mockImplementation(
        async ({
          excludedModelKeys = [],
        }: {
          excludedModelKeys?: string[];
        }) => {
          const key = Object.keys(costs).find(
            (candidate) => !excludedModelKeys.includes(candidate),
          );
          if (!key) throw new ForbiddenException('No models enabled');
          return { modelDetails: { key } };
        },
      );
      let validated = model.key;
      validateModelForOrg.mockImplementation(async (key?: string) => {
        validated = key ?? validated;
        return { ...model, key: validated, cost: costs[validated] };
      });
    }

    it('moves Auto to the next ranked model that fits', async () => {
      rank({ 'a/premium': 480, 'b/unpriced': 0, 'c/fits': 84, 'd/less': 20 });
      expect(await service.estimate(input, { maxCredits: 99 })).toEqual({
        credits: 84,
        isAvailable: true,
        modelKey: 'c/fits',
      });
    });

    it('returns the cheapest price found when no model fits', async () => {
      rank({ 'a/premium': 480, 'b/cheapest': 84, 'c/middle': 200 });
      expect(await service.estimate(input, { maxCredits: 10 })).toEqual({
        credits: 84,
        isAvailable: true,
        modelKey: 'b/cheapest',
      });
    });

    it('finds a fitting model ranked below many expensive ones', async () => {
      rank({
        ...Object.fromEntries(
          Array.from({ length: 12 }, (_, index) => [`a/${index}`, 400]),
        ),
        'z/fits': 50,
      });
      expect(await service.estimate(input, { maxCredits: 99 })).toMatchObject({
        credits: 50,
        modelKey: 'z/fits',
      });
    });

    it('never swaps a model the caller named', async () => {
      rank({ 'a/premium': 480, 'b/fits': 84 });
      expect(
        await service.estimate(
          { ...input, modelKey: 'a/premium' },
          { maxCredits: 99 },
        ),
      ).toMatchObject({ credits: 480, modelKey: 'a/premium' });
    });
  });
  it('reports the first unpriceable model when Auto runs out of models to try', async () => {
    selectModel
      .mockResolvedValueOnce({ modelDetails: { key: 'unpriced/first' } })
      .mockResolvedValueOnce({ modelDetails: { key: 'unpriced/second' } })
      .mockRejectedValueOnce(new ForbiddenException('No models enabled'));
    let validated = model.key;
    validateModelForOrg.mockImplementation(async (key?: string) => {
      validated = key ?? validated;
      return { ...model, key: validated, cost: 0 };
    });
    expect(await service.estimate(input)).toEqual({
      ...unavailable(AgentGenerationQuoteUnavailableReason.PRICING_UNRESOLVED),
      modelKey: 'unpriced/first',
    });
  });
  it('does not retry an explicit model that cannot be priced', async () => {
    validateModelForOrg.mockResolvedValue({ ...model, cost: 0 });
    await service.estimate({ ...input, modelKey: model.key });
    expect(selectModel).not.toHaveBeenCalled();
  });
  it.each([
    { key: 'retired-successor' },
    { category: ModelCategory.VIDEO },
    { isActive: false },
    { isDeleted: true },
    { organizationId: 'foreign' },
  ])(
    'rejects unavailable model row %j without exposing a key',
    async (override) => {
      validateModelForOrg.mockResolvedValue({ ...model, ...override });
      const quote = await service.estimate(input);
      expect(quote).toMatchObject({
        credits: null,
        isAvailable: false,
        modelKey: null,
      });
      expect(quote.unavailableReason).toBeDefined();
    },
  );
  it.each([
    { cost: undefined },
    { cost: null },
    { cost: Number.NaN },
    { cost: Infinity },
    { cost: -1 },
  ])(
    'reports an unpriceable cost row %j as unresolved for that model',
    async (override) => {
      validateModelForOrg.mockResolvedValue({ ...model, ...override });
      expect(await service.estimate(input)).toEqual({
        ...unavailable(
          AgentGenerationQuoteUnavailableReason.PRICING_UNRESOLVED,
        ),
        modelKey: model.key,
      });
    },
  );
  it.each([
    new BadRequestException('Unknown model: x'),
    new ForbiddenException('Model not enabled for this organization'),
  ])(
    'maps the registry rejection %s to MODEL_UNAVAILABLE without exposing a key',
    async (rejection) => {
      validateModelForOrg.mockRejectedValue(rejection);
      expect(await service.estimate(input)).toEqual(
        unavailable(AgentGenerationQuoteUnavailableReason.MODEL_UNAVAILABLE),
      );
      expect(logger.error).not.toHaveBeenCalled();
    },
  );
  it('logs and reports ERROR for an unexpected registry failure', async () => {
    validateModelForOrg.mockRejectedValue(new Error('db down'));
    expect(await service.estimate(input)).toEqual(
      unavailable(AgentGenerationQuoteUnavailableReason.ERROR),
    );
    expect(logger.error).toHaveBeenCalledTimes(1);
  });
  it('quotes Auto music as the registry default and Lyria from its existing tariff', async () => {
    setRuntimeMarginMultiplier(1);
    resolveModelKey.mockResolvedValue({ key: MODEL_KEYS.FAL_LYRIA3_PRO });
    validateModelForOrg.mockResolvedValue({
      ...model,
      category: ModelCategory.MUSIC,
      cost: 27,
      key: MODEL_KEYS.FAL_LYRIA3_PRO,
      pricingType: 'flat',
      provider: 'fal',
      providerCostUsd: 0.08,
    });
    const auto = await service.estimate({
      category: 'music',
      organizationId: 'org-1',
      outputs: 1,
    });
    const explicit = await service.estimate({
      category: 'music',
      modelKey: MODEL_KEYS.FAL_LYRIA3_PRO,
      organizationId: 'org-1',
      outputs: 1,
    });
    expect(selectModel).not.toHaveBeenCalled();
    expect(resolveModelKey).toHaveBeenCalledTimes(1);
    expect(resolveModelKey).toHaveBeenCalledWith({
      category: ModelCategory.MUSIC,
      organizationId: 'org-1',
    });
    expect(explicit).toEqual(auto);
    expect(explicit).toEqual({
      credits: applyMargin(0.08, 1),
      isAvailable: true,
      modelKey: MODEL_KEYS.FAL_LYRIA3_PRO,
    });
    const dto = Object.assign(new EstimateGenerationCreditsDto(), {
      category: 'music',
      outputs: 1,
    });
    expect(await validate(dto)).toEqual([]);
    setRuntimeMarginMultiplier(DEFAULT_GENERATION_MARGIN_MULTIPLIER);
  });
  it('requires a prompt only when the server must route', async () => {
    expect(
      await service.estimate({
        category: ModelCategory.IMAGE,
        organizationId: 'org-1',
      }),
    ).toEqual(
      unavailable(AgentGenerationQuoteUnavailableReason.INSUFFICIENT_INPUT),
    );
    expect(selectModel).not.toHaveBeenCalled();
    const explicit = await service.estimate({
      category: ModelCategory.IMAGE,
      modelKey: model.key,
      organizationId: 'org-1',
    });
    expect(explicit).toMatchObject({ credits: 50, isAvailable: true });
    const dto = Object.assign(new EstimateGenerationCreditsDto(), {
      category: 'image-edit',
      modelKey: model.key,
    });
    expect(await validate(dto)).toEqual([]);
    const withoutPrompt = (autoSelectModel?: boolean) =>
      validate(
        Object.assign(new EstimateGenerationCreditsDto(), {
          autoSelectModel,
          category: 'image',
        }),
      );
    // Auto ranks on the prompt; a saved default needs none.
    expect((await withoutPrompt(true)).map((error) => error.property)).toEqual([
      'prompt',
    ]);
    expect(await withoutPrompt()).toEqual([]);
  });
  it('resolves an Auto image edit through the edit default and quotes the admission quality selector', async () => {
    resolveModelKey.mockResolvedValue({ key: 'ideogram-ai/ideogram-4-5' });
    validateModelForOrg.mockResolvedValue({
      ...model,
      category: ModelCategory.IMAGE_EDIT,
      cost: 20,
      key: 'ideogram-ai/ideogram-4-5',
    });
    // Admission edits at the fixed medium tier, which a legacy flat tariff
    // cannot price exactly; the estimate refuses it for the same reason.
    expect(
      await service.estimate({
        category: 'image-edit',
        organizationId: 'org-1',
        outputs: 4,
      }),
    ).toEqual({
      ...unavailable(AgentGenerationQuoteUnavailableReason.PRICING_UNRESOLVED),
      modelKey: 'ideogram-ai/ideogram-4-5',
    });
    expect(resolveModelKey).toHaveBeenCalledWith({
      category: ModelCategory.IMAGE_EDIT,
      organizationId: 'org-1',
    });
    expect(selectModel).not.toHaveBeenCalled();
  });
  it('quotes explicit width and height like admission dimensions', async () => {
    validateModelForOrg.mockResolvedValue({
      ...model,
      cost: 1,
      costPerUnit: 4,
      key: 'fal-ai/flux/dev',
      pricingType: 'per-megapixel',
      provider: 'fal',
    });
    const tall = await service.estimate({
      ...input,
      height: 1920,
      modelKey: 'fal-ai/flux/dev',
      width: 1080,
    });
    const viaDimensions = await service.estimate({
      ...input,
      dimensions: { height: 1920, width: 1080 },
      modelKey: 'fal-ai/flux/dev',
    });
    expect(tall).toEqual(viaDimensions);
  });
  it('prices a MAI-Image edit at the size fal renders, not the raw source size', async () => {
    validateModelForOrg.mockResolvedValue({
      ...model,
      category: ModelCategory.IMAGE_EDIT,
      cost: 1,
      costPerUnit: 4,
      key: MODEL_KEYS.FAL_MAI_IMAGE_2_7_EDIT,
      pricingType: 'per-megapixel',
      provider: 'fal',
    });
    const raw = await service.estimate({
      category: 'image-edit',
      height: 3000,
      modelKey: MODEL_KEYS.FAL_MAI_IMAGE_2_7_EDIT,
      organizationId: 'org-1',
      width: 4000,
    });
    // 4000x3000 is over fal's 4,194,304 pixel limit; admission bills 2352x1760.
    const fitted = await service.estimate({
      category: 'image-edit',
      height: 1760,
      modelKey: MODEL_KEYS.FAL_MAI_IMAGE_2_7_EDIT,
      organizationId: 'org-1',
      width: 2352,
    });
    expect(raw).toEqual(fitted);
    expect(raw).toMatchObject({ isAvailable: true });
  });
  it('rejects an empty aspect ratio at the DTO boundary', async () => {
    const dto = Object.assign(new EstimateGenerationCreditsDto(), {
      aspectRatio: '',
      category: 'image',
      prompt: 'Car',
    });
    expect(
      (await validate(dto)).some((error) => error.property === 'aspectRatio'),
    ).toBe(true);
  });
  it.each([0, 9, 1.5, Number.NaN, Infinity])(
    'rejects invalid output count %s at service and DTO boundaries',
    async (outputs) => {
      await expect(service.estimate({ ...input, outputs })).rejects.toThrow(
        'Outputs must be an integer',
      );
      const dto = Object.assign(new EstimateGenerationCreditsDto(), {
        prompt: 'Car',
        category: 'image',
        outputs,
      });
      expect(
        (await validate(dto)).some((error) => error.property === 'outputs'),
      ).toBe(true);
      expect(selectModel).not.toHaveBeenCalled();
    },
  );
});

describe('reference URL quote validation', () => {
  it('accepts local storage URLs without fetching them', async () => {
    const dto = Object.assign(new EstimateGenerationCreditsDto(), {
      category: 'image',
      modelKey: 'openai/gpt-image-2',
      referenceUrls: ['http://minio:9000/image.png'],
    });
    expect(await validate(dto)).toEqual([]);
  });
});
