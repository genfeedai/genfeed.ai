import { ModelCreditQuoteService } from '@api/collections/models/services/model-credit-quote.service';
import { ModelsService } from '@api/collections/models/services/models.service';
import { findModelProviderOfferQuote } from '@api/collections/models/utils/model-provider-offer-quote.util';
import { prepareRoutedVideoInput } from '@api/collections/videos/services/video-generation-routed-offer.util';
import { BEATAPI_VIDEO_INPUTS } from '@api/seeds/fixtures/beatapi-rate-schemas';
import { HEYGEN_SCHEMA_FIXTURES } from '@api/seeds/fixtures/heygen-rate-schemas';
import {
  FAL_HAPPY_WAN_IMAGE_INPUT_SCHEMA,
  FAL_HAPPY_WAN_REFERENCE_INPUT_SCHEMA,
  FAL_HAPPY_WAN_TEXT_INPUT_SCHEMA,
  FLIQ_SEEDANCE_FAST_INPUT_SCHEMA,
  FLIQ_SEEDANCE_INPUT_SCHEMA,
  FLIQ_SEEDREAM_INPUT_SCHEMA,
  MEDIA_OFFER_REGISTRATIONS,
} from '@api/seeds/model-provider-offers.seed';
import kling45Input from '@api/services/prompt-builder/builders/replicate/fixtures/kling-v4.5-preview.input.json';
import {
  DEFAULT_GENERATION_MARGIN_MULTIPLIER,
  findReviewedRateSheetEntry,
  quoteModelBillableCompletion,
  setRuntimeMarginMultiplier,
} from '@genfeedai/pricing';
import { createMockLogger } from '@libs/logger/logger.mock';
import { asPrismaService } from '@libs/prisma/prisma.mock';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import falKlingSchemas from './fixtures/fal-kling-v3-input-schemas.json';

function registration(id: string, provider: string, price: number) {
  const endpoint = `${provider}/video`;
  return {
    id,
    key: endpoint,
    endpoint,
    provider,
    organizationId: null,
    category: 'video',
    isActive: true,
    isDeleted: false,
    isFree: false,
    pricingType: 'per-second',
    providerCostUsd: null,
    cost: 0,
    costPerUnit: null,
    minCost: null,
    hasResolutionOptions: false,
    hasAudioToggle: false,
    providerSchemaFamily: 'video',
    providerInputSchema: {
      type: 'object',
      properties: { prompt: { type: 'string' }, duration: { type: 'number' } },
      required: ['prompt', 'duration'],
      additionalProperties: false,
    },
    reviewedProviderContractVersion: 'v1',
    pendingProviderContractVersion: null,
    providerContracts: [
      {
        provider,
        endpoint,
        version: 'v1',
        reviewStatus: 'approved',
        mappingStatus: 'supported',
        pricing: {
          sourceUrl: `https://${provider}.example/prices`,
          verifiedAt: '2026-10-01T00:00:00Z',
          currency: 'USD',
          rates: [
            {
              component: 'video',
              unit: 'second',
              unitPriceUsd: price,
              when: {},
            },
          ],
        },
        conditionalDimensions: {},
        discoveredAt: new Date('2026-10-01'),
        lastSeenAt: new Date('2026-10-01'),
      },
    ],
  };
}
function fixture() {
  const primary = registration('primary', 'replicate', 0.2);
  const cheaper = registration('cheaper', 'fal', 0.1);
  const offers = [primary, cheaper].map((executionModel, priority) => ({
    id: executionModel.id,
    executionModel,
    isActive: true,
    priority,
  }));
  const model = {
    ...primary,
    pinnedProvider: null as string | null,
    providerOffers: offers,
  };
  const findFirst = vi.fn().mockResolvedValue(model);
  const findMany = vi.fn().mockResolvedValue([]);
  const prisma = asPrismaService({
    model: { findFirst },
    providerRoutingSetting: { findMany },
  });
  const quote = () =>
    findModelProviderOfferQuote(prisma, primary.key, 'org-1', {
      duration: 8,
      providerInput: { duration: 8, prompt: 'A sunrise' },
    });
  return { model, offers, primary, cheaper, findMany, quote };
}
beforeEach(() => setRuntimeMarginMultiplier(3.33));
describe('logical model provider routing', () => {
  it('chooses the cheapest compatible reviewed provider while keeping the logical key', async () => {
    const f = fixture();
    const profile = await f.quote();
    expect(profile).toMatchObject({
      key: f.primary.key,
      provider: 'fal',
      routedDispatch: { offerId: 'cheaper', endpoint: 'fal/video' },
    });
  });
  it('honors a pin even when that provider is more expensive', async () => {
    const f = fixture();
    f.model.pinnedProvider = 'replicate';
    expect((await f.quote())?.provider).toBe('replicate');
  });
  it('excludes disabled offers and globally disabled providers', async () => {
    const f = fixture();
    f.findMany.mockResolvedValue([{ provider: 'fal', isActive: false }]);
    expect((await f.quote())?.provider).toBe('replicate');
    f.findMany.mockResolvedValue([]);
    f.offers[1].isActive = false;
    expect((await f.quote())?.provider).toBe('replicate');
  });
  it('does not escape a disabled provider pin', async () => {
    const f = fixture();
    f.model.pinnedProvider = 'fal';
    f.offers[1].isActive = false;
    await expect(f.quote()).rejects.toMatchObject({
      response: { code: 'PRICING_UNAVAILABLE' },
    });
  });
  it('never picks a standby offer on price, only as the fallback', async () => {
    const { cheaper, model, quote } = fixture();
    model.key = 'fal-ai/gpt-image-2.6-flare';
    cheaper.key = 'openai/gpt-image-2.6-flare';

    expect((await quote())?.routedDispatch).toMatchObject({
      provider: 'replicate',
      fallback: { provider: 'fal' },
    });
  });
  it('refuses instead of charging the standby price when the main offer has no price', async () => {
    const { cheaper, model, primary, quote } = fixture();
    model.key = 'fal-ai/gpt-image-2.6-flare';
    Object.assign(primary.providerContracts[0].pricing.rates[0], {
      when: { resolution: '4k' },
    });
    cheaper.key = 'openai/gpt-image-2.6-flare';

    await expect(quote()).rejects.toMatchObject({
      response: { code: 'PRICING_UNAVAILABLE' },
    });
  });
  it('leaves a main offer without reviewed rates on its catalog price', async () => {
    const { cheaper, model, primary, quote } = fixture();
    model.key = 'fal-ai/gpt-image-2.6-flare';
    primary.providerContracts = [];
    cheaper.key = 'openai/gpt-image-2.6-flare';

    // The same answer as for a model with no offers at all.
    expect(await quote()).toBeUndefined();
  });
  it('rejects an incompatible input instead of dropping a requested feature', async () => {
    const f = fixture();
    f.cheaper.providerInputSchema.properties = {
      prompt: { type: 'string' },
    } as typeof f.cheaper.providerInputSchema.properties;
    expect((await f.quote())?.provider).toBe('replicate');
  });
  it('excludes a provider whose contract has no reviewed rate', async () => {
    const f = fixture();
    f.cheaper.providerContracts = [];
    expect((await f.quote())?.provider).toBe('replicate');
  });
});

