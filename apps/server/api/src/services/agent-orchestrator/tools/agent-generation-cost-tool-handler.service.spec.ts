import {
  billableProfile,
  testModelCreditQuote,
} from '@api/helpers/utils/credits/model-billable-quote.fixture';
import { AgentGenerationCostToolHandler } from '@api/services/agent-orchestrator/tools/agent-generation-cost-tool-handler.service';
import type { ToolExecutionContext } from '@api/services/agent-orchestrator/tools/agent-tool-executor.service';
import inputSchema from '@api/services/prompt-builder/builders/replicate/fixtures/kling-v4.5-preview.input.json';
import { buildGenericVideoPrompt } from '@api/services/prompt-builder/builders/replicate/replicate-generic-video.util';
import type { PromptBuilderParams } from '@api/services/prompt-builder/interfaces/prompt-builder-params.interface';
import { AgentGenerationEstimateService } from '@api/services/router/agent-generation-estimate.service';
import { testMediaTaskModel } from '@api/services/router/media-task-model.fixture';
import { ModelCategory } from '@genfeedai/contracts';
import { MODEL_KEYS } from '@genfeedai/contracts/constants';
import { AgentGenerationQuoteUnavailableReason } from '@genfeedai/contracts/interfaces';
import {
  applyMargin,
  quoteModelBillablePricing,
  setRuntimeMarginMultiplier,
} from '@genfeedai/pricing';
import { BadRequestException } from '@nestjs/common';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const ctx = {
  brandId: 'brand-1',
  organizationId: 'org-1',
  userId: 'user-1',
} as ToolExecutionContext;

const NANO_BANANA_2_LITE = 'google/nano-banana-2-lite';

function configuredProviderRow(overrides: Record<string, unknown> = {}) {
  return {
    category: ModelCategory.IMAGE,
    cost: 0,
    isActive: true,
    isDeleted: false,
    isFree: false,
    key: NANO_BANANA_2_LITE,
    organizationId: null,
    pricingType: 'flat',
    provider: 'replicate',
    providerCostUsd: 0.04,
    ...overrides,
  };
}

function setup(options?: {
  buildPrompt?: (
    _model: string,
    params: PromptBuilderParams,
  ) => Promise<unknown>;
  balance?: number | Error;
  estimateSpeech?: ReturnType<typeof vi.fn>;
  lengthRefusal?: unknown;
  personal?: Parameters<typeof testMediaTaskModel>[1];
  picked?: Parameters<typeof testMediaTaskModel>[2];
  resolveModelKey?: ReturnType<typeof vi.fn>;
  row?: unknown;
  selectModel?: ReturnType<typeof vi.fn>;
}) {
  const balance = options?.balance ?? 42;
  const row =
    options && 'row' in options ? options.row : configuredProviderRow();
  const creditsUtilsService = {
    getOrganizationCreditsBalance: vi.fn(async () => {
      if (balance instanceof Error) throw balance;
      return balance;
    }),
  };
  const validateModelForOrg = vi.fn(async () => row);
  const selectModel = options?.selectModel ?? vi.fn();
  const estimateSpeech = options?.estimateSpeech ?? vi.fn();
  const resolveModelKey = options?.resolveModelKey ?? vi.fn();
  const logger = { error: vi.fn(), warn: vi.fn() };
  const estimateService = new AgentGenerationEstimateService(
    { resolveModelKey, selectModel } as never,
    { validateModelForOrg } as never,
    logger as never,
    testModelCreditQuote({ findOne: async () => row } as never),
    { buildPrompt: options?.buildPrompt ?? vi.fn() } as never,
    testMediaTaskModel({}, {}, options?.picked),
  );
  return {
    creditsUtilsService,
    estimateService,
    handler: new AgentGenerationCostToolHandler(
      creditsUtilsService as never,
      estimateService,
      { estimateSpeech } as never,
      testMediaTaskModel({}, options?.personal, options?.picked),
      { refusal: async () => options?.lengthRefusal ?? null } as never,
    ),
    estimateSpeech,
    logger,
    resolveModelKey,
    selectModel,
    validateModelForOrg,
  };
}

