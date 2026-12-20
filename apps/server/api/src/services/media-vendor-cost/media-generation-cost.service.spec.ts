import type { ModelsService } from '@api/collections/models/services/models.service';
import type { ByokService } from '@api/services/byok/byok.service';
import { MediaGenerationCostService } from '@api/services/media-vendor-cost/media-generation-cost.service';
import type { MediaVendorCostLedgerService } from '@api/services/media-vendor-cost/media-vendor-cost-ledger.service';
import { ByokProvider } from '@genfeedai/contracts';
import { MODEL_KEYS } from '@genfeedai/contracts/constants';
import type {
  ModelBillablePricingProfile,
  ModelBillableQuoteRequest,
  ReviewedProviderPricing,
} from '@genfeedai/contracts/interfaces';
import { quoteModelBillablePricing } from '@genfeedai/pricing';
import { createMockLogger } from '@libs/logger/logger.mock';
import { asPrismaService } from '@libs/prisma/prisma.mock';

type LedgerRow = Record<string, unknown>;
type ModelRow = Record<string, unknown> & { key: string };

describe('MediaGenerationCostService', () => {
  const videoModel: ModelRow = {
    defaultDuration: 5,
    key: 'bytedance/seedance-2.5',
    pricingType: 'per-second',
    provider: 'replicate',
    providerCostUsd: 0.24,
  };

  let activeByok: Set<string>;
  let errors: string[];
  let heldQuote: unknown;
  let ingredient: Record<string, unknown> | null;
  let isLedgerDown: boolean;
  let ledger: LedgerRow[];
  let models: Map<string, ModelRow>;
  let service: MediaGenerationCostService;

  const seedModel = (model: ModelRow) => models.set(model.key, model);

  /** A reviewed sheet that bills 2K at twice the 768P rate. */
  const variantPricing: ReviewedProviderPricing = {
    currency: 'USD',
    rates: [
      {
        component: 'video',
        isPerOutput: true,
        unit: 'second',
        unitPriceUsd: 0.1,
        when: { resolution: '768P' },
      },
      {
        component: 'video',
        isPerOutput: true,
        unit: 'second',
        unitPriceUsd: 0.2,
        when: { resolution: '2K' },
      },
    ],
    reviewStatus: 'approved',
    sourceUrl: 'https://example.com/pricing',
    verifiedAt: '2026-12-01T00:00:00.000Z',
    version: 'v1',
  };

  const variantProfile: ModelBillablePricingProfile = {
    cost: 0,
    costPerUnit: null,
    hasPendingRate: false,
    isActive: true,
    isDeleted: false,
    isFree: false,
    key: 'vendor/variant-video',
    minCost: null,
    pricingType: 'per-second',
    provider: 'replicate',
    providerCostUsd: null,
    rateVersion: 'v1',
    requiredSelectorKeys: ['resolution'],
    requiresReviewedRates: true,
    reviewedPricing: variantPricing,
  };

  /** Binds `ing-1` to a hold that froze this quote at admission. */
  const holdQuote = (
    profile: ModelBillablePricingProfile,
    request: Omit<ModelBillableQuoteRequest, 'modelKey' | 'provider'>,
  ) => {
    const quote = quoteModelBillablePricing(
      profile,
      { ...request, modelKey: profile.key, provider: profile.provider },
      2,
      '2026-12-10T00:00:00.000Z',
    );
    if (quote.status === 'unresolved') throw new Error(quote.reason);
    heldQuote = quote.snapshot;
    ingredient = {
      generationBilling: {
        kind: 'quote-group',
        outputIndex: 0,
        reservationId: 'hold-1',
      },
      metadata: { externalProvider: profile.provider },
    };
    seedModel({ ...profile });
  };

  beforeEach(() => {
    activeByok = new Set();
    errors = [];
    heldQuote = null;
    ingredient = null;
    isLedgerDown = false;
    ledger = [];
    models = new Map();
    seedModel(videoModel);

    service = new MediaGenerationCostService(
      {
        findOne: async ({ key }: { key: string }) => models.get(key) ?? null,
      } as unknown as ModelsService,
      {
        isByokActiveForProvider: async (
          organizationId: string,
          provider: ByokProvider,
        ) => activeByok.has(`${organizationId}:${provider}`),
      } as unknown as ByokService,
      {
        record: async (row: LedgerRow) => {
          if (isLedgerDown) {
            throw new Error('db down');
          }
          ledger.push(row);
        },
      } as unknown as MediaVendorCostLedgerService,
      createMockLogger({ error: (message: string) => errors.push(message) }),
      asPrismaService({
        creditReservation: {
          findFirst: async ({
            where,
          }: {
            where: { id: string; organizationId: string };
          }) =>
            heldQuote &&
            where.id === 'hold-1' &&
            where.organizationId === 'org-1'
              ? { metadata: { modelQuote: heldQuote } }
              : null,
        },
        crunGenerationTask: { findFirst: async () => null },
        ingredient: { findFirst: async () => ingredient },
      }),
    );
  });

  it('records realized vendor cost from the model provider cost', async () => {
    await service.recordGenerationCost({
      brandId: 'brand-1',
      category: 'video',
      durationSeconds: 10,
      ingredientId: 'ing-1',
      modelKey: 'bytedance/seedance-2.5',
      organizationId: 'org-1',
    });

    expect(ledger).toEqual([
      {
        brandId: 'brand-1',
        category: 'video',
        costEvidence: 'calculated',
        ingredientId: 'ing-1',
        isByok: false,
        model: 'bytedance/seedance-2.5',
        organizationId: 'org-1',
        pricingType: 'per-second',
        provider: 'replicate',
        realizedDurationSeconds: 10,
        realizedHeight: undefined,
        realizedWidth: undefined,
        units: 10,
        vendorCostMicros: 2_400_000,
      },
    ]);
  });

  it('zeroes vendor cost for BYOK organizations but keeps the row', async () => {
    activeByok.add(`org-1:${ByokProvider.REPLICATE}`);

    await service.recordGenerationCost({
      category: 'video',
      durationSeconds: 10,
      ingredientId: 'ing-1',
      modelKey: 'bytedance/seedance-2.5',
      organizationId: 'org-1',
    });

    expect(ledger).toEqual([
      expect.objectContaining({ isByok: true, vendorCostMicros: 0 }),
    ]);
  });

  it('does not record Higgsfield usage as Replicate BYOK', async () => {
    seedModel({ ...videoModel, key: MODEL_KEYS.HIGGSFIELD_DOP_TURBO });
    activeByok.add(`org-1:${ByokProvider.REPLICATE}`);

    await service.recordGenerationCost({
      category: 'video',
      durationSeconds: 5,
      ingredientId: 'ing-higgsfield',
      modelKey: MODEL_KEYS.HIGGSFIELD_DOP_TURBO,
      organizationId: 'org-1',
    });

    expect(ledger).toEqual([
      expect.objectContaining({
        isByok: false,
        provider: ByokProvider.HIGGSFIELD,
        vendorCostMicros: 1_200_000,
      }),
    ]);
  });

  it('zeroes Higgsfield cost when the organization brings its own Higgsfield key', async () => {
    seedModel({ ...videoModel, key: MODEL_KEYS.HIGGSFIELD_DOP_TURBO });
    activeByok.add(`org-1:${ByokProvider.HIGGSFIELD}`);

    await service.recordGenerationCost({
      category: 'video',
      durationSeconds: 5,
      ingredientId: 'ing-higgsfield',
      modelKey: MODEL_KEYS.HIGGSFIELD_DOP_TURBO,
      organizationId: 'org-1',
    });

    expect(ledger).toEqual([
      expect.objectContaining({
        isByok: true,
        provider: ByokProvider.HIGGSFIELD,
        vendorCostMicros: 0,
      }),
    ]);
  });

  it('records a zero-cost row for models without providerCostUsd', async () => {
    seedModel({ cost: 50, key: 'legacy/model', provider: 'replicate' });

    await service.recordGenerationCost({
      category: 'image',
      ingredientId: 'ing-1',
      modelKey: 'legacy/model',
      organizationId: 'org-1',
    });

    expect(ledger).toEqual([
      expect.objectContaining({ model: 'legacy/model', vendorCostMicros: 0 }),
    ]);
  });

  it('skips silently when org or model key is missing', async () => {
    await service.recordGenerationCost({
      category: 'image',
      ingredientId: 'ing-1',
      modelKey: null,
      organizationId: 'org-1',
    });
    await service.recordGenerationCost({
      category: 'image',
      ingredientId: 'ing-2',
      modelKey: 'bytedance/seedance-2.5',
      organizationId: null,
    });

    expect(ledger).toEqual([]);
    expect(errors).toEqual([]);
  });

  it('skips when the model row is unknown', async () => {
    await service.recordGenerationCost({
      category: 'image',
      ingredientId: 'ing-1',
      modelKey: 'unknown/model',
      organizationId: 'org-1',
    });

    expect(ledger).toEqual([]);
  });

  describe('when the hold froze a provider price', () => {
    const record = (durationSeconds?: number) =>
      service.recordGenerationCost({
        category: 'video',
        durationSeconds,
        ingredientId: 'ing-1',
        modelKey: 'vendor/variant-video',
        organizationId: 'org-1',
      });

    it('records the variant that ran, at the seconds it returned', async () => {
      holdQuote(variantProfile, {
        duration: 8,
        selectors: { resolution: '2K' },
      });

      await record(6);

      expect(errors).toEqual([]);
      expect(ledger).toEqual([
        expect.objectContaining({
          costEvidence: 'calculated',
          isByok: false,
          pricingSnapshot: {
            customerQuotedCredits: 320,
            quotedProviderCostUsd: 1.6,
            rateVersion: 'v1',
          },
          provider: 'replicate',
          units: 6,
          vendorCostMicros: 1_200_000,
        }),
      ]);
    });

    it('prefers the frozen variant to the rate configured on the model', async () => {
      holdQuote(variantProfile, {
        duration: 8,
        selectors: { resolution: '2K' },
      });
      seedModel({ ...variantProfile, providerCostUsd: 0.1 });

      await record(8);

      expect(ledger).toEqual([
        expect.objectContaining({ vendorCostMicros: 1_600_000 }),
      ]);
    });

    it('records one share of a quote that covers several outputs', async () => {
      holdQuote(variantProfile, {
        duration: 8,
        outputs: 4,
        requests: 4,
        selectors: { resolution: '768P' },
      });

      await record(8);

      expect(ledger).toEqual([
        expect.objectContaining({ vendorCostMicros: 800_000 }),
      ]);
    });

    it.each([
      ['no length was measured', undefined],
      ['the measured length is not a length on the rate sheet', 8.04],
    ])('keeps the frozen cost when %s', async (_reason, measured) => {
      holdQuote(
        {
          ...variantProfile,
          requiredSelectorKeys: ['duration'],
          reviewedPricing: {
            ...variantPricing,
            rates: [
              {
                component: 'video',
                unit: 'output',
                unitPriceUsd: 0.9,
                when: { duration: 8 },
              },
            ],
          },
        },
        { duration: 8, selectors: { duration: 8 } },
      );

      await record(measured);

      expect(ledger).toEqual([
        expect.objectContaining({
          costEvidence: 'calculated',
          vendorCostMicros: 900_000,
        }),
      ]);
    });

    it('records nothing spent on a key the customer brought', async () => {
      holdQuote(variantProfile, {
        duration: 8,
        selectors: { resolution: '2K' },
      });
      activeByok.add(`org-1:${ByokProvider.REPLICATE}`);

      await record(8);

      expect(ledger).toEqual([
        expect.objectContaining({
          costEvidence: 'byok',
          isByok: true,
          vendorCostMicros: 0,
        }),
      ]);
      expect(ledger[0]).not.toHaveProperty('pricingSnapshot');
    });

    it('ignores the frozen price when another model produced the output', async () => {
      holdQuote(variantProfile, {
        duration: 8,
        selectors: { resolution: '2K' },
      });

      await service.recordGenerationCost({
        category: 'video',
        durationSeconds: 5,
        ingredientId: 'ing-1',
        modelKey: 'bytedance/seedance-2.5',
        organizationId: 'org-1',
      });

      expect(ledger).toEqual([
        expect.objectContaining({ vendorCostMicros: 1_200_000 }),
      ]);
    });

    it('leaves the cost unknown when the quote only knew a credit price', async () => {
      holdQuote(
        {
          ...variantProfile,
          cost: 50,
          pricingType: 'flat',
          requiredSelectorKeys: [],
          requiresReviewedRates: false,
          reviewedPricing: null,
        },
        {},
      );

      await record(8);

      expect(ledger).toEqual([
        expect.objectContaining({
          costEvidence: 'unknown',
          vendorCostMicros: 0,
        }),
      ]);
    });
  });

  it('never throws when the ledger write fails', async () => {
    isLedgerDown = true;

    await expect(
      service.recordGenerationCost({
        category: 'video',
        durationSeconds: 10,
        ingredientId: 'ing-1',
        modelKey: 'bytedance/seedance-2.5',
        organizationId: 'org-1',
      }),
    ).resolves.toBeUndefined();
    expect(errors).toEqual([
      'MediaGenerationCostService failed to record media vendor cost',
    ]);
  });
});