describe('Kling v3 routing to fal', () => {
  const PRO_TEXT = 'fal-ai/kling-video/v3/pro/text-to-video';
  const PRO_IMAGE = 'fal-ai/kling-video/v3/pro/image-to-video';

  const REPLICATE_KLING = 'kwaivgi/kling-v3-video';

  /** A registration priced from its real rate-sheet entry. */
  function reviewed(id: string, provider: string, endpoint: string) {
    const offer = registration(id, provider, 0);
    const entry = findReviewedRateSheetEntry(provider, endpoint);
    if (!entry) throw new Error(`missing ${provider} rate for ${endpoint}`);
    offer.key = endpoint;
    offer.endpoint = endpoint;
    offer.providerContracts[0] = {
      ...offer.providerContracts[0],
      endpoint,
      pricing: {
        ...offer.providerContracts[0].pricing,
        rates:
          entry.rates as (typeof offer.providerContracts)[0]['pricing']['rates'],
        ...(entry.variantRules ? { variantRules: entry.variantRules } : {}),
      },
    };
    return offer;
  }

  function falKling(id: string, endpoint: keyof typeof falKlingSchemas) {
    const providerInputSchema: Record<string, unknown> =
      falKlingSchemas[endpoint];
    return { ...reviewed(id, 'fal', endpoint), providerInputSchema };
  }

  function klingFixture() {
    const replicate = reviewed('replicate-kling', 'replicate', REPLICATE_KLING);
    replicate.providerInputSchema = {
      type: 'object',
      properties: {
        aspect_ratio: { type: 'string' },
        duration: { type: 'number' },
        mode: { type: 'string' },
        prompt: { type: 'string' },
        start_image: { type: 'string' },
      },
      required: ['prompt', 'duration'],
      additionalProperties: false,
    } as typeof replicate.providerInputSchema;
    const offers = [
      replicate,
      falKling('fal-pro-text', PRO_TEXT),
      falKling('fal-pro-image', PRO_IMAGE),
    ].map((executionModel, priority) => ({
      id: executionModel.id,
      executionModel,
      isActive: true,
      priority,
    }));
    const prisma = asPrismaService({
      model: {
        findFirst: vi.fn().mockResolvedValue({
          ...replicate,
          pinnedProvider: null,
          providerOffers: offers,
        }),
      },
      providerRoutingSetting: { findMany: vi.fn().mockResolvedValue([]) },
    });
    return (providerInput: Record<string, unknown>) =>
      findModelProviderOfferQuote(prisma, replicate.key, 'org-1', {
        duration: 5,
        providerInput,
      });
  }

  it.each([
    [
      'a text request',
      { aspect_ratio: '16:9', duration: 5, mode: 'pro', prompt: 'Sunrise' },
      PRO_TEXT,
    ],
    [
      'an image request',
      {
        aspect_ratio: '16:9',
        duration: 5,
        mode: 'pro',
        prompt: 'Sunrise',
        start_image: 'https://example.com/start.png',
      },
      PRO_IMAGE,
    ],
  ])(
    'sends %s to the matching fal endpoint with Replicate as the fallback',
    async (_case, providerInput, endpoint) => {
      const quote = klingFixture();

      expect((await quote(providerInput))?.routedDispatch).toMatchObject({
        endpoint,
        // Replicate's Pro rate without audio: 5 s at $0.224.
        fallback: {
          endpoint: REPLICATE_KLING,
          provider: 'replicate',
          providerCostUsd: 1.12,
        },
        provider: 'fal',
      });
    },
  );

  it('keeps a 4K request on Replicate', async () => {
    const quote = klingFixture();

    expect(
      (await quote({ duration: 5, mode: '4k', prompt: 'Sunrise' }))?.provider,
    ).toBe('replicate');
  });
});

