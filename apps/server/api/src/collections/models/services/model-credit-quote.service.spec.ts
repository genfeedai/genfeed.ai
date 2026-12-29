import { ModelCreditQuoteService } from '@api/collections/models/services/model-credit-quote.service';
import { projectModelBillablePricingProfile } from '@api/collections/models/utils/model-billable-pricing-profile.util';
import { billableProfile } from '@api/helpers/utils/credits/model-billable-quote.fixture';
import { modelBillableQuoteSnapshotSchema } from '@api/helpers/utils/credits/model-billable-quote.schema';
import { ReplicateVideoBuilder } from '@api/services/prompt-builder/builders/replicate/replicate-video.builder';
import { createApprovedRates } from '@api/shared/testing/approved-rates.fixture';
import { ModelCategory } from '@genfeedai/contracts';
import {
  MODEL_KEYS,
  UNIFIED_MODEL_CATALOG,
} from '@genfeedai/contracts/constants';
import { ServiceUnavailableException } from '@nestjs/common';
import { beforeEach, describe, expect, it, vi } from 'vitest';

describe('ModelCreditQuoteService', () => {
  const approvedRates: Parameters<typeof createApprovedRates>[0] = {};
  const modelsService = {
    findBillablePricingProfile: vi.fn(),
    prisma: createApprovedRates(approvedRates),
  };
  const service = new ModelCreditQuoteService(modelsService as never);
  beforeEach(() =>
    modelsService.findBillablePricingProfile.mockResolvedValue(
      billableProfile(),
    ),
  );

  describe('Klein dispatch pricing', () => {
    const key = MODEL_KEYS.REPLICATE_BLACK_FOREST_LABS_FLUX_2_KLEIN_4B;
    const build = () => {
      const findFirst = vi.fn();
      const probeMediaFromUrl = vi.fn();
      const findAsset = vi.fn();
      const files = {
        probeMediaFromUrl,
        getPresignedDownloadUrlForObjectKey: vi.fn(
          async () => 'https://storage.example/trusted',
        ),
      };
      const service = new ModelCreditQuoteService(
        {
          prisma: {
            ...createApprovedRates(),
            ingredient: { findFirst },
            asset: { findFirst: findAsset },
          },
        } as never,
        files as never,
        { cdnUrl: 'https://cdn.example' } as never,
      );
      const quote = (images: string[], outputs = 1) =>
        service.quoteDispatchedModel('replicate', key, {
          organizationId: 'org',
          outputs,
          requests: outputs,
          width: 1024,
          height: 1024,
          providerInput: { images, output_megapixels: '1' },
        });
      return { quote, probeMediaFromUrl, findFirst, findAsset };
    };
    it('quotes a single fixed target without the old nine-megapixel reference allowance', async () => {
      expect(await build().quote([])).toMatchObject({
        credits: 2,
        providerCostUsd: 0.001,
        quantities: {
          inputMegapixels: 0,
          selectors: { output_megapixels: '1' },
        },
      });
    });
    it('prices a 24 MP original at four credits even when its signed URL rotates', async () => {
      const { quote, findAsset, probeMediaFromUrl } = build();
      findAsset.mockResolvedValue({
        originalWidth: 6000,
        originalHeight: 4000,
      });
      const original = await quote([
        'https://cdn.example/references/phone?sig=first',
      ]);
      expect(original).toMatchObject({
        credits: 4,
        providerCostUsd: 0.025,
        quantities: { inputMegapixels: 24 },
      });
      const renewed = await quote([
        'https://cdn.example/references/phone?sig=second',
      ]);
      expect(renewed.quantities.referenceEvidenceHash).toBe(
        original.quantities.referenceEvidenceHash,
      );
      expect(findAsset.mock.calls[0][0].where).toMatchObject({
        parentOrgId: 'org',
        isDeleted: false,
      });
      expect(probeMediaFromUrl).not.toHaveBeenCalled();
    });
    it('rechecks the grant for opaque signed images and probes only the authorized original', async () => {
      const { pricingProfile } = await build().quote([]);
      const shared = vi
        .fn()
        .mockResolvedValueOnce({
          ownerOrganization: {
            ingredients: [{ s3Key: 'private/avatar', mediaProbe: null }],
          },
        })
        .mockResolvedValue(null);
      const files = {
        getPresignedDownloadUrlForObjectKey: vi.fn(
          async () => 'https://signed.example/original',
        ),
        probeMediaFromUrl: vi.fn(async () => ({ width: 6000, height: 4000 })),
      };
      const billing = new ModelCreditQuoteService(
        {
          findBillablePricingProfile: async () => pricingProfile,
          prisma: {
            personaGrant: { findFirst: shared },
            ingredient: { findFirst: async () => null },
            asset: { findFirst: async () => null },
          },
        } as never,
        files as never,
        { cdnUrl: 'https://cdn.example' } as never,
      );
      const signed = 'https://cdn.example/opaque/key?signature=first';
      const quote = (url: string) =>
        billing.quoteSnapshotByKey(key, {
          organizationId: 'recipient',
          kleinGrants: new Map([
            [
              signed,
              { id: 'avatar', owner: 'owning-org', brandId: 'active-brand' },
            ],
          ]),
          providerInput: { images: [url], output_megapixels: '1' },
        });
      const snapshot = await quote(signed);
      expect(snapshot.credits).toBe(4);
      expect(snapshot.quantities).not.toHaveProperty('kleinGrants');
      expect(JSON.stringify(snapshot)).not.toContain('owning-org');
      expect(shared.mock.calls[0][0].where).toMatchObject({
        ownerOrganizationId: 'owning-org',
        recipientOrganizationId: 'recipient',
        revokedAt: null,
        persona: {
          is: {
            isDeleted: false,
            organizationId: 'owning-org',
            OR: expect.arrayContaining([
              { avatarIngredientId: { in: ['avatar'] } },
            ]),
          },
        },
        OR: expect.arrayContaining([
          {
            availabilityMode: 'SELECTED_BRANDS',
            availableBrandIds: { has: 'active-brand' },
          },
        ]),
      });
      await expect(quote(signed)).rejects.toThrow(/picture 1/i);
      await expect(quote('https://cdn.example/opaque/other')).rejects.toThrow(
        /picture 1/i,
      );
      expect(files.getPresignedDownloadUrlForObjectKey.mock.calls).toEqual([
        ['private/avatar'],
      ]);
      expect(files.probeMediaFromUrl.mock.calls).toEqual([
        ['https://signed.example/original', 'image'],
      ]);
    });
    it('rejects a stale flat row until reviewed pixel rates are active', async () => {
      modelsService.findBillablePricingProfile.mockResolvedValue(
        billableProfile({ key, provider: 'replicate', reviewedPricing: null }),
      );
      await expect(
        service.quoteByKey(key, {
          providerInput: { images: [], output_megapixels: '1' },
        }),
      ).rejects.toThrow('reviewed Klein');
    });
    it('uses tenant-scoped stored measurements and probes only a missing size on the server', async () => {
      const { quote, probeMediaFromUrl, findFirst } = build();
      findFirst
        .mockResolvedValueOnce({
          id: 'first',
          s3Key: 'images/first',
          mediaProbe: { kind: 'image', width: 2000, height: 2000 },
        })
        .mockResolvedValueOnce({
          id: 'second',
          s3Key: 'images/second',
          mediaProbe: null,
        });
      probeMediaFromUrl.mockResolvedValue({ width: 2000, height: 1500 });
      expect(
        await quote(
          [
            'https://cdn.example/images/first',
            'https://cdn.example/images/second',
          ],
          2,
        ),
      ).toMatchObject({
        credits: 3,
        providerCostUsd: 0.016,
        quantities: {
          inputMegapixels: 7,
          referenceEvidenceHash: expect.any(String),
        },
      });
      expect(findFirst.mock.calls[0][0].where).toMatchObject({
        organizationId: 'org',
        isDeleted: false,
      });
      expect(probeMediaFromUrl).toHaveBeenCalledExactlyOnceWith(
        'https://storage.example/trusted',
        'image',
      );
    });
    it('names an unreadable picture and refuses before charging', async () => {
      const { quote, findFirst, probeMediaFromUrl } = build();
      findFirst
        .mockResolvedValueOnce({
          s3Key: 'images/a',
          mediaProbe: { kind: 'image', width: 512, height: 512 },
        })
        .mockResolvedValueOnce({ s3Key: 'images/b' });
      probeMediaFromUrl.mockRejectedValue(new Error('unreadable'));
      await expect(
        quote(['https://cdn.example/images/a', 'https://cdn.example/images/b']),
      ).rejects.toThrow(/picture 2.*upload it again or remove it/i);
    });
    it('does not probe arbitrary URLs supplied to a quote', async () => {
      const { quote, probeMediaFromUrl } = build();
      await expect(
        quote(['https://untrusted.example/images/first']),
      ).rejects.toThrow(/picture 1/i);
      expect(probeMediaFromUrl).not.toHaveBeenCalled();
    });
  });
  it.each([
    ['fal', 'fal-ai/nano-banana/edit'],
    ['replicate', 'google/veo-3'],
    ['replicate', 'google/imagen-4'],
    ['replicate', 'google/nano-banana'],
    ['replicate', 'openai/gpt-image-2'],
  ])(
    'rejects direct %s quotes at %s even with a historical price',
    async (provider, endpoint) => {
      await expect(
        service.quoteDispatchedModel(provider, endpoint),
      ).rejects.toThrow('was retired. Pick a new model');
    },
  );
  it('preserves exact versioned identity and organization during raw tariff lookup', async () => {
    modelsService.findBillablePricingProfile.mockResolvedValue(
      billableProfile({ key: 'owner/model:version', cost: 12 }),
    );
    await expect(
      service.quoteByKey('owner/model:version', { organizationId: 'org-1' }),
    ).resolves.toBe(12);
    expect(modelsService.findBillablePricingProfile).toHaveBeenCalledWith(
      'owner/model:version',
      'org-1',
      { organizationId: 'org-1' },
    );
  });

  it.each([
    null,
    billableProfile({ isActive: false }),
    billableProfile({ cost: 0 }),
    billableProfile({ requiresReviewedRates: true }),
  ])(
    'refuses absent, inactive, unpriced or unreviewed variant tariffs',
    async (profile) => {
      modelsService.findBillablePricingProfile.mockResolvedValue(profile);
      await expect(service.quoteByKey('test/model')).rejects.toBeInstanceOf(
        ServiceUnavailableException,
      );
    },
  );

  it('names the model and pricing reason in the exception message', async () => {
    modelsService.findBillablePricingProfile.mockResolvedValue(
      billableProfile({ requiresReviewedRates: true }),
    );
    await expect(service.quoteByKey('test/model')).rejects.toMatchObject({
      message:
        'Pricing is unavailable for test/model: Selected variant requires reviewed provider rates',
      response: { code: 'PRICING_UNAVAILABLE', modelKey: 'test/model' },
    });
  });

  it('keeps charging the approved tariff while a provider price change awaits approval', async () => {
    modelsService.findBillablePricingProfile.mockResolvedValue(
      billableProfile({ cost: 12, hasPendingRate: true }),
    );
    await expect(service.quoteByKey('test/model')).resolves.toBe(12);
  });

  it('rejects a tariff from a different dispatched provider', async () => {
    await expect(
      service.quoteByKey('test/model', { provider: 'heygen' }),
    ).rejects.toThrow();
  });

  it('requires actual seconds and rounds the aggregate once', async () => {
    modelsService.findBillablePricingProfile.mockResolvedValue(
      billableProfile({ pricingType: 'per-second', costPerUnit: 1.5 }),
    );
    await expect(service.quoteByKey('test/model')).rejects.toThrow();
    const quote = await service.quoteSnapshotByKey('test/model', {
      duration: 1,
      outputs: 3,
      requests: 3,
    });
    expect(quote.credits).toBe(5);
    expect(quote.allocatedCredits).toEqual([2, 2, 1]);
    expect(quote.quantities).toMatchObject({
      duration: 1,
      outputs: 3,
      requests: 3,
    });
    expect(quote.pricingProfile.costPerUnit).toBe(1.5);
  });
  it('refuses a source-video edit that no reviewed input-plus-output tariff prices', async () => {
    modelsService.findBillablePricingProfile.mockResolvedValue(
      billableProfile({ pricingType: 'per-second', costPerUnit: 2 }),
    );
    await expect(
      service.quoteSnapshotByKey('test/model', {
        duration: 5,
        outputs: 1,
        providerInput: { base_video: 'https://example.test/source.mp4' },
        requests: 1,
      }),
    ).rejects.toThrow(/input-plus-output tariff/);
    const quote = await service.quoteSnapshotByKey('test/model', {
      duration: 5,
      outputs: 1,
      requests: 1,
    });
    expect(quote.credits).toBeGreaterThan(0);
  });
  it('freezes the input-plus-output tariff of a source-video edit so a stored quote reprices the same way', async () => {
    modelsService.findBillablePricingProfile.mockResolvedValue(
      billableProfile({
        pricingType: 'per-second',
        costPerUnit: 2,
        rateVersion: 'v1',
        requiresReviewedRates: true,
        reviewedPricing: {
          currency: 'USD',
          rates: [
            {
              component: 'video',
              durationFormula: 'output-plus-max-input-output',
              isPerOutput: true,
              unit: 'second',
              unitPriceUsd: 0.2,
              when: {},
            },
          ],
          reviewStatus: 'approved',
          sourceUrl: 'https://example.test/rates',
          verifiedAt: '2026-09-30T00:00:00.000Z',
          version: 'v1',
        },
      }),
    );
    const quote = await service.quoteSnapshotByKey('test/model', {
      duration: 5,
      inputDuration: 5,
      outputs: 1,
      providerInput: { base_video: 'https://example.test/source.mp4' },
      requests: 1,
    });
    const stored = modelBillableQuoteSnapshotSchema.parse(
      JSON.parse(JSON.stringify(quote)),
    );
    expect(stored.pricingProfile.reviewedPricing?.rates[0]).toMatchObject({
      durationFormula: 'output-plus-max-input-output',
    });
  });
  it('freezes actual prepared duration and tariff selectors while excluding prompts and credentials', async () => {
    modelsService.findBillablePricingProfile.mockResolvedValue(
      billableProfile({
        pricingType: 'per-second',
        costPerUnit: 2,
        requiredSelectorKeys: ['resolution', 'audio'],
        reviewedPricing: {
          currency: 'USD',
          sourceUrl: 'https://example.test/rates',
          verifiedAt: '2026-09-30T00:00:00.000Z',
          reviewStatus: 'approved',
          version: 'v1',
          rates: [
            {
              component: 'video',
              unit: 'second',
              unitPriceUsd: 0.2,
              when: { resolution: '4k', audio: true },
              isPerOutput: true,
            },
          ],
        },
        rateVersion: 'v1',
        requiresReviewedRates: true,
      }),
    );
    const quote = await service.quoteSnapshotByKey('test/model', {
      duration: 5,
      outputs: 1,
      requests: 1,
      selectors: { resolution: '720p', audio: false },
      providerInput: {
        duration: 8,
        resolution: '4k',
        generate_audio: true,
        prompt: 'private prompt',
        apiKey: 'secret',
      },
    });
    expect(quote.quantities).toMatchObject({
      duration: 8,
      selectors: { resolution: '4k', audio: true },
    });
    expect(JSON.stringify(quote)).not.toContain('private prompt');
    expect(JSON.stringify(quote)).not.toContain('secret');
  });
  it.each([
    [7, 8],
    [5, 4],
  ])(
    'quotes Sora prepared seconds for request %s as %s',
    async (requested, seconds) => {
      const modelKey = MODEL_KEYS.REPLICATE_OPENAI_SORA_2;
      modelsService.findBillablePricingProfile.mockResolvedValue(
        billableProfile({
          key: modelKey,
          pricingType: 'per-second',
          costPerUnit: 2,
        }),
      );
      const prepared = new ReplicateVideoBuilder({
        get: vi.fn(),
      } as never).buildPrompt(
        modelKey,
        {
          duration: requested,
          height: 1080,
          width: 1920,
          modelCategory: ModelCategory.VIDEO,
          prompt: 'a video',
        },
        'a video',
      );
      const quote = await service.quoteSnapshotByKey(modelKey, {
        duration: requested,
        providerInput: { ...prepared },
      });
      expect(quote.quantities.duration).toBe(seconds);
      expect(quote.credits).toBe(seconds * 2);
    },
  );

  it('quotes the seeded Gemini 3.8 Flash product-text fallback instead of reporting its tariff unavailable', async () => {
    const row = UNIFIED_MODEL_CATALOG.find(
      (entry) => entry.key === MODEL_KEYS.OPENROUTER_GOOGLE_GEMINI_3_8_FLASH,
    );
    if (!row) throw new Error('The catalog must seed Gemini 3.8 Flash');
    modelsService.findBillablePricingProfile.mockResolvedValue(
      billableProfile({
        cost: row.cost,
        key: row.key,
        pricingType: row.pricingType ?? null,
        provider: row.provider,
      }),
    );
    await expect(
      service.quoteByKey(MODEL_KEYS.OPENROUTER_GOOGLE_GEMINI_3_8_FLASH, {
        provider: row.provider,
      }),
    ).resolves.toBe(3);
  });
  it('fails closed for the seeded Leonardo catalog row, which carries no billable tariff', async () => {
    const row = UNIFIED_MODEL_CATALOG.find(
      (entry) => entry.key === MODEL_KEYS.LEONARDOAI,
    );
    if (!row) throw new Error('The catalog must seed the Leonardo row');
    // The profile Prisma would project from the seeded row: nothing is
    // priced or reviewed for it, whatever provider a fixture defaults to.
    modelsService.findBillablePricingProfile.mockResolvedValue(
      projectModelBillablePricingProfile(
        {
          cost: row.cost,
          costPerUnit: row.costPerUnit ?? null,
          endpoint: row.key,
          hasAudioToggle: null,
          hasResolutionOptions: null,
          isActive: row.isActive ?? true,
          isDeleted: false,
          isFree: row.isFree ?? false,
          key: row.key,
          minCost: row.minCost ?? null,
          pendingProviderContractVersion: null,
          pricingType: row.pricingType ?? null,
          provider: row.provider,
          providerCostUsd: row.providerCostUsd ?? null,
          providerInputSchema: null,
          reviewedProviderContractVersion: null,
        },
        [],
      ),
    );

    await expect(
      service.quoteByKey(MODEL_KEYS.LEONARDOAI),
    ).rejects.toMatchObject({
      response: {
        code: 'PRICING_UNAVAILABLE',
        detail:
          'Exact model/provider is unavailable or does not match dispatch',
        modelKey: MODEL_KEYS.LEONARDOAI,
      },
    });
  });

  it('prices a dispatched model from the rate approved in the registry, even when it is switched off there', async () => {
    approvedRates['fal:fal-ai/flux/dev'] = { unitPriceUsd: 0.1 };
    const quote = async () =>
      (
        await service.quoteDispatchedModel('fal', 'fal-ai/flux/dev', {
          outputs: 1,
          requests: 1,
        })
      ).credits;

    await expect(quote()).resolves.toBe(15);
    approvedRates['fal:fal-ai/flux/dev'] = { unitPriceUsd: 0.2 };
    await expect(quote()).resolves.toBe(30);
    delete approvedRates['fal:fal-ai/flux/dev'];
  });

  it('prices a dispatched model from the rate sheet while the registry has no approved rate', async () => {
    const size = { height: 1024, width: 1024 };

    const quote = await service.quoteDispatchedModel('fal', 'fal-ai/flux/dev', {
      ...size,
      outputs: 1,
      providerInput: { image_size: size, prompt: 'city' },
      requests: 1,
    });

    expect(quote.credits).toBe(8);
  });

  it('refuses a dispatched model with no reviewed rate and no catalog price', async () => {
    modelsService.findBillablePricingProfile.mockResolvedValue(null);

    await expect(
      service.quoteDispatchedModel('replicate', 'owner/unpriced'),
    ).rejects.toBeInstanceOf(ServiceUnavailableException);
  });

  it.each([
    { offer: 'another provider', route: { provider: 'fal' } },
    { offer: 'another endpoint', route: { endpoint: 'owner/other' } },
  ])(
    'refuses a dispatched model the catalog prices on $offer',
    async ({ route }) => {
      const dispatch = {
        endpoint: 'owner/unpriced',
        executionModelKey: 'owner/unpriced',
        offerId: 'offer-1',
        provider: 'replicate',
        schemaFamily: null,
      };
      const resolve = (routedDispatch: typeof dispatch) =>
        modelsService.findBillablePricingProfile.mockResolvedValue({
          ...billableProfile({
            key: 'owner/unpriced',
            provider: routedDispatch.provider,
          }),
          routedDispatch,
        });

      resolve(dispatch);
      await expect(
        service.quoteDispatchedModel('replicate', 'owner/unpriced'),
      ).resolves.toMatchObject({ credits: 10 });

      resolve({ ...dispatch, ...route });
      await expect(
        service.quoteDispatchedModel('replicate', 'owner/unpriced'),
      ).rejects.toBeInstanceOf(ServiceUnavailableException);
    },
  );

  it('refuses a dispatched model the catalog holds for another provider', async () => {
    modelsService.findBillablePricingProfile.mockResolvedValue(
      billableProfile({ key: 'owner/unpriced', provider: 'fal' }),
    );

    await expect(
      service.quoteDispatchedModel('replicate', 'owner/unpriced'),
    ).rejects.toBeInstanceOf(ServiceUnavailableException);
  });
});