describe('AgentGenerationCostToolHandler', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    setRuntimeMarginMultiplier(1);
  });

  it('passes both usage bounds to the generation cost tool', async () => {
    const { estimateService, handler } = setup();
    vi.spyOn(estimateService, 'estimate').mockResolvedValue({
      credits: 6,
      estimatedCredits: 6,
      maximumCredits: 6,
      isAvailable: true,
      modelKey: NANO_BANANA_2_LITE,
    });
    const result = await handler.execute(
      { modelKey: NANO_BANANA_2_LITE, type: 'image' },
      ctx,
    );
    expect(result.data?.estimate).toMatchObject({
      credits: 6,
      estimatedCredits: 6,
      maximumCredits: 6,
      status: 'estimated',
    });
  });
  it('#6199: a model admission quotes from configured provider USD gets the same estimate', async () => {
    const { handler } = setup();
    // The quote admission charges for this exact profile.
    const admission = quoteModelBillablePricing(
      billableProfile({
        key: NANO_BANANA_2_LITE,
        cost: 0,
        providerCostUsd: 0.04,
      }),
      { modelKey: NANO_BANANA_2_LITE, provider: 'replicate' },
      1,
      new Date().toISOString(),
    );
    if (admission.status !== 'priced') throw new Error(admission.reason);
    expect(admission.snapshot.credits).toBe(applyMargin(0.04, 1));

    const result = await handler.execute(
      { modelKey: NANO_BANANA_2_LITE, type: 'image' },
      ctx,
    );

    expect(result).toEqual({
      creditsUsed: 0,
      data: {
        balance: 42,
        estimate: { credits: admission.snapshot.credits, status: 'estimated' },
      },
      success: true,
    });
  });

  it('#12695: quotes a video at the model default resolution when the caller names none', async () => {
    const { estimateService, handler } = setup();
    const estimate = vi.spyOn(estimateService, 'estimate').mockResolvedValue({
      credits: 177,
      isAvailable: true,
      modelKey: MODEL_KEYS.REPLICATE_KWAIVGI_KLING_V4,
    } as never);

    await handler.execute(
      {
        aspectRatio: '9:16',
        duration: 5,
        modelKey: MODEL_KEYS.REPLICATE_KWAIVGI_KLING_V4,
        type: 'video',
      },
      ctx,
    );

    expect(estimate).toHaveBeenCalledWith(
      expect.objectContaining({ resolution: '1080p' }),
    );
  });

  it('#12695: keeps the caller resolution on a video quote', async () => {
    const { estimateService, handler } = setup();
    const estimate = vi.spyOn(estimateService, 'estimate').mockResolvedValue({
      credits: 118,
      isAvailable: true,
      modelKey: MODEL_KEYS.REPLICATE_KWAIVGI_KLING_V4,
    } as never);

    await handler.execute(
      {
        modelKey: MODEL_KEYS.REPLICATE_KWAIVGI_KLING_V4,
        resolution: '720p',
        type: 'video',
      },
      ctx,
    );

    expect(estimate).toHaveBeenCalledWith(
      expect.objectContaining({ resolution: '720p' }),
    );
  });

  describe('#13592: video resolution the model cannot run', () => {
    const KLING_4_5 = MODEL_KEYS.FAL_KLING_V4_5_PREVIEW;
    const KLING_4 = MODEL_KEYS.REPLICATE_KWAIVGI_KLING_V4;
    const USD_PER_SECOND = { '480p': 0.1, '720p': 0.2, '1080p': 0.4 };
    const videoRow = (key: string) =>
      configuredProviderRow({
        category: ModelCategory.VIDEO,
        key,
        providerCostUsd: null,
        rateVersion: 'test-v1',
        reviewedPricing: {
          currency: 'USD',
          rates: Object.entries(USD_PER_SECOND).map(
            ([resolution, unitPriceUsd]) => ({
              component: 'generation',
              isPerOutput: true,
              unit: 'second',
              unitPriceUsd,
              when: { resolution },
            }),
          ),
          reviewStatus: 'approved',
          sourceUrl: 'https://example.test/fictional',
          verifiedAt: new Date().toISOString(),
          version: 'test-v1',
        },
      });
    const quote = (modelKey: string, resolution: string) =>
      setup({ row: videoRow(modelKey) }).handler.execute(
        { duration: 5, modelKey, resolution, type: 'video' },
        ctx,
      );

    it.each([
      [undefined, USD_PER_SECOND['1080p']],
      ['480p', USD_PER_SECOND['480p']],
    ] as const)(
      'quotes a registry video at its provider default or requested resolution %s',
      async (resolution, rate) => {
        const modelKey = 'kwaivgi/kling-v4.5-preview';
        const { handler } = setup({
          row: { ...videoRow(modelKey), providerInputSchema: inputSchema },
          buildPrompt: async (_, params) => ({
            input: buildGenericVideoPrompt(params, params.prompt),
          }),
        });
        const result = await handler.execute(
          { type: 'video', modelKey, duration: 10, resolution },
          ctx,
        );
        expect(result.data?.estimate).toEqual({
          status: 'estimated',
          credits: applyMargin(10 * rate, 1),
        });
      },
    );

    describe('#14408: Kling 4.5 always returns sound', () => {
      const soundRow = configuredProviderRow({
        category: ModelCategory.VIDEO,
        key: KLING_4_5,
        providerCostUsd: null,
        rateVersion: 'test-v1',
        reviewedPricing: {
          currency: 'USD',
          rates: [
            [true, 0.4],
            [false, 0.1],
          ].map(([isWithSound, unitPriceUsd]) => ({
            component: 'generation',
            isPerOutput: true,
            unit: 'second',
            unitPriceUsd,
            when: { audio: isWithSound },
          })),
          reviewStatus: 'approved',
          sourceUrl: 'https://example.test/fictional',
          verifiedAt: new Date().toISOString(),
          version: 'test-v1',
        } as never,
      });
      const estimateWith = async (audio: object) =>
        (
          await setup({ row: soundRow }).handler.execute(
            { duration: 5, modelKey: KLING_4_5, type: 'video', ...audio },
            ctx,
          )
        ).data?.estimate;

      it('prices the clip with sound when audio is left unset', async () => {
        expect(await estimateWith({})).toEqual({
          credits: applyMargin(0.4 * 5, 1),
          status: 'estimated',
        });
      });

      it('refuses audio off and says why', async () => {
        expect(await estimateWith({ isAudioEnabled: false })).toEqual({
          credits: null,
          status: 'unavailable',
          unavailableDetail:
            'This model always generates sound. Choose a model with an audio switch to mute it.',
          unavailableReason:
            AgentGenerationQuoteUnavailableReason.MISSING_SETTING,
        });
      });
    });

    it('refuses 720p on Kling 4.5 and lists what it supports', async () => {
      expect((await quote(KLING_4_5, '720p')).data?.estimate).toEqual({
        credits: null,
        status: 'unavailable',
        unavailableDetail:
          'This model does not support the requested resolution; use one of 480p, 1080p.',
        unavailableReason:
          AgentGenerationQuoteUnavailableReason.MISSING_SETTING,
      });
    });

    it.each([
      [KLING_4_5, '1080p', USD_PER_SECOND['1080p']],
      [KLING_4_5, '1080P', USD_PER_SECOND['1080p']],
      [KLING_4_5, '480p', USD_PER_SECOND['480p']],
      [KLING_4, '720p', USD_PER_SECOND['720p']],
    ])('quotes %s at %s', async (modelKey, resolution, usdPerSecond) => {
      expect((await quote(modelKey, resolution)).data?.estimate).toEqual({
        credits: applyMargin(usdPerSecond * 5, 1),
        status: 'estimated',
      });
    });

    it('moves Auto on to a model that runs the resolution', async () => {
      expect(await quoteAuto([KLING_4_5, KLING_4])).toEqual({
        credits: applyMargin(USD_PER_SECOND['720p'] * 5, 1),
        isAutoPick: true,
        modelKey: KLING_4,
        status: 'estimated',
      });
    });

    it('explains the first pick when no Auto candidate runs the resolution', async () => {
      expect(await quoteAuto([KLING_4_5])).toEqual({
        credits: null,
        modelKey: KLING_4_5,
        status: 'unavailable',
        unavailableDetail: expect.stringContaining('480p, 1080p'),
        unavailableReason:
          AgentGenerationQuoteUnavailableReason.MISSING_SETTING,
      });
    });

    /** A 720p Auto quote over `ranked`, best first, as the router excludes. */
    async function quoteAuto(ranked: string[]) {
      const estimateService = new AgentGenerationEstimateService(
        {
          selectModel: async ({
            excludedModelKeys,
          }: {
            excludedModelKeys: readonly string[];
          }) => {
            const key = ranked.find(
              (item) => !excludedModelKeys.includes(item),
            );
            if (!key) throw new BadRequestException('No model left');
            return { modelDetails: { key } };
          },
        } as never,
        { validateModelForOrg: async (key: string) => videoRow(key) } as never,
        { error: vi.fn(), warn: vi.fn() } as never,
        testModelCreditQuote({
          findOne: async ({ key }: { key: string }) => videoRow(key),
        } as never),
        { buildPrompt: vi.fn() } as never,
        testMediaTaskModel(),
      );
      const handler = new AgentGenerationCostToolHandler(
        { getOrganizationCreditsBalance: async () => 42 } as never,
        estimateService,
        {} as never,
        testMediaTaskModel(),
        { refusal: async () => null } as never,
      );
      const result = await handler.execute(
        {
          duration: 5,
          modelKey: 'auto',
          prompt: 'Launch video',
          resolution: '720p',
          type: 'video',
        },
        ctx,
      );
      return result.data?.estimate;
    }
  });

  it('gives the reason, not a price, for a clip longer than any model makes', async () => {
    const { handler, selectModel } = setup({
      lengthRefusal: { creditsUsed: 0, error: 'too long', success: false },
    });

    const result = await handler.execute(
      { duration: 60, modelKey: 'auto', prompt: 'A film', type: 'video' },
      ctx,
    );

    expect(result.data?.estimate).toMatchObject({
      credits: null,
      status: 'unavailable',
      unavailableDetail: 'too long',
    });
    expect(selectModel).not.toHaveBeenCalled();
  });

  it('keeps a numeric zero balance', async () => {
    const { handler } = setup({ balance: 0 });
    const result = await handler.execute(
      { modelKey: NANO_BANANA_2_LITE, type: 'image' },
      ctx,
    );
    expect(result).toMatchObject({
      creditsUsed: 0,
      data: { balance: 0, estimate: { credits: 4, status: 'estimated' } },
      success: true,
    });
  });

  it('returns a null balance when the wallet read fails', async () => {
    const { handler } = setup({ balance: new Error('wallet down') });
    const result = await handler.execute(
      { modelKey: NANO_BANANA_2_LITE, type: 'image' },
      ctx,
    );
    expect(result.success).toBe(true);
    expect(result.data?.balance).toBeNull();
    expect(result.data?.balance).not.toBe(0);
  });

  describe('Auto model', () => {
    function routeTo(key: string) {
      return vi.fn(async () => ({ modelDetails: { key } }));
    }

    it('prices the model the router picks for the prompt, as it prices that model named', async () => {
      const selectModel = routeTo(NANO_BANANA_2_LITE);
      const { handler } = setup({ selectModel });
      const named = await handler.execute(
        { modelKey: NANO_BANANA_2_LITE, type: 'image' },
        ctx,
      );
      for (const modelKey of [undefined, 'auto', 'Auto']) {
        const result = await handler.execute(
          { modelKey, prompt: 'a red bicycle', type: 'image' },
          ctx,
        );
        expect(result.data?.estimate).toEqual({
          ...(named.data?.estimate as object),
          isAutoPick: true,
          modelKey: NANO_BANANA_2_LITE,
        });
      }
      expect(selectModel).toHaveBeenCalledWith(
        expect.objectContaining({
          category: ModelCategory.IMAGE,
          organizationId: 'org-1',
          prompt: 'a red bicycle',
        }),
      );
    });

    it('routes on the speech, image and priority generate routes on', async () => {
      const selectModel = routeTo(NANO_BANANA_2_LITE);
      const { handler } = setup({ selectModel });
      await handler.execute(
        {
          hasImageInput: true,
          prompt: 'a founder talks to the camera',
          speech: 'We built this in a week',
          type: 'video',
        },
        {
          ...ctx,
          generationPriority: 'cost',
          strategyId: 'strategy-1',
        } as ToolExecutionContext,
      );
      expect(selectModel).toHaveBeenLastCalledWith(
        expect.objectContaining({
          hasImageInput: true,
          prioritize: 'cost',
          speech: 'We built this in a week',
        }),
      );
      await handler.execute({ prompt: 'a red bicycle', type: 'video' }, ctx);
      expect(selectModel).toHaveBeenLastCalledWith(
        expect.objectContaining({
          hasImageInput: false,
          prioritize: 'balanced',
          speech: undefined,
        }),
      );
    });

    it('names the model it priced', async () => {
      const { handler } = setup({ selectModel: routeTo(NANO_BANANA_2_LITE) });
      const result = await handler.execute(
        { prompt: 'a red bicycle', type: 'image' },
        ctx,
      );
      expect(result.data?.estimate).toMatchObject({
        credits: 4,
        isAutoPick: true,
        modelKey: NANO_BANANA_2_LITE,
        status: 'estimated',
      });
    });

    it('prices an Auto image edit from the editing default without a prompt', async () => {
      const key = MODEL_KEYS.FAL_MAI_IMAGE_2_7_EDIT;
      const resolveModelKey = vi.fn(async () => ({ key }));
      const { handler, selectModel } = setup({
        resolveModelKey,
        row: {
          category: ModelCategory.IMAGE_EDIT,
          cost: 1,
          costPerUnit: 4,
          isActive: true,
          isDeleted: false,
          key,
          organizationId: null,
          pricingType: 'per-megapixel',
          provider: 'fal',
        },
      });
      const named = await handler.execute(
        { modelKey: key, type: 'image-edit' },
        ctx,
      );
      const auto = await handler.execute({ type: 'image-edit' }, ctx);
      expect(selectModel).not.toHaveBeenCalled();
      expect(resolveModelKey).toHaveBeenCalledWith({
        category: ModelCategory.IMAGE_EDIT,
        organizationId: 'org-1',
      });
      expect(named.data?.estimate).toMatchObject({ status: 'estimated' });
      expect(auto.data?.estimate).toEqual({
        ...(named.data?.estimate as object),
        isAutoPick: true,
        modelKey: key,
      });
    });

    it('asks for a prompt instead of routing without one', async () => {
      const selectModel = routeTo(NANO_BANANA_2_LITE);
      const { handler, validateModelForOrg } = setup({ selectModel });
      for (const params of [
        { type: 'video' },
        { modelKey: 'auto', type: 'image' },
        { prompt: '   ', type: 'image' },
      ]) {
        const result = await handler.execute(params, ctx);
        expect(result.data?.estimate).toEqual({
          credits: null,
          status: 'unavailable',
          unavailableDetail:
            'Pass prompt so the router can pick the model to price, or pass modelKey.',
          unavailableReason:
            AgentGenerationQuoteUnavailableReason.INSUFFICIENT_INPUT,
        });
      }
      expect(selectModel).not.toHaveBeenCalled();
      expect(validateModelForOrg).not.toHaveBeenCalled();
    });

    it('does not guess a price when the router pick has none', async () => {
      const { handler } = setup({
        row: configuredProviderRow({ cost: 0, providerCostUsd: null }),
        selectModel: routeTo(NANO_BANANA_2_LITE),
      });
      const result = await handler.execute(
        { prompt: 'a red bicycle', type: 'image' },
        ctx,
      );
      expect(result.data?.estimate).toMatchObject({
        credits: null,
        status: 'unavailable',
        unavailableReason:
          AgentGenerationQuoteUnavailableReason.PRICING_UNRESOLVED,
      });
    });

    it('does not use the prompt when a model is named', async () => {
      const { handler, selectModel } = setup();
      const result = await handler.execute(
        {
          modelKey: NANO_BANANA_2_LITE,
          prompt: 'a red bicycle',
          type: 'image',
        },
        ctx,
      );
      expect(selectModel).not.toHaveBeenCalled();
      expect(result.data?.estimate).not.toHaveProperty('isAutoPick');
    });
  });

  describe('voice', () => {
    const voiceParams = { text: 'Hello there', type: 'voice', voiceId: 'v-1' };

    it('prices speech from the same path generation admits with', async () => {
      const estimateSpeech = vi.fn(async () => ({
        billingMode: 'platform',
        characters: 11,
        credits: 3,
        modelKey: 'elevenlabs/flash',
      }));
      const { handler } = setup({ estimateSpeech });
      const result = await handler.execute(voiceParams, ctx);
      expect(estimateSpeech).toHaveBeenCalledWith(
        { brandId: 'brand-1', organizationId: 'org-1' },
        { text: 'Hello there', voiceId: 'v-1' },
      );
      expect(result.data).toEqual({
        balance: 42,
        estimate: {
          billingMode: 'platform',
          credits: 3,
          isAutoPick: true,
          modelKey: 'elevenlabs/flash',
          status: 'estimated',
        },
      });
    });

    it("quotes the member's own saved voice model", async () => {
      const estimateSpeech = vi.fn(async () => ({
        billingMode: 'platform',
        characters: 11,
        credits: 3,
        modelKey: 'elevenlabs/eleven_v4',
      }));
      const { handler } = setup({
        estimateSpeech,
        personal: { voice: 'elevenlabs/eleven_v4' },
      });
      await handler.execute(voiceParams, ctx);
      expect(estimateSpeech).toHaveBeenCalledWith(
        { brandId: 'brand-1', organizationId: 'org-1' },
        {
          model: 'elevenlabs/eleven_v4',
          text: 'Hello there',
          voiceId: 'v-1',
        },
      );
    });

    it('prices the voice model picked in the conversation', async () => {
      const estimateSpeech = vi.fn(async () => ({
        billingMode: 'platform',
        characters: 11,
        credits: 2,
        modelKey: 'elevenlabs/eleven_v4_turbo',
      }));
      const { handler } = setup({
        estimateSpeech,
        personal: { voice: 'elevenlabs/eleven_v4' },
        picked: { voice: 'elevenlabs/eleven_v4_turbo' },
      });
      await handler.execute(voiceParams, { ...ctx, threadId: 'thread-1' });
      expect(estimateSpeech).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({ model: 'elevenlabs/eleven_v4_turbo' }),
      );
    });

    it('reports zero credits when the organization own provider key pays', async () => {
      const estimateSpeech = vi.fn(async () => ({
        billingMode: 'byok',
        characters: 11,
        credits: 0,
        modelKey: 'elevenlabs/flash',
      }));
      const { handler } = setup({ estimateSpeech });
      const result = await handler.execute(voiceParams, ctx);
      expect(result.data?.estimate).toMatchObject({
        billingMode: 'byok',
        credits: 0,
        status: 'estimated',
      });
    });

    it.each([
      { text: 'Hello there', type: 'voice' },
      { type: 'voice', voiceId: 'v-1' },
      { text: '  ', type: 'voice', voiceId: 'v-1' },
    ])('asks for text and voiceId when one is missing', async (params) => {
      const { estimateSpeech, handler } = setup();
      const result = await handler.execute(params, ctx);
      expect(estimateSpeech).not.toHaveBeenCalled();
      expect(result.data?.estimate).toMatchObject({
        credits: null,
        status: 'unavailable',
        unavailableReason:
          AgentGenerationQuoteUnavailableReason.INSUFFICIENT_INPUT,
      });
    });

    it('names the setting that blocked the quote', async () => {
      const estimateSpeech = vi.fn(async () => {
        throw new BadRequestException(
          'Choose a voice from your Library, or import it from your ElevenLabs account first.',
        );
      });
      const { handler } = setup({ estimateSpeech });
      const result = await handler.execute(voiceParams, ctx);
      expect(result.data?.estimate).toEqual({
        credits: null,
        status: 'unavailable',
        unavailableDetail:
          'Choose a voice from your Library, or import it from your ElevenLabs account first.',
        unavailableReason:
          AgentGenerationQuoteUnavailableReason.MISSING_SETTING,
      });
    });
  });

  it('returns unavailable with a reason for a bad request and still returns the balance', async () => {
    const { handler, validateModelForOrg } = setup({ balance: 9 });
    const result = await handler.execute({ type: 'voice' }, ctx);
    expect(validateModelForOrg).not.toHaveBeenCalled();
    expect(result).toMatchObject({
      creditsUsed: 0,
      data: {
        balance: 9,
        estimate: {
          credits: null,
          status: 'unavailable',
          unavailableReason:
            AgentGenerationQuoteUnavailableReason.INSUFFICIENT_INPUT,
        },
      },
      success: true,
    });
  });

  it('quotes Auto music as the registry default and an explicit Lyria key the same way', async () => {
    const resolveModelKey = vi.fn(async () => ({
      key: MODEL_KEYS.FAL_LYRIA3_PRO,
    }));
    const { handler, selectModel } = setup({
      resolveModelKey,
      row: configuredProviderRow({
        category: ModelCategory.MUSIC,
        cost: 27,
        key: MODEL_KEYS.FAL_LYRIA3_PRO,
        provider: 'fal',
        providerCostUsd: 0.08,
      }),
    });
    const auto = await handler.execute({ type: 'music' }, ctx);
    const explicit = await handler.execute(
      { modelKey: MODEL_KEYS.FAL_LYRIA3_PRO, outputs: 1, type: 'music' },
      ctx,
    );
    expect(selectModel).not.toHaveBeenCalled();
    expect(resolveModelKey).toHaveBeenCalledWith({
      category: ModelCategory.MUSIC,
      organizationId: 'org-1',
    });
    expect(explicit.data?.estimate).toEqual({
      credits: applyMargin(0.08, 1),
      status: 'estimated',
    });
    expect(auto.data?.estimate).toEqual({
      ...(explicit.data?.estimate as object),
      isAutoPick: true,
      modelKey: MODEL_KEYS.FAL_LYRIA3_PRO,
    });
  });

  it('reports MODEL_UNAVAILABLE when the model is missing', async () => {
    const { handler } = setup({ row: null });
    const result = await handler.execute(
      { modelKey: 'replicate/missing', type: 'image' },
      ctx,
    );
    expect(result.data).toMatchObject({
      balance: 42,
      estimate: {
        credits: null,
        status: 'unavailable',
        unavailableReason:
          AgentGenerationQuoteUnavailableReason.MODEL_UNAVAILABLE,
      },
    });
  });

  it('reports PRICING_UNRESOLVED when admission has no exact tariff', async () => {
    const { handler } = setup({
      row: configuredProviderRow({ cost: 0, providerCostUsd: null }),
    });
    const result = await handler.execute(
      { modelKey: NANO_BANANA_2_LITE, type: 'image' },
      ctx,
    );
    expect(result.data?.estimate).toMatchObject({
      status: 'unavailable',
      unavailableReason:
        AgentGenerationQuoteUnavailableReason.PRICING_UNRESOLVED,
    });
  });

  it('rejects an invalid output count as a missing setting', async () => {
    const { handler } = setup();
    const result = await handler.execute(
      { modelKey: NANO_BANANA_2_LITE, outputs: 99, type: 'image' },
      ctx,
    );
    expect(result.data?.estimate).toMatchObject({
      status: 'unavailable',
      unavailableReason: AgentGenerationQuoteUnavailableReason.MISSING_SETTING,
    });
  });
});