describe('reviewed video offers', () => {
  const FLIQ_FAST = 'dreamina-seedance-2-0-fast-260128';
  const FLIQ = 'dreamina-seedance-2-0-260128';

  /** A registration priced from its real rate-sheet entry. */
  function reviewed(id: string, provider: string, endpoint: string) {
    const offer = registration(id, provider, 0);
    const entry = findReviewedRateSheetEntry(provider, endpoint);
    if (!entry) throw new Error(`missing ${provider} rate for ${endpoint}`);
    offer.key = endpoint;
    offer.endpoint = endpoint;
    offer.providerContracts[0] = {
      ...offer.providerContracts[0],
      endpoint,
      pricing: {
        ...offer.providerContracts[0].pricing,
        rates:
          entry.rates as (typeof offer.providerContracts)[0]['pricing']['rates'],
        ...(entry.variantRules ? { variantRules: entry.variantRules } : {}),
      },
    };
    Object.assign(offer.providerContracts[0].pricing, {
      invariantSelectors: ['generate_audio'],
    });
    return offer;
  }

  function fixture(
    replicateEndpoint: string,
    alternative: ReturnType<typeof reviewed>,
    isActive = true,
    others: ReturnType<typeof reviewed>[] = [],
  ) {
    const replicate = reviewed('replicate', 'replicate', replicateEndpoint);
    replicate.providerInputSchema = {
      type: 'object',
      properties: {
        aspect_ratio: { type: 'string' },
        duration: { type: 'integer' },
        generate_audio: { type: 'boolean' },
        prompt: { type: 'string' },
        reference_videos: { type: 'array' },
        resolution: { type: 'string' },
        seed: { type: 'integer' },
      },
      required: ['prompt'],
      additionalProperties: false,
    } as typeof replicate.providerInputSchema;
    const offers = [replicate, alternative, ...others].map(
      (executionModel, priority) => ({
        id: executionModel.id,
        executionModel,
        isActive: true,
        priority,
      }),
    );
    const prisma = asPrismaService({
      model: {
        findFirst: vi.fn().mockResolvedValue({
          ...replicate,
          pinnedProvider: null,
          providerOffers: offers,
        }),
      },
      providerRoutingSetting: {
        findMany: vi
          .fn()
          .mockResolvedValue(
            isActive ? [] : [{ provider: alternative.provider }],
          ),
      },
    });
    return (providerInput: Record<string, unknown>) =>
      findModelProviderOfferQuote(prisma, replicate.key, 'org-1', {
        duration: 5,
        providerInput,
      });
  }

  function beatApiOffer(endpoint: keyof typeof BEATAPI_VIDEO_INPUTS) {
    return {
      ...reviewed('beatapi', 'beatapi', endpoint),
      providerInputSchema: BEATAPI_VIDEO_INPUTS[endpoint],
    };
  }

  const beatApiFast = (active = true) =>
    fixture(
      'bytedance/seedance-2.0-fast',
      beatApiOffer('seedance-2-fast'),
      active,
      [
        {
          ...reviewed('fliq', 'fliq', FLIQ_FAST),
          providerInputSchema: FLIQ_SEEDANCE_FAST_INPUT_SCHEMA,
        },
      ],
    );
  const clip = {
    prompt: 'Waves',
    duration: 8,
    resolution: '720p',
    aspect_ratio: '16:9',
  };

  it('quotes the published eight-second output ahead of Fliq and retains Fliq as fallback', async () => {
    const quote = await beatApiFast()(clip);
    expect(quote?.routedDispatch).toMatchObject({
      provider: 'beatapi',
      fallback: { provider: 'fliq', providerCostUsd: 0.968 },
    });
    expect(quote?.preparedProviderInput).toEqual({
      ...clip,
      generate_audio: true,
    });
    expect((await beatApiFast(false)(clip))?.provider).toBe('fliq');
  });

  it.each([
    { duration: 5 },
    { aspect_ratio: '1:1' },
    { seed: 3 },
    { image: 'https://media.example.com/image.png' },
    { reference_videos: ['https://media.example.com/source.mp4'] },
  ])(
    'leaves an unreviewed combination on an existing offer: %o',
    async (overrides) => {
      expect(
        (await beatApiFast()({ ...clip, ...overrides }))?.provider,
      ).not.toBe('beatapi');
    },
  );

  it('requires explicit silent output for Mini and omits its unsupported audio field', async () => {
    const quote = fixture(
      'bytedance/seedance-2.0-mini',
      beatApiOffer('seedance-2-mini'),
    );
    expect((await quote(clip))?.provider).toBe('replicate');
    expect((await quote({ ...clip, generate_audio: true }))?.provider).toBe(
      'replicate',
    );
    expect(
      (await quote({ ...clip, generate_audio: false }))?.preparedProviderInput,
    ).toEqual(clip);
  });

  it('translates the MiniMax ratio and resolution to the reviewed text offer', async () => {
    const quote = fixture('minimax/h3', beatApiOffer('minimax-h3'));
    const routed = await quote({
      prompt: 'Waves',
      duration: 5,
      resolution: '768P',
      ratio: '9:16',
    });
    expect(routed?.routedDispatch).toMatchObject({ provider: 'beatapi' });
    expect(routed?.preparedProviderInput).toEqual({
      prompt: 'Waves',
      duration: 5,
      resolution: '768p',
      aspect_ratio: '9:16',
    });
  });

  const fast = (isActive = true) =>
    fixture(
      'bytedance/seedance-2.0-fast',
      {
        ...reviewed('fliq-fast', 'fliq', FLIQ_FAST),
        providerInputSchema: FLIQ_SEEDANCE_FAST_INPUT_SCHEMA,
      },
      isActive,
    );
  const full = () =>
    fixture('bytedance/seedance-2.0', {
      ...reviewed('fliq', 'fliq', FLIQ),
      providerInputSchema: FLIQ_SEEDANCE_INPUT_SCHEMA,
    });
  const TEXT = {
    aspect_ratio: '16:9',
    duration: 5,
    generate_audio: true,
    prompt: 'Sunrise',
  };

  it.each([
    ['480p', 0.35],
    ['720p', 0.75],
  ])(
    'sends a Seedance 2.0 Fast %s request to Fliq with Replicate ($%s for 5 s) as the fallback',
    async (resolution, replicateCost) => {
      const quote = await fast()({ ...TEXT, resolution });

      expect(quote?.routedDispatch).toMatchObject({
        endpoint: FLIQ_FAST,
        fallback: { provider: 'replicate', providerCostUsd: replicateCost },
        provider: 'fliq',
      });
      expect(quote?.preparedProviderInput).toEqual({
        duration: 5,
        generate_audio: true,
        prompt: 'Sunrise',
        ratio: '16:9',
        resolution,
      });
    },
  );

  it.each(['480p', '720p', '1080p'])(
    'sends a Seedance 2.0 %s request to Fliq',
    async (resolution) => {
      const quote = await full()({ ...TEXT, resolution });

      expect(quote?.routedDispatch).toMatchObject({
        endpoint: FLIQ,
        provider: 'fliq',
      });
    },
  );

  it('keeps a 4k request on Replicate', async () => {
    const quote = await full()({ ...TEXT, resolution: '4k' });

    expect(quote?.provider).toBe('replicate');
  });

  it('keeps a seeded request on Replicate', async () => {
    const quote = await fast()({ ...TEXT, resolution: '720p', seed: 7 });

    expect(quote?.provider).toBe('replicate');
  });

  it('keeps every request on Replicate while Fliq is switched off', async () => {
    const quote = await fast(false)({ ...TEXT, resolution: '720p' });

    expect(quote?.provider).toBe('replicate');
  });
});

describe('Seedream 5.5 routing to Fliq', () => {
  const FAL = 'bytedance/seedream/v5.5/text-to-image';
  const FLIQ = 'dola-seedream-5-5-261028';

  function image(id: string, provider: string, endpoint: string) {
    const offer = registration(id, provider, 0);
    const entry = findReviewedRateSheetEntry(provider, endpoint);
    if (!entry) throw new Error(`missing ${provider} rate for ${endpoint}`);
    offer.key = provider === 'fal' ? 'fal-ai/seedream-5.5' : `fliq/${id}`;
    offer.endpoint = endpoint;
    offer.category = 'image';
    offer.pricingType = 'conditional';
    offer.providerContracts[0] = {
      ...offer.providerContracts[0],
      endpoint,
      pricing: {
        ...offer.providerContracts[0].pricing,
        sourceUrl: entry.sourceUrl,
        ...(entry.invariantSelectors
          ? { invariantSelectors: entry.invariantSelectors }
          : {}),
        rates:
          entry.rates as (typeof offer.providerContracts)[0]['pricing']['rates'],
      },
    };
    return offer;
  }

  function fixture(isFliqActive = true) {
    const fal = image('fal', 'fal', FAL);
    fal.providerInputSchema = {
      type: 'object',
      properties: { prompt: { type: 'string' } },
      required: ['prompt'],
      additionalProperties: false,
    } as typeof fal.providerInputSchema;
    const fliq = {
      ...image('fliq', 'fliq', FLIQ),
      providerInputSchema: FLIQ_SEEDREAM_INPUT_SCHEMA,
    };
    const offers = [fal, fliq].map((executionModel, priority) => ({
      id: executionModel.id,
      executionModel,
      isActive: true,
      priority,
    }));
    const prisma = asPrismaService({
      model: {
        findFirst: vi.fn().mockResolvedValue({
          ...fal,
          pinnedProvider: null,
          providerOffers: offers,
        }),
      },
      providerRoutingSetting: {
        findMany: vi
          .fn()
          .mockResolvedValue(isFliqActive ? [] : [{ provider: 'fliq' }]),
      },
    });
    return (input: { height: number; width: number }) =>
      findModelProviderOfferQuote(prisma, fal.key, 'org-1', {
        ...input,
        outputs: 1,
        requests: 1,
      });
  }

  it('sends a 2K 16:9 request to Fliq at $0.035 with fal as the fallback', async () => {
    const quote = await fixture()({ height: 1440, width: 2560 });

    expect(quote?.routedDispatch).toMatchObject({
      endpoint: FLIQ,
      fallback: { provider: 'fal', providerCostUsd: 0.0525 },
      provider: 'fliq',
    });
    expect(quote?.preparedProviderInput).toEqual({
      size: '2736x1536',
      resolution: '2K',
    });
  });

  it.each([
    ['a thumbnail', 256, 256],
    ['a request over the 2K tier', 3840, 2160],
    ['an unlisted ratio', 3000, 1250],
  ])('keeps %s on fal', async (_label, width, height) => {
    const quote = await fixture()({ height, width });

    expect(quote?.provider).toBe('fal');
  });

  it.each([true, false])(
    'says a picture is too large with Fliq on: %s',
    async (isFliqActive) => {
      await expect(
        fixture(isFliqActive)({ height: 3000, width: 4000 }),
      ).rejects.toThrow('4000 × 3000 is too large');
    },
  );

  it('keeps every request on fal while Fliq is switched off', async () => {
    const quote = await fixture(false)({ height: 1440, width: 2560 });

    expect(quote?.provider).toBe('fal');
  });
});

describe('HappyWan routing between Replicate and fal', () => {
  const REPLICATE = 'alibaba/happywan';
  const FAL_TEXT = 'alibaba/happy-wan/text-to-video';
  const FAL_IMAGE = 'alibaba/happy-wan/image-to-video';
  const FAL_REF = 'alibaba/happy-wan/reference-to-video';

  function happyWanReviewed(id: string, provider: string, endpoint: string) {
    const offer = registration(id, provider, 0);
    const entry = findReviewedRateSheetEntry(provider, endpoint);
    if (!entry) throw new Error(`missing ${provider} rate for ${endpoint}`);
    offer.key = provider === 'replicate' ? endpoint : `fal/${endpoint}`;
    offer.endpoint = endpoint;
    offer.pricingType = 'conditional';
    offer.providerContracts[0] = {
      ...offer.providerContracts[0],
      endpoint,
      pricing: {
        ...offer.providerContracts[0].pricing,
        ...(entry.invariantSelectors
          ? { invariantSelectors: entry.invariantSelectors }
          : {}),
        rates:
          entry.rates as (typeof offer.providerContracts)[0]['pricing']['rates'],
      },
    };
    return offer;
  }

  function fixture(options?: {
    disabledProviders?: string[];
    falDiscountFactor?: number;
  }) {
    const replicate = happyWanReviewed(
      'replicate-happywan',
      'replicate',
      REPLICATE,
    );
    const falOffer = (
      id: string,
      endpoint: string,
      schema: Record<string, unknown>,
    ) => {
      const offer = {
        ...happyWanReviewed(id, 'fal', endpoint),
        providerInputSchema: schema,
      };
      const discount = options?.falDiscountFactor;
      if (discount !== undefined) {
        offer.providerContracts[0] = {
          ...offer.providerContracts[0],
          pricing: {
            ...offer.providerContracts[0].pricing,
            rates: offer.providerContracts[0].pricing.rates.map((rate) => ({
              ...rate,
              unitPriceUsd: rate.unitPriceUsd * discount,
            })),
          },
        };
      }
      return offer;
    };
    const offers = [
      {
        id: 'offer-replicate',
        isActive: true,
        priority: 0,
        executionModel: replicate,
      },
      {
        id: 'offer-fal-text',
        isActive: true,
        priority: 1,
        executionModel: falOffer(
          'fal-happy-text',
          FAL_TEXT,
          FAL_HAPPY_WAN_TEXT_INPUT_SCHEMA,
        ),
      },
      {
        id: 'offer-fal-image',
        isActive: true,
        priority: 2,
        executionModel: falOffer(
          'fal-happy-image',
          FAL_IMAGE,
          FAL_HAPPY_WAN_IMAGE_INPUT_SCHEMA,
        ),
      },
      {
        id: 'offer-fal-ref',
        isActive: true,
        priority: 3,
        executionModel: falOffer(
          'fal-happy-ref',
          FAL_REF,
          FAL_HAPPY_WAN_REFERENCE_INPUT_SCHEMA,
        ),
      },
    ];
    const prisma = asPrismaService({
      model: {
        findFirst: vi.fn().mockResolvedValue({
          ...replicate,
          providerOffers: offers,
        }),
      },
      providerRoutingSetting: {
        findMany: vi.fn().mockResolvedValue(
          (options?.disabledProviders ?? []).map((provider) => ({
            provider,
          })),
        ),
      },
    });
    return (providerInput: Record<string, unknown>) =>
      findModelProviderOfferQuote(prisma, replicate.key, 'org-1', {
        duration: Number(providerInput.duration ?? 5),
        providerInput,
      });
  }

  it('keeps Replicate primary at equal price and attaches matching fal endpoint as fallback', async () => {
    const quote = await fixture()({
      aspect_ratio: '16:9',
      duration: 5,
      first_frame_image: 'https://example.com/start.png',
      generate_audio: true,
      prompt: 'Ocean waves at sunrise',
      resolution: '1080p',
    });

    expect(quote?.routedDispatch).toMatchObject({
      endpoint: REPLICATE,
      fallback: {
        endpoint: FAL_IMAGE,
        provider: 'fal',
        providerCostUsd: 1,
      },
      provider: 'replicate',
    });
  });

  it('routes to fal reference-to-video when fal is cheaper and keeps Replicate as fallback', async () => {
    const quote = await fixture({ falDiscountFactor: 0.5 })({
      aspect_ratio: '16:9',
      duration: 10,
      generate_audio: true,
      prompt: 'Use Image 1 and Image 2',
      reference_images: [
        'https://example.com/a.png',
        'https://example.com/b.png',
      ],
      resolution: '720p',
      task_type: 'reference',
    });

    expect(quote?.routedDispatch).toMatchObject({
      endpoint: FAL_REF,
      fallback: {
        endpoint: REPLICATE,
        provider: 'replicate',
        providerCostUsd: 1,
      },
      provider: 'fal',
    });
    expect(quote?.preparedProviderInput).toEqual({
      aspect_ratio: '16:9',
      audio: true,
      duration: 10,
      enable_safety_checker: true,
      prompt: 'Use Image 1 and Image 2',
      reference_image_urls: [
        'https://example.com/a.png',
        'https://example.com/b.png',
      ],
      resolution: '720p',
    });
  });

  it('fails over to fal text-to-video when Replicate routing is switched off', async () => {
    const quote = await fixture({ disabledProviders: ['replicate'] })({
      aspect_ratio: '16:9',
      duration: 5,
      prompt: 'Sunset over mountains',
      resolution: '480p',
    });

    expect(quote?.routedDispatch).toMatchObject({
      endpoint: FAL_TEXT,
      provider: 'fal',
    });
  });
});

describe('Kling 4.5 Preview', () => {
  const key = 'fal/kling/v4.5-preview/text-to-video';
  const replicateKey = 'kwaivgi/kling-v4.5-preview';
  const frame = 'https://example.org/start.jpg';
  const prepared = {
    duration: 10,
    resolution: '1080p',
    prompt: 'A pier. Sound: waves',
    enable_safety_checker: true,
    start_image_url: frame,
  };
  function setup() {
    function row(provider: string, key: string, endpoint: string) {
      const source = registration(provider, provider, 0);
      const entry = findReviewedRateSheetEntry(provider, endpoint);
      if (!entry) throw new Error(`Missing reviewed rate ${endpoint}`);
      const contract = source.providerContracts[0];
      return {
        ...source,
        key,
        endpoint,
        providerInputSchema:
          provider === 'replicate' ? kling45Input : source.providerInputSchema,
        providerContracts: [
          {
            ...contract,
            endpoint,
            pricing: {
              ...contract.pricing,
              rates: entry.rates,
              sourceUrl: entry.sourceUrl,
            },
          },
        ],
      };
    }
    const fal = row('fal', key, key.slice(4));
    const replicate = {
      ...row('replicate', replicateKey, replicateKey),
      isProviderVariant: true,
    };
    const offers = [fal, replicate].map((executionModel, priority) => ({
      id: executionModel.id,
      executionModel,
      priority,
      isActive: true,
    }));
    const logical = {
      ...fal,
      providerOffers: offers,
      pinnedProvider: null as string | null,
    };
    const prisma = asPrismaService({
      model: {
        findFirst: vi.fn(async ({ where }) =>
          where.key === key ? logical : { ...replicate, providerOffers: [] },
        ),
      },
      providerRoutingSetting: { findMany: vi.fn().mockResolvedValue([]) },
    });
    const quote = (providerInput: Record<string, unknown>, model = key) =>
      findModelProviderOfferQuote(prisma, model, 'org', {
        duration: 10,
        providerInput,
      });
    return { quote, offers, logical, prisma };
  }
  it('charges 296 credits for ten seconds at the default margin and freezes the higher fal expense separately', async () => {
    setRuntimeMarginMultiplier(DEFAULT_GENERATION_MARGIN_MULTIPLIER);
    const { prisma, logical } = setup();
    const service = new ModelCreditQuoteService(
      new ModelsService(prisma, createMockLogger()),
    );
    const quote = await service.quoteSnapshotByKey(key, {
      organizationId: 'org',
      duration: 10,
      providerInput: prepared,
      selectors: { resolution: '1080p', audio: true },
    });
    expect(quote).toMatchObject({
      modelKey: key,
      credits: 296,
      provider: 'replicate',
      routedDispatch: {
        executionModelKey: replicateKey,
        fallback: { provider: 'fal', providerCostUsd: 2.46 },
      },
    });
    expect(quote.providerCostUsd).toBeCloseTo(1.97);
    expect(
      quoteModelBillableCompletion(quote, {
        completedOutputs: 1,
        successfulRequests: 1,
      }),
    ).toMatchObject({ status: 'priced', credits: 296 });
    logical.pinnedProvider = 'fal';
    expect(
      await service.quoteSnapshotByKey(key, {
        organizationId: 'org',
        duration: 10,
        providerInput: prepared,
      }),
    ).toMatchObject({
      provider: 'fal',
      providerCostUsd: 2.46,
      credits: 296,
    });
  });
  it('keeps an organization fal key on fal with no cross-provider fallback', async () => {
    const { prisma } = setup();
    const byok = {
      lookupApiKey: vi.fn().mockResolvedValue({ apiKey: 'example' }),
    };
    const models = new ModelsService(prisma, createMockLogger(), byok as never);
    const quote = await models.findBillablePricingProfile(key, 'org', {
      duration: 10,
      providerInput: prepared,
    });
    expect(quote?.provider).toBe('fal');
    expect(quote?.routedDispatch?.fallback).toBeUndefined();
  });
  it('retains the saved Replicate credential and stops if key lookup fails', async () => {
    const { prisma } = setup();
    const input = {
      duration: 10,
      providerInput: {
        duration: 10,
        resolution: '1080p',
        prompt: prepared.prompt,
        start_image: frame,
      },
    };
    const byok = {
      lookupApiKey: async (_org: string, provider: string) =>
        provider === 'replicate' ? { apiKey: 'example' } : undefined,
    };
    const result = await findModelProviderOfferQuote(
      prisma,
      replicateKey,
      'org',
      input,
      byok,
    );
    expect(result?.provider).toBe('replicate');
    expect(result?.routedDispatch?.fallback).toBeUndefined();
    await expect(
      findModelProviderOfferQuote(prisma, replicateKey, 'org', input, {
        lookupApiKey: async () => {
          throw new Error('Key lookup unavailable');
        },
      }),
    ).rejects.toThrow('Key lookup unavailable');
  });
  it('maps both frames and sound, and keeps the legacy key routable', async () => {
    const { quote } = setup();
    const native = {
      duration: 10,
      resolution: '1080p',
      prompt: prepared.prompt,
      start_image: frame,
      end_image: 'https://example.org/end.jpg',
    };
    expect(
      (await quote({ ...prepared, end_image_url: native.end_image }))
        ?.preparedProviderInput,
    ).toEqual(native);
    expect(await quote(native, replicateKey)).toMatchObject({
      key: replicateKey,
      provider: 'replicate',
      routedDispatch: { fallback: { provider: 'fal' } },
    });
  });
  it('ranks the draft at published cost and honors a disabled offer and an operator pin', async () => {
    const { quote, offers, logical } = setup();
    const draft = { ...prepared, resolution: '480p' };
    expect(
      (await quote(draft))?.routedDispatch?.fallback?.providerCostUsd,
    ).toBeCloseTo(0.66);
    logical.pinnedProvider = 'fal';
    expect((await quote(draft))?.provider).toBe('fal');
    logical.pinnedProvider = null;
    offers[1].isActive = false;
    expect((await quote(draft))?.provider).toBe('fal');
  });
  it.each([
    { aspect_ratio: '4:3' },
    { aspect_ratio: '3:4' },
    { end_image_url: frame },
    { enable_safety_checker: false },
  ])('keeps fal-only options off Replicate %j', async (controls) => {
    const { quote } = setup();
    const result = await quote({
      duration: 10,
      resolution: '1080p',
      prompt: prepared.prompt,
      ...controls,
    });
    expect(result?.provider).toBe('fal');
    expect(result?.routedDispatch?.fallback).toBeUndefined();
  });
});

describe('HeyGen Video 1 offers', () => {
  const key = 'fal/heygen/heygen-video/text-to-video';
  const direct = 'heygen/heygen-video-1';
  const input = {
    prompt: 'She says "Bonjour" as it rains.',
    prompt_enhancement: 'disabled',
    duration: 10,
    resolution: '1080p',
    seed: 0,
  };
  function setup() {
    function row(provider: string, key: string, endpoint: string) {
      const source = registration(provider, provider, 0);
      const entry = findReviewedRateSheetEntry(provider, endpoint);
      if (!entry) throw new Error('Missing reviewed HeyGen Video tariff');
      const contract = source.providerContracts[0];
      return {
        ...source,
        key,
        endpoint,
        providerInputSchema:
          provider === 'heygen'
            ? HEYGEN_SCHEMA_FIXTURES[direct].openapi.components.schemas.Input
            : source.providerInputSchema,
        providerContracts: [
          {
            ...contract,
            endpoint,
            pricing: {
              ...contract.pricing,
              rates: entry.rates,
              sourceUrl: entry.sourceUrl,
            },
          },
        ],
      };
    }
    const fal = row('fal', key, key.slice(4));
    const heygen = row('heygen', direct, direct);
    const offers = [fal, heygen].map((executionModel, priority) => ({
      id: executionModel.id,
      executionModel,
      priority,
      isActive: true,
    }));
    const model = {
      ...fal,
      providerOffers: offers,
      pinnedProvider: null as string | null,
    };
    const prisma = asPrismaService({
      model: { findFirst: vi.fn().mockResolvedValue(model) },
      providerRoutingSetting: { findMany: vi.fn().mockResolvedValue([]) },
    });
    const quote = (providerInput: Record<string, unknown>, own = false) =>
      findModelProviderOfferQuote(
        prisma,
        key,
        'org',
        { duration: 10, providerInput },
        own ? { lookupApiKey: async () => ({ apiKey: 'example' }) } : undefined,
      );
    return { quote, model, offers };
  }

  it('chooses by price then priority, keeps the prepared frame and pins workspace keys', async () => {
    const { quote, model, offers } = setup();
    const image_url = 'https://example.org/still.jpg';
    const native = { ...input, image_url };
    expect((await quote(native))?.routedDispatch).toMatchObject({
      provider: 'fal',
      fallback: { provider: 'heygen', providerCostUsd: 0.75 },
    });
    expect(
      (await quote(native, true))?.routedDispatch?.fallback,
    ).toBeUndefined();
    model.pinnedProvider = 'heygen';
    expect(await quote(native)).toMatchObject({
      provider: 'heygen',
      preparedProviderInput: { ...input, image: image_url },
    });
    model.pinnedProvider = null;
    offers[0].isActive = false;
    expect((await quote({ ...input, aspect_ratio: '9:16' }))?.provider).toBe(
      'heygen',
    );
    await expect(quote({ ...input, aspect_ratio: '1:1' })).rejects.toThrow(
      'No active provider offer',
    );
  });
  it.each([
    { aspect_ratio: '4:3' },
    { aspect_ratio: '9:16', duration: 16 },
    { image_url: 'http://example.org/still.jpg' },
    { reference_video_urls: ['https://example.org/clip.mp4'] },
    {
      reference_image_urls: [
        'https://example.org/one.jpg',
        'https://example.org/two.jpg',
      ],
    },
    { aspect_ratio: '9:16', prompt: 'x'.repeat(5001) },
    { aspect_ratio: '9:16', audio_url: 'https://example.org/dialogue.wav' },
  ])(
    'declines controls the direct route cannot reproduce, case %#',
    async (controls) => {
      const { quote } = setup();
      const result = await quote({ ...input, ...controls });
      expect(result?.provider).toBe('fal');
      expect(result?.routedDispatch?.fallback).toBeUndefined();
    },
  );
});

it('hands a Kling 4 clip quoted on Replicate to fal with the same request', async () => {
  const key = 'kwaivgi/kling-v4.0';
  const row = MEDIA_OFFER_REGISTRATIONS.find(
    (item) => item.endpoint === 'kling/v4/text-to-video',
  );
  if (!row) throw new Error('Kling 4 registration missing');
  const offers = [
    { key, endpoint: key, provider: 'replicate', schema: {} },
    row,
  ].map(({ endpoint, key, provider, schema }, priority) => {
    const source = registration(provider, provider, 0);
    const sheet = findReviewedRateSheetEntry(provider, endpoint);
    return {
      id: provider,
      priority,
      isActive: true,
      model: { pinnedProvider: null },
      executionModel: {
        ...source,
        key,
        endpoint,
        providerInputSchema: schema,
        providerContracts: source.providerContracts.map((contract) => ({
          ...contract,
          endpoint,
          pricing: {
            ...contract.pricing,
            rates: sheet?.rates,
            variantRules: sheet?.variantRules,
          },
        })),
      },
    };
  });
  const prisma = asPrismaService({
    model: {
      findFirst: vi.fn().mockResolvedValue({
        ...offers[0].executionModel,
        providerOffers: offers,
      }),
    },
    modelProviderOffer: {
      findFirst: vi.fn(async ({ where }) =>
        offers.find((offer) => offer.id === where.id),
      ),
    },
    providerRoutingSetting: {
      findMany: vi.fn().mockResolvedValue([]),
      findUnique: vi.fn().mockResolvedValue(null),
    },
  });
  const providerInput = {
    aspect_ratio: '16:9',
    duration: 10,
    prompt: 'A harbour at dawn',
    resolution: '1080p',
  };
  const quote = await new ModelCreditQuoteService(
    new ModelsService(prisma, createMockLogger()),
  ).quoteSnapshotByKey(key, {
    duration: 10,
    organizationId: 'org',
    providerInput,
    selectors: { resolution: '1080p' },
  });
  expect(quote.provider).toBe('replicate');
  // Replicate names its price tier; fal has no such setting.
  expect(quote.quantities.selectors).toMatchObject({
    model_variant: 'no-video-input',
  });
  const target = quote.routedDispatch?.fallback;
  if (!target) throw new Error('Kling 4 has no backup');
  expect(target.provider).toBe('fal');
  const { input } = await prepareRoutedVideoInput({
    model: key,
    organizationId: 'org',
    prisma,
    quoteRateVersion: quote.rateVersion,
    request: { ...quote.quantities, providerInput },
    target,
  });
  expect(input).toEqual(providerInput);
});

it('ranks H3 by expense while preserving the previous customer rate and native credentials', async () => {
  setRuntimeMarginMultiplier(1.5);
  const key = 'minimax/h3';
  const endpoint = 'minimax/h3/text-to-video';
  const native = { ...registration('native', 'replicate', 0.08), key };
  const row = MEDIA_OFFER_REGISTRATIONS.find(
    (item) => item.endpoint === endpoint,
  );
  if (!row) throw new Error('H3 registration missing');
  const alt = registration('alt', 'fal', 0.06);
  const offer = {
    ...alt,
    key: row.key,
    endpoint,
    providerInputSchema: row.schema,
    providerContracts: alt.providerContracts.map((c) => ({
      ...c,
      endpoint,
      pricing: {
        ...c.pricing,
        rates: findReviewedRateSheetEntry('fal', endpoint)?.rates,
      },
    })),
  };
  const model = {
    ...native,
    providerOffers: [native, offer].map((executionModel, priority) => ({
      id: executionModel.id,
      priority,
      executionModel,
      isActive: true,
    })),
  };
  const prisma = asPrismaService({
    model: { findFirst: vi.fn().mockResolvedValue(model) },
    providerRoutingSetting: { findMany: vi.fn().mockResolvedValue([]) },
  });
  const input = {
    duration: 10,
    organizationId: 'org',
    providerInput: {
      prompt: 'Dance',
      duration: 10,
      ratio: '16:9',
      resolution: '768P',
    },
  };
  const service = new ModelCreditQuoteService(
    new ModelsService(prisma, createMockLogger()),
  );
  expect(await service.quoteSnapshotByKey(key, input)).toMatchObject({
    provider: 'fal',
    credits: 120,
    providerCostUsd: 0.6,
    routedDispatch: { fallback: { provider: 'replicate' } },
  });
  expect(
    await findModelProviderOfferQuote(prisma, key, 'org', input, {
      lookupApiKey: async () => ({ apiKey: 'example' }),
    }),
  ).toMatchObject({ provider: 'replicate' });
});

it.each([
  'openai/gpt-image-1.5',
  'google/veo-3-fast',
  'openai/sora-2-pro',
  'fal-ai/gpt-image-2',
  'google/nano-banana',
  'fal-ai/nano-banana/edit',
])('cannot quote the retired route %s', async (key) => {
  const prisma = asPrismaService({
    model: { findFirst: vi.fn().mockResolvedValue(null) },
  });
  await expect(
    findModelProviderOfferQuote(prisma, key, 'org', {}),
  ).rejects.toThrow('was retired. Pick a new model');
});

it('quotes the same Lyria price for a prompt-free estimate, dispatch and native-only offer', async () => {
  setRuntimeMarginMultiplier(1.5);
  const key = 'fal-ai/lyria3/pro';
  const alt = MEDIA_OFFER_REGISTRATIONS.find(
    (item) => item.endpoint === 'google/lyria-3-pro',
  );
  if (!alt) throw new Error('Missing Lyria registration');
  expect(alt.category).toBe('music');
  const offers = [alt, { provider: 'fal', endpoint: key, key, schema: {} }].map(
    ({ provider, endpoint, key, schema }, priority) => {
      const row = registration(provider, provider, 0.08);
      return {
        id: provider,
        priority,
        isActive: true,
        executionModel: {
          ...row,
          key,
          endpoint,
          category: 'music',
          pricingType: 'conditional',
          providerInputSchema: schema,
          providerContracts: row.providerContracts.map((c) => ({
            ...c,
            endpoint,
            pricing: {
              ...c.pricing,
              rates: findReviewedRateSheetEntry(provider, endpoint)?.rates,
            },
          })),
        },
      };
    },
  );
  const model = { ...offers[1].executionModel, providerOffers: offers };
  const prisma = asPrismaService({
    model: { findFirst: vi.fn().mockResolvedValue(model) },
    providerRoutingSetting: { findMany: vi.fn().mockResolvedValue([]) },
  });
  const service = new ModelCreditQuoteService(
    new ModelsService(prisma, createMockLogger()),
  );
  const request = { outputs: 1, requests: 1, organizationId: 'org' };
  const estimate = await service.quoteSnapshotByKey(key, request);
  expect(estimate).toMatchObject({
    modelKey: key,
    provider: 'replicate',
    providerCostUsd: 0.08,
    routedDispatch: { fallback: { provider: 'fal', providerCostUsd: 0.08 } },
  });
  expect(
    await service.quoteSnapshotByKey(key, {
      ...request,
      providerInput: { prompt: 'test' },
    }),
  ).toMatchObject({ credits: estimate.credits, provider: 'replicate' });
  expect(
    await service.quoteSnapshotByKey(key, {
      ...request,
      providerInput: {
        prompt: 'test',
        image_url: 'https://example.test/photo.png',
      },
    }),
  ).toMatchObject({
    credits: estimate.credits,
    provider: 'fal',
    routedDispatch: { provider: 'fal' },
  });
  offers[0].isActive = false;
  expect(await service.quoteSnapshotByKey(key, request)).toMatchObject({
    provider: 'fal',
    credits: estimate.credits,
    providerCostUsd: 0.08,
  });
});
