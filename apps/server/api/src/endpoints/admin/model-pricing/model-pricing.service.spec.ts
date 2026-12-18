import {
  buildGuardedDelegate,
  type GuardedRow,
} from '@api/collections/models/testing/cloud-guarded-delegate';
import { projectModelBillablePricingProfile } from '@api/collections/models/utils/model-billable-pricing-profile.util';
import {
  buildOpenRouterTokenRatePricing,
  OPENROUTER_TOKEN_RATE_FAMILY,
  openRouterTokenRateVersion,
} from '@api/collections/models/utils/openrouter-token-rate.util';
import {
  AdminModelPricingService,
  projectAdminModelPricing,
} from '@api/endpoints/admin/model-pricing/model-pricing.service';
import { seedReviewedProviderRates } from '@api/seeds/reviewed-provider-rates-seed';
import { quoteModelBillablePricing } from '@genfeedai/pricing';
import {
  type Model,
  type ModelProviderContract,
  Prisma,
} from '@genfeedai/prisma';
import { runWithTenantContext } from '@libs/prisma/tenant-context';
import { BadRequestException, ConflictException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';

vi.mock('@api/seeds/reviewed-provider-rates-seed', () => ({
  seedReviewedProviderRates: vi.fn(),
}));

vi.mock('@genfeedai/prisma', async () => {
  const { canonicalPrismaMock } = await import(
    '@api/shared/testing/prisma-mock'
  );
  const actual =
    await vi.importActual<typeof import('@genfeedai/prisma')>(
      '@genfeedai/prisma',
    );
  return { ...canonicalPrismaMock(), Prisma: actual.Prisma };
});

const model = {
  id: 'model',
  key: 'provider/model',
  provider: 'replicate',
  category: 'video',
  lifecycle: 'AVAILABLE',
  isActive: true,
  isFree: false,
  cost: 0,
  costPerUnit: null,
  minCost: null,
  pricingType: 'per-second',
  providerCostUsd: null,
  defaultDuration: 10,
  durations: [5, 10],
  reviewedProviderContractVersion: null,
  pendingProviderContractVersion: null,
  providerInputSchema: null,
  config: { privateKey: 'must-not-escape' },
} as unknown as Model;
const contract = {
  version: 'reviewed',
  pricing: [
    {
      source: 'provider-rate-page',
      sourceUrl: 'https://replicate.com/provider/model',
      verifiedAt: '2026-09-30T00:00:00Z',
    },
  ],
  currency: 'USD',
  billingUnit: 'second',
  unitPrice: '0.2',
  conditionalDimensions: {},
  reviewStatus: 'approved',
  mappingStatus: 'supported',
  lastSeenAt: new Date('2026-09-30T00:00:00Z'),
} as unknown as ModelProviderContract;
const retrievedAt = '2026-09-30T00:00:00Z';

describe('operator model pricing projection', () => {
  it('leaves unknown zero-price configuration unresolved and excludes provider config', () => {
    const row = projectAdminModelPricing(model, [], 1, retrievedAt);
    expect(row.status).toBe('unresolved');
    expect(row.effectiveSampleCredits).toBeNull();
    expect(row.reasons.join(' ')).toContain('not an explicit free model');
    expect(JSON.stringify(row)).not.toContain('must-not-escape');
  });
  it('reports the approved scalar unit rate and a correctly metered single-output sample', () => {
    const row = projectAdminModelPricing(
      {
        ...model,
        providerCostUsd: 0.2,
        reviewedProviderContractVersion: 'reviewed',
      },
      [contract],
      1,
      retrievedAt,
    );
    expect(row.status).toBe('verified');
    expect(row.effectiveUnitCredits).toBe(20);
    expect(row.effectiveSampleCredits).toBe(200);
  });
  it('reports mismatch and missing quantities without inventing a fallback duration', () => {
    const row = projectAdminModelPricing(
      {
        ...model,
        providerCostUsd: 0.1,
        defaultDuration: null,
        reviewedProviderContractVersion: 'reviewed',
      },
      [contract],
      1,
      retrievedAt,
    );
    expect(row.status).toBe('discrepant');
    expect(row.effectiveSampleCredits).toBeNull();
  });
  it('conditional or stale evidence cannot be verified as a scalar quote', () => {
    const configured = {
      ...model,
      providerCostUsd: 0.2,
      reviewedProviderContractVersion: 'reviewed',
    };
    expect(
      projectAdminModelPricing(
        configured,
        [{ ...contract, conditionalDimensions: { resolution: '1080p' } }],
        1,
        retrievedAt,
      ).status,
    ).toBe('unresolved');
    expect(
      projectAdminModelPricing(
        configured,
        [
          {
            ...contract,
            pricing: [
              {
                sourceUrl: 'https://replicate.com/provider/model',
              },
            ],
          },
        ],
        1,
        retrievedAt,
      ).status,
    ).toBe('unresolved');
  });
  it('does not call old evidence stale: rates are refreshed, never expired', () => {
    const row = projectAdminModelPricing(
      {
        ...model,
        providerCostUsd: 0.2,
        reviewedProviderContractVersion: 'reviewed',
      },
      [
        {
          ...contract,
          pricing: [
            {
              source: 'provider-rate-page',
              sourceUrl: 'https://replicate.com/provider/model',
              verifiedAt: '2026-01-01T00:00:00Z',
            },
          ],
        },
      ],
      1,
      retrievedAt,
    );
    expect(row.status).toBe('verified');
    expect(row.reasons.join(' ')).not.toContain('30 days');
  });
  it('registry observations, unsupported mapping and pending drift cannot count as verified', () => {
    const configured = {
      ...model,
      providerCostUsd: 0.2,
      reviewedProviderContractVersion: 'reviewed',
    };
    for (const candidate of [
      { ...contract, pricing: [{ source: 'curated-known-cost' }] },
      { ...contract, mappingStatus: 'quarantined' },
      { ...contract, unitPrice: null },
      { ...contract, unitPrice: 'NaN' },
    ])
      expect(
        projectAdminModelPricing(configured, [candidate], 1, retrievedAt)
          .status,
      ).toBe('unresolved');
  });
  describe('rate-based evidence (#6196)', () => {
    const rates = [
      {
        c: 'video_output_count',
        price: 0.19,
        when: { resolution: '768p', duration: 6 },
      },
      {
        c: 'video_output_count',
        price: 0.32,
        when: { resolution: '768p', duration: 10 },
      },
      {
        c: 'video_output_count',
        price: 0.33,
        when: { resolution: '1080p', duration: 6 },
      },
    ].map(({ c, price, when }) => ({
      component: c,
      unit: 'output',
      unitPriceUsd: price,
      when,
    }));
    const hailuo = {
      ...model,
      key: 'minimax/hailuo-2.3-fast',
      endpoint: 'minimax/hailuo-2.3-fast',
      defaultDuration: null,
      reviewedProviderContractVersion: 'rates-v1',
      providerInputSchema: {
        properties: {
          duration: { enum: [6, 10] },
          resolution: { enum: ['768p', '1080p'] },
        },
      },
    } as unknown as Model;
    const rateContract = (
      version: string,
      list: unknown[],
      extra: Record<string, unknown> = {},
    ) =>
      ({
        ...contract,
        conditionalDimensions: { resolution: ['768p', '1080p'] },
        endpoint: 'minimax/hailuo-2.3-fast',
        provider: 'replicate',
        pricing: {
          currency: 'USD',
          rates: list,
          source: 'provider-model-page',
          sourceUrl: 'https://replicate.com/minimax/hailuo-2.3-fast',
          verifiedAt: '2026-01-01T00:00:00.000Z',
        },
        unitPrice: null,
        version,
        ...extra,
      }) as unknown as ModelProviderContract;

    it('needs no action on a reviewed variant model, however old its verification', () => {
      const row = projectAdminModelPricing(
        hailuo,
        [rateContract('rates-v1', rates)],
        3.33,
        '2026-10-05T00:00:00Z',
      );
      expect(row.attentionLevel).toBeNull();
      expect(row.attention).toEqual([]);
      expect(row.status).toBe('verified');
      expect(row.effectiveSampleCredits).toBe(64);
    });

    it('shows a model red when a variant model has no reviewed rates', () => {
      const row = projectAdminModelPricing(hailuo, [], 3.33, retrievedAt);
      expect(row.attentionLevel).toBe('red');
      expect(row.attention[0]).toMatchObject({ code: 'price_missing' });
    });

    it('shows a provider price change orange with old and new prices, still pricing the approved rate', () => {
      const changed = rates.map((rate, index) =>
        index === 0 ? { ...rate, unitPriceUsd: 0.21 } : rate,
      );
      const row = projectAdminModelPricing(
        { ...hailuo, pendingProviderContractVersion: 'rates-v2' },
        [
          rateContract('rates-v1', rates),
          rateContract('rates-v2', changed, { reviewStatus: 'pending' }),
        ],
        3.33,
        '2026-10-05T00:00:00Z',
      );
      expect(row.attentionLevel).toBe('orange');
      expect(row.attention).toMatchObject([{ code: 'price_change_pending' }]);
      expect(row.pendingRateChanges).toMatchObject([
        { newPriceUsd: 0.21, oldPriceUsd: 0.19 },
      ]);
      expect(row.reviewed?.rates).toEqual(rates);
      expect(row.pending?.rates).toEqual(changed);
      expect(row.isRateApprovalAvailable).toBe(true);
      expect(row.effectiveSampleCredits).toBe(64);
    });

    it('offers no rate approval on a retired model that still holds a pending rate', () => {
      const retired = {
        ...hailuo,
        lifecycle: 'RETIRED',
        pendingProviderContractVersion: 'rates-v2',
        reviewedProviderContractVersion: null,
      } as unknown as Model;
      const row = projectAdminModelPricing(
        retired,
        [rateContract('rates-v2', rates, { reviewStatus: 'pending' })],
        3.33,
        '2026-10-05T00:00:00Z',
      );
      expect(row.isRateApprovalAvailable).toBe(false);
      expect(row.attentionLevel).toBeNull();
    });

    it('shows a never-reviewed model red with its parsed pending rates and an Approve action', () => {
      const unreviewed = {
        ...hailuo,
        pendingProviderContractVersion: 'rates-v2',
        reviewedProviderContractVersion: null,
      } as unknown as Model;
      const row = projectAdminModelPricing(
        unreviewed,
        [rateContract('rates-v2', rates, { reviewStatus: 'pending' })],
        3.33,
        '2026-10-05T00:00:00Z',
      );
      expect(row.attentionLevel).toBe('red');
      expect(row.attention[0]).toMatchObject({ code: 'price_missing' });
      expect(row.pendingRateChanges).toHaveLength(3);
      expect(row.pendingRateChanges[0]).toMatchObject({
        newPriceUsd: 0.19,
        oldPriceUsd: null,
      });
      expect(row.isRateApprovalAvailable).toBe(true);
      expect(row.reasons.join(' ')).toContain('ready to approve');
    });

    it('prices at the approved rates on the next quote after approving a never-reviewed model', async () => {
      const unreviewed = {
        ...hailuo,
        pendingProviderContractVersion: 'rates-v2',
        reviewedProviderContractVersion: null,
      } as unknown as Model;
      const pending = rateContract('rates-v2', rates, {
        reviewStatus: 'pending',
      });
      const findFirst = vi
        .fn()
        .mockResolvedValue({ ...unreviewed, providerContracts: [pending] });
      const modelUpdate = vi.fn().mockResolvedValue({ count: 1 });
      const transaction = {
        model: {
          findFirst,
          update: modelUpdate,
          updateMany: modelUpdate,
        },
        modelProviderContract: { update: vi.fn().mockResolvedValue({}) },
        platformSetting: {
          findFirst: vi
            .fn()
            .mockResolvedValue({ marginMultiplierGeneration: 3.33 }),
        },
      };
      await new AdminModelPricingService({
        $transaction: async (
          fn: (client: typeof transaction) => Promise<unknown>,
        ) => fn(transaction),
      } as never).approveRates('model', 'user-1', 'rates-v2');
      const approvedVersion =
        modelUpdate.mock.calls[0]?.[0].data.reviewedProviderContractVersion;
      expect(approvedVersion).toBe('rates-v2');

      const profile = projectModelBillablePricingProfile(
        { ...unreviewed, reviewedProviderContractVersion: approvedVersion },
        [{ ...pending, reviewStatus: 'approved' }],
      );
      expect(
        quoteModelBillablePricing(
          profile,
          {
            modelKey: 'minimax/hailuo-2.3-fast',
            provider: 'replicate',
            selectors: { duration: 6, resolution: '768p' },
          },
          3.33,
          '2026-10-05T00:00:00Z',
        ),
      ).toMatchObject({
        snapshot: { providerCostUsd: 0.19 },
        status: 'priced',
      });
    });

    it('keeps a never-reviewed model red with the mapping failure and no Approve when rates could not be read', () => {
      const row = projectAdminModelPricing(
        {
          ...hailuo,
          providerSyncFailureCode: 'rates_unavailable:unmapped_criterion:x',
          reviewedProviderContractVersion: null,
        } as unknown as Model,
        [],
        3.33,
        '2026-10-05T00:00:00Z',
      );
      expect(row.attentionLevel).toBe('red');
      expect(row.isRateApprovalAvailable).toBe(false);
      expect(row.pendingRateChanges).toEqual([]);
      expect(row.reasons.join(' ')).toContain('unmapped_criterion:x');
    });

    it('does not offer approval for a schema-only pending contract', () => {
      const row = projectAdminModelPricing(
        { ...hailuo, pendingProviderContractVersion: 'rates-v2' },
        [
          rateContract('rates-v1', rates),
          rateContract('rates-v2', rates, { reviewStatus: 'pending' }),
        ],
        3.33,
        '2026-10-05T00:00:00Z',
      );
      expect(row.attentionLevel).toBeNull();
      expect(row.isRateApprovalAvailable).toBe(false);
    });

    it('shows a failed or stale refresh orange', () => {
      const failed = projectAdminModelPricing(
        {
          ...hailuo,
          providerSyncFailureCode: 'rates_unavailable:unmapped_criterion:x',
          providerSyncStatus: 'failed',
        } as unknown as Model,
        [rateContract('rates-v1', rates)],
        3.33,
        '2026-10-05T00:00:00Z',
      );
      expect(failed.attention).toMatchObject([{ code: 'refresh_failed' }]);
      const stale = projectAdminModelPricing(
        {
          ...hailuo,
          providerPricingSyncedAt: new Date('2026-09-01T00:00:00Z'),
        } as unknown as Model,
        [rateContract('rates-v1', rates)],
        3.33,
        '2026-10-05T00:00:00Z',
      );
      expect(stale.attention).toMatchObject([{ code: 'refresh_stale' }]);
    });
  });
  it('does not invent a conversion policy when platform settings are absent', () => {
    const row = projectAdminModelPricing(
      { ...model, providerCostUsd: 0.2 },
      [],
      null,
      retrievedAt,
    );
    expect(row.effectiveUnitCredits).toBeNull();
    expect(row.status).toBe('unresolved');
  });
  it('reads the platform catalog inside a tenant request under the CLOUD guard', async () => {
    const delegate = buildGuardedDelegate('Model', [
      {
        ...model,
        isDeleted: false,
        organizationId: null,
        providerContracts: [],
      } as GuardedRow,
      {
        ...model,
        id: 'tenant-model',
        isDeleted: false,
        key: 'tenant/model',
        organizationId: 'org-1',
        providerContracts: [],
      } as GuardedRow,
    ]);
    const transaction = {
      model: delegate,
      platformSetting: { findFirst: vi.fn().mockResolvedValue(null) },
    };
    const report = await runWithTenantContext({ organizationId: 'org-1' }, () =>
      new AdminModelPricingService({
        $transaction: async (
          fn: (client: typeof transaction) => Promise<unknown>,
        ) => fn(transaction),
      } as never).getReport('https://api.example/admin/model-pricing'),
    );
    expect(report.rows.map((row) => row.key)).toEqual(['provider/model']);
  });
  it('reports the agent margin for OpenRouter text even when inactive, and generation for media', async () => {
    const transaction = {
      model: {
        findMany: async () => [
          {
            ...model,
            category: 'text',
            provider: 'openrouter',
            isActive: false,
            inputCostPerMillionTokens: 1,
            outputCostPerMillionTokens: 4,
            providerContracts: [],
          },
          { ...model, category: 'image', providerContracts: [] },
        ],
      },
      platformSetting: {
        findFirst: async () => ({
          marginMultiplierGeneration: 1.5,
          marginMultiplierAgentChat: 2.5,
        }),
      },
    };
    const report = await new AdminModelPricingService({
      $transaction: (fn: (client: typeof transaction) => Promise<unknown>) =>
        fn(transaction),
    } as never).getReport('https://api.example/admin/model-pricing');
    expect(report.rows.map((row) => row.marginMultiplier)).toEqual([2.5, 1.5]);
  });

  it('reads only the global nondeleted catalog and policy in one repeatable-read snapshot', async () => {
    const findMany = vi
      .fn()
      .mockResolvedValue([{ ...model, providerContracts: [] }]);
    const findFirst = vi
      .fn<
        (args: {
          where: { key: string; isDeleted: boolean };
        }) => Promise<{ marginMultiplierGeneration: number } | null>
      >()
      .mockResolvedValue(null);
    const transaction = { model: { findMany }, platformSetting: { findFirst } };
    const transact = vi.fn(
      async (
        fn: (client: typeof transaction) => Promise<unknown>,
        _options: unknown,
      ) => fn(transaction),
    );
    const report = await new AdminModelPricingService({
      $transaction: transact,
    } as never).getReport('https://api.example/admin/model-pricing');
    expect(findMany.mock.calls[0]?.[0].where).toEqual({
      organizationId: null,
      isDeleted: false,
    });
    expect(findFirst.mock.calls[0]?.[0].where).toEqual({
      key: 'platform',
      isDeleted: false,
    });
    expect(transact.mock.calls[0]?.[1]).toEqual({
      isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead,
    });
    expect(report.isConversionPolicyConfigured).toBe(false);
    expect(report.marginMultiplierGeneration).toBeNull();
    findFirst.mockResolvedValue({ marginMultiplierGeneration: 3.75 });
    const configured = await new AdminModelPricingService({
      $transaction: transact,
    } as never).getReport('https://api.example/admin/model-pricing');
    expect(configured.isConversionPolicyConfigured).toBe(true);
    expect(configured.marginMultiplierGeneration).toBe(3.75);
  });

  describe('usage per model', () => {
    it('adds the runs of every routed provider registration to the model and leaves other models at zero', async () => {
      const findMany = vi.fn().mockResolvedValue([
        {
          id: 'nb2',
          key: 'google/nano-banana-2',
          providerOffers: [
            { executionModel: { key: 'google/nano-banana-2' } },
            { executionModel: { key: 'fal-ai/nano-banana-2' } },
          ],
        },
        { id: 'idle', key: 'provider/idle', providerOffers: [] },
      ]);
      const queryRaw = vi.fn().mockResolvedValue([
        { generations: 3, model: 'google/nano-banana-2', vendorCostUsd: 0.3 },
        { generations: 2, model: 'fal-ai/nano-banana-2', vendorCostUsd: 0.12 },
        { generations: 9, model: 'other/model', vendorCostUsd: 5 },
      ]);

      const usage = await new AdminModelPricingService({
        $queryRaw: queryRaw,
        model: { findMany },
      } as never).getUsage(30);

      expect(findMany.mock.calls[0]?.[0].where).toEqual({
        isDeleted: false,
        organizationId: null,
      });
      expect(usage.periodDays).toBe(30);
      expect(usage.rows).toEqual([
        {
          generations: 5,
          id: 'nb2',
          key: 'google/nano-banana-2',
          vendorCostUsd: 0.42,
        },
        { generations: 0, id: 'idle', key: 'provider/idle', vendorCostUsd: 0 },
      ]);
    });
  });

  describe('approving pending provider rates (#6196)', () => {
    const rate = (price: number) => ({
      component: 'output',
      unit: 'output',
      unitPriceUsd: price,
      when: { resolution: '768p' },
    });
    const contractOf = (version: string, price: number, status: string) =>
      ({
        ...contract,
        conditionalDimensions: {},
        endpoint: 'provider/model',
        pricing: {
          currency: 'USD',
          rates: [rate(price)],
          source: 'replicate-billing-config',
          sourceUrl: 'https://replicate.com/provider/model',
          verifiedAt: '2026-10-01T00:00:00.000Z',
        },
        provider: 'replicate',
        reviewStatus: status,
        unitPrice: null,
        version,
      }) as unknown as ModelProviderContract;
    const pendingModel = (pendingVersion: string) =>
      ({
        ...model,
        endpoint: 'provider/model',
        pendingProviderContractVersion: pendingVersion,
        providerInputSchema: {
          properties: { resolution: { enum: ['768p', '1080p'] } },
        },
        reviewedProviderContractVersion: 'rates-v1',
      }) as unknown as Model;

    function transactionFor(row: Model, contracts: ModelProviderContract[]) {
      const findFirst = vi
        .fn()
        .mockResolvedValue({ ...row, providerContracts: contracts });
      const modelUpdate = vi.fn().mockResolvedValue({ count: 1 });
      const contractUpdate = vi.fn().mockResolvedValue({});
      const transaction = {
        model: {
          findFirst,
          update: modelUpdate,
          updateMany: modelUpdate,
        },
        modelProviderContract: { update: contractUpdate },
        platformSetting: {
          findFirst: vi
            .fn()
            .mockResolvedValue({ marginMultiplierGeneration: 3.33 }),
        },
      };
      const service = new AdminModelPricingService({
        $transaction: async (
          fn: (client: typeof transaction) => Promise<unknown>,
        ) => fn(transaction),
      } as never);
      return { contractUpdate, modelUpdate, service };
    }

    it('promotes the pending contract, recording the approver and time', async () => {
      const { contractUpdate, modelUpdate, service } = transactionFor(
        pendingModel('rates-v2'),
        [
          contractOf('rates-v1', 0.19, 'approved'),
          contractOf('rates-v2', 0.21, 'pending'),
        ],
      );

      await service.approveRates('model', 'user-1', 'rates-v2');

      expect(contractUpdate).toHaveBeenCalledWith({
        data: {
          reviewStatus: 'approved',
          reviewedAt: expect.any(Date),
          reviewedBy: 'user-1',
        },
        where: {
          provider_endpoint_version: {
            endpoint: 'provider/model',
            provider: 'replicate',
            version: 'rates-v2',
          },
        },
      });
      const update = modelUpdate.mock.calls[0]?.[0];
      expect(update.where).toEqual({
        id: 'model',
        isDeleted: false,
        organizationId: null,
        pendingProviderContractVersion: 'rates-v2',
      });
      expect(update.data).toMatchObject({
        pendingProviderContractVersion: null,
        providerSyncStatus: 'fresh',
        reviewedBy: 'user-1',
        reviewedProviderContractVersion: 'rates-v2',
      });
      // Registry fields are never touched by a rate approval.
      for (const field of [
        'isActive',
        'isDefault',
        'providerInputSchema',
        'providerCostUsd',
      ])
        expect(update.data).not.toHaveProperty(field);
    });

    it('refuses when no pending rates differ from the approved ones', async () => {
      const { modelUpdate, service } = transactionFor(
        pendingModel('rates-v2'),
        [
          contractOf('rates-v1', 0.19, 'approved'),
          contractOf('rates-v2', 0.19, 'pending'),
        ],
      );

      await expect(
        service.approveRates('model', 'user-1', 'rates-v2'),
      ).rejects.toThrow('No pending provider rates differ');
      expect(modelUpdate).not.toHaveBeenCalled();
    });

    it('refuses rates that would leave the model unpriceable, such as one base price for a resolution-priced model', async () => {
      const flat = {
        ...contractOf('rates-v2', 0.25, 'pending'),
        pricing: {
          currency: 'USD',
          rates: [{ ...rate(0.25), when: {} }],
          source: 'replicate-billing-config',
          sourceUrl: 'https://replicate.com/provider/model',
          verifiedAt: '2026-10-01T00:00:00.000Z',
        },
      } as unknown as ModelProviderContract;
      const { modelUpdate, service } = transactionFor(
        pendingModel('rates-v2'),
        [contractOf('rates-v1', 0.19, 'approved'), flat],
      );

      await expect(
        service.approveRates('model', 'user-1', 'rates-v2'),
      ).rejects.toThrow('would leave the model unpriceable');
      expect(modelUpdate).not.toHaveBeenCalled();
    });

    it('refuses a stale request for rates the operator did not review', async () => {
      const { contractUpdate, modelUpdate, service } = transactionFor(
        pendingModel('rates-v3'),
        [
          contractOf('rates-v1', 0.19, 'approved'),
          contractOf('rates-v3', 0.25, 'pending'),
        ],
      );

      await expect(
        service.approveRates('model', 'user-1', 'rates-v2'),
      ).rejects.toBeInstanceOf(ConflictException);
      expect(modelUpdate).not.toHaveBeenCalled();
      expect(contractUpdate).not.toHaveBeenCalled();
    });

    it('refuses when a refresh lands between the read and the promotion', async () => {
      const { contractUpdate, modelUpdate, service } = transactionFor(
        pendingModel('rates-v2'),
        [
          contractOf('rates-v1', 0.19, 'approved'),
          contractOf('rates-v2', 0.21, 'pending'),
        ],
      );
      // The compare-and-set finds the pending pointer already moved.
      modelUpdate.mockResolvedValue({ count: 0 });

      await expect(
        service.approveRates('model', 'user-1', 'rates-v2'),
      ).rejects.toBeInstanceOf(ConflictException);
      expect(contractUpdate).not.toHaveBeenCalled();
    });

    it('promotes under the real CLOUD tenant guard while a tenant context is active', async () => {
      const pending = contractOf('rates-v2', 0.21, 'pending');
      const delegate = buildGuardedDelegate('Model', [
        {
          ...pendingModel('rates-v2'),
          id: 'model',
          isDeleted: false,
          organizationId: null,
          providerContracts: [
            contractOf('rates-v1', 0.19, 'approved'),
            pending,
          ],
        } as unknown as GuardedRow,
      ]);
      const contractUpdate = vi.fn().mockResolvedValue({});
      const transaction = {
        model: delegate,
        modelProviderContract: { update: contractUpdate },
        platformSetting: {
          findFirst: vi
            .fn()
            .mockResolvedValue({ marginMultiplierGeneration: 3.33 }),
        },
      };

      await runWithTenantContext({ organizationId: 'org-1' }, () =>
        new AdminModelPricingService({
          $transaction: async (
            fn: (client: typeof transaction) => Promise<unknown>,
          ) => fn(transaction),
        } as never).approveRates('model', 'user-1', 'rates-v2'),
      );

      expect(delegate.updateMany).toHaveBeenCalledTimes(1);
      expect(contractUpdate).toHaveBeenCalledTimes(1);
    });

    it('reports an unknown model as not found', async () => {
      const findFirst = vi.fn().mockResolvedValue(null);
      const service = new AdminModelPricingService({
        $transaction: async (fn: (client: unknown) => Promise<unknown>) =>
          fn({
            model: { findFirst },
            platformSetting: { findFirst: vi.fn().mockResolvedValue(null) },
          }),
      } as never);

      await expect(
        service.approveRates('missing', 'user-1', 'rates-v2'),
      ).rejects.toThrow('not found');
    });
  });
});

describe('OpenRouter list price changes', () => {
  const observed = { inputUsdPerMillion: 2, outputUsdPerMillion: 8 };
  const version = openRouterTokenRateVersion(observed);
  const textModel = {
    ...model,
    category: 'text',
    defaultDuration: null,
    durations: [],
    endpoint: 'acme/chat',
    inputCostPerMillionTokens: 1,
    key: 'acme/chat',
    operatorOverriddenFields: ['label'],
    outputCostPerMillionTokens: 4,
    pendingProviderContractVersion: version,
    pricingType: 'flat',
    provider: 'openrouter',
    providerSyncStatus: 'review_required',
  } as unknown as Model;
  const tokenContract = {
    ...contract,
    billingUnit: null,
    endpoint: 'acme/chat',
    pricing: buildOpenRouterTokenRatePricing(
      observed,
      'https://openrouter.ai/api/v1/models',
      new Date(retrievedAt),
    ),
    provider: 'openrouter',
    reviewStatus: 'pending',
    schemaFamily: OPENROUTER_TOKEN_RATE_FAMILY,
    unitPrice: null,
    version,
  } as unknown as ModelProviderContract;

  function serviceFor(row: Model) {
    const modelUpdate = vi.fn().mockResolvedValue({ count: 1 });
    const contractUpdate = vi.fn().mockResolvedValue({});
    const transaction = {
      model: {
        findFirst: vi
          .fn()
          .mockResolvedValue({ ...row, providerContracts: [tokenContract] }),
        updateMany: modelUpdate,
      },
      modelProviderContract: { update: contractUpdate },
      platformSetting: {
        findFirst: vi
          .fn()
          .mockResolvedValue({ marginMultiplierGeneration: 3.33 }),
      },
    };
    const service = new AdminModelPricingService({
      $transaction: async (
        fn: (client: typeof transaction) => Promise<unknown>,
      ) => fn(transaction),
    } as never);
    return { contractUpdate, modelUpdate, service };
  }

  it('shows a changed price as orange with old and new rates to approve', () => {
    const row = projectAdminModelPricing(
      textModel,
      [tokenContract],
      3.33,
      retrievedAt,
    );

    expect(row.attentionLevel).toBe('orange');
    expect(row.attention.map((item) => item.code)).toEqual([
      'price_change_pending',
    ]);
    expect(row.isRateApprovalAvailable).toBe(true);
    expect(row.pendingRateChanges).toEqual([
      {
        component: 'input',
        newPriceUsd: 0.000002,
        oldPriceUsd: 0.000001,
        unit: 'input-token',
        variant: 'input tokens',
      },
      {
        component: 'output',
        newPriceUsd: 0.000008,
        oldPriceUsd: 0.000004,
        unit: 'output-token',
        variant: 'output tokens',
      },
    ]);
    expect(row.pending?.sourceUrl).toBe('https://openrouter.ai/api/v1/models');
    expect(row.inputCostPerMillionTokens).toBe(1);
    expect(row.outputCostPerMillionTokens).toBe(4);
  });

  it('writes the token columns only on approval and pins them against the seed', async () => {
    const { contractUpdate, modelUpdate, service } = serviceFor(textModel);

    await service.approveRates('model', 'user-1', version);

    const update = modelUpdate.mock.calls[0]?.[0];
    expect(update.where).toMatchObject({
      id: 'model',
      operatorOverriddenFields: { equals: ['label'] },
      providerSyncStatus: 'review_required',
      pendingProviderContractVersion: version,
    });
    expect(update.data).toEqual({
      inputCostPerMillionTokens: 2,
      operatorOverriddenFields: [
        'label',
        'inputCostPerMillionTokens',
        'outputCostPerMillionTokens',
      ],
      outputCostPerMillionTokens: 8,
      pendingProviderContractVersion: null,
      providerSyncFailedAt: null,
      providerSyncFailureCode: null,
      providerSyncStatus: 'fresh',
      reviewedAt: expect.any(Date),
      reviewedBy: 'user-1',
    });
    expect(contractUpdate).toHaveBeenCalledWith({
      data: {
        reviewStatus: 'approved',
        reviewedAt: expect.any(Date),
        reviewedBy: 'user-1',
      },
      where: {
        provider_endpoint_version: {
          endpoint: 'acme/chat',
          provider: 'openrouter',
          version,
        },
      },
    });
  });

  it('keeps the delisting warning when a pending token rate is approved', async () => {
    const delisted = {
      ...textModel,
      providerSyncStatus: 'delisted',
      providerSyncFailureCode: 'delisted_by_provider',
    };
    const { service, modelUpdate } = serviceFor(delisted);
    await service.approveRates('model', 'user-1', version);
    expect({
      ...delisted,
      ...modelUpdate.mock.calls[0]?.[0].data,
    }).toMatchObject({
      providerSyncStatus: 'delisted',
      providerSyncFailureCode: 'delisted_by_provider',
      pendingProviderContractVersion: null,
    });
  });

  it('refuses a price the operator did not review', async () => {
    const { modelUpdate, service } = serviceFor(textModel);

    await expect(
      service.approveRates('model', 'user-1', 'openrouter-token-rates:old'),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(modelUpdate).not.toHaveBeenCalled();
  });

  it('offers nothing to approve on a retired model', async () => {
    const retired = { ...textModel, lifecycle: 'RETIRED' } as unknown as Model;
    const { modelUpdate, service } = serviceFor(retired);

    await expect(
      service.approveRates('model', 'user-1', version),
    ).rejects.toThrow('No pending provider rates differ');
    expect(modelUpdate).not.toHaveBeenCalled();
  });
});

describe('derived reviewed variant report samples', () => {
  it('reports canonical reviewed sample prices while admission separately requires dispatch evidence', () => {
    const row = projectAdminModelPricing(
      {
        ...model,
        key: 'openai/gpt-image-2',
        endpoint: 'openai/gpt-image-2',
        category: 'image',
        hasAudioToggle: false,
        hasResolutionOptions: false,
        reviewedProviderContractVersion: 'v1',
        providerInputSchema: {
          properties: { quality: { type: 'string', enum: ['medium'] } },
        },
      } as unknown as Model,
      [
        {
          ...contract,
          provider: 'replicate',
          endpoint: 'openai/gpt-image-2',
          version: 'v1',
          conditionalDimensions: { model_variant: ['medium'] },
          pricing: {
            currency: 'USD',
            sourceUrl: 'https://replicate.com/openai/gpt-image-2',
            verifiedAt: retrievedAt,
            rates: [
              {
                component: 'output',
                unit: 'output',
                unitPriceUsd: 0.047,
                when: { model_variant: 'medium' },
              },
            ],
            variantRules: [
              {
                criterionTitle: 'model variant',
                selectorKey: 'model_variant',
                derive: {
                  kind: 'field',
                  field: 'quality',
                  fieldType: 'string',
                  valueMap: { medium: 'medium' },
                  default: 'medium',
                },
              },
            ],
          },
        } as unknown as ModelProviderContract,
      ],
      3.33,
      retrievedAt,
    );
    expect(row.status).toBe('verified');
    expect(row.effectiveUnitCredits).toBe(16);
    expect(row.effectiveSampleCredits).toBe(16);
    expect(row.attention.some((item) => item.level === 'red')).toBe(false);
  });
});

describe('token-priced text models in the pricing report', () => {
  const textModel = {
    ...model,
    category: 'text',
    inputCostPerMillionTokens: 3,
    outputCostPerMillionTokens: 15,
    pricingType: 'per-token',
  } as unknown as Model;

  it('verifies an active text row with positive token rates', () => {
    const row = projectAdminModelPricing(textModel, [], 3.33, retrievedAt);

    expect(row.status).toBe('verified');
    expect(row.reasons).toEqual([]);
    expect(row.attentionLevel).toBeNull();
  });

  it.each([
    ['no input rate', { inputCostPerMillionTokens: null }],
    ['a zero output rate', { outputCostPerMillionTokens: 0 }],
    ['a switched-off row', { isActive: false }],
  ])('leaves a text row with %s unresolved', (_label, overrides) => {
    const row = projectAdminModelPricing(
      { ...textModel, ...overrides } as Model,
      [],
      3.33,
      retrievedAt,
    );

    expect(row.status).toBe('unresolved');
  });
});

describe('inactive models in the pricing report', () => {
  const sheetContract = {
    ...contract,
    endpoint: 'provider/model',
    provider: 'replicate',
    version: 'sheet-v1',
    pricing: {
      currency: 'USD',
      rates: [
        {
          component: 'output',
          isPerOutput: true,
          unit: 'second',
          unitPriceUsd: 0.06,
          when: {},
        },
      ],
      source: 'provider-model-page',
      sourceUrl: 'https://replicate.com/provider/model',
      verifiedAt: retrievedAt,
    },
  } as unknown as ModelProviderContract;
  const inactive = {
    ...model,
    endpoint: 'provider/model',
    isActive: false,
    pricingType: 'flat',
    providerCostUsd: null,
  } as unknown as Model;

  it('quotes a seeded row from its reviewed rates although it is switched off', () => {
    const row = projectAdminModelPricing(
      { ...inactive, reviewedProviderContractVersion: 'sheet-v1' } as Model,
      [sheetContract],
      3.33,
      retrievedAt,
    );

    expect(row.isActive).toBe(false);
    expect(row.effectiveUnitCredits).toBeGreaterThan(0);
    expect(row.attentionLevel).toBeNull();
  });

  it('flags a switched-off row with no price, so the alert and Fix all cover it', () => {
    const row = projectAdminModelPricing(inactive, [], 3.33, retrievedAt);

    expect(row.attentionLevel).toBe('red');
  });

  it('does not flag a switched-off draft awaiting its first review, such as one from a provider with no price API', () => {
    const row = projectAdminModelPricing(
      { ...inactive, reviewStatus: 'pending' } as Model,
      [],
      3.33,
      retrievedAt,
    );

    expect(row.attentionLevel).toBeNull();
    expect(row.status).toBe('unresolved');
  });

  it('keeps a draft approvable without alerting while its rates wait for review', () => {
    const row = projectAdminModelPricing(
      {
        ...inactive,
        pendingProviderContractVersion: 'sheet-v1',
        reviewStatus: 'pending',
      } as Model,
      [{ ...sheetContract, reviewStatus: 'pending' }],
      3.33,
      retrievedAt,
    );

    expect(row.attentionLevel).toBeNull();
    expect(row.isRateApprovalAvailable).toBe(true);
    expect(row.pending?.rates).toHaveLength(1);
  });

  it('still flags a switched-on row awaiting review that cannot quote', () => {
    const row = projectAdminModelPricing(
      { ...inactive, isActive: true, reviewStatus: 'pending' } as Model,
      [],
      3.33,
      retrievedAt,
    );

    expect(row.attentionLevel).toBe('red');
  });

  it('does not flag a switched-off draft whose provider publishes no readable rate: nothing to approve', () => {
    const row = projectAdminModelPricing(
      {
        ...inactive,
        providerSyncFailureCode: 'rates_unavailable:no_billing_config',
        providerSyncStatus: 'quarantined',
      } as Model,
      [],
      3.33,
      retrievedAt,
    );

    expect(row.attentionLevel).toBeNull();
  });

  it('still flags the same unreadable row once it is switched on', () => {
    const row = projectAdminModelPricing(
      {
        ...inactive,
        isActive: true,
        providerSyncFailureCode: 'rates_unavailable:no_billing_config',
        providerSyncStatus: 'quarantined',
      } as Model,
      [],
      3.33,
      retrievedAt,
    );

    expect(row.attentionLevel).toBe('red');
  });

  it('does not flag a switched-off row a reviewer rejected: that decision is recorded', () => {
    const row = projectAdminModelPricing(
      { ...inactive, reviewStatus: 'rejected' } as Model,
      [],
      3.33,
      retrievedAt,
    );

    expect(row.attentionLevel).toBeNull();
  });

  it('still flags a rejected row that is switched on', () => {
    const row = projectAdminModelPricing(
      { ...inactive, isActive: true, reviewStatus: 'rejected' } as Model,
      [],
      3.33,
      retrievedAt,
    );

    expect(row.attentionLevel).toBe('red');
  });

  it('never flags a retired row, which dispatch stops on', () => {
    const row = projectAdminModelPricing(
      { ...inactive, lifecycle: 'RETIRED' } as unknown as Model,
      [],
      3.33,
      retrievedAt,
    );

    expect(row.attentionLevel).toBeNull();
  });

  it('does not flag a switched-off row the rate sheet deliberately leaves unpriced', () => {
    const row = projectAdminModelPricing(
      { ...inactive, endpoint: 'argil/atom', key: 'argil/atom' } as Model,
      [],
      3.33,
      retrievedAt,
    );

    expect(row.attentionLevel).toBeNull();
  });

  it('still flags an active row the rate sheet leaves unpriced', () => {
    const row = projectAdminModelPricing(
      {
        ...inactive,
        endpoint: 'argil/atom',
        isActive: true,
        key: 'argil/atom',
      } as Model,
      [],
      3.33,
      retrievedAt,
    );

    expect(row.attentionLevel).toBe('red');
  });
});

describe('fixing model pricing', () => {
  function pricingRow(overrides: Record<string, unknown>) {
    return {
      attention: [],
      attentionLevel: null,
      id: 'model',
      isRateApprovalAvailable: false,
      key: 'provider/model',
      pending: null,
      provider: 'replicate',
      reasons: [],
      ...overrides,
    };
  }

  function buildService(
    rows: ReturnType<typeof pricingRow>[],
    models: Array<Record<string, string>> = [],
  ) {
    const findMany = vi.fn().mockResolvedValue(models);
    const service = new AdminModelPricingService({
      model: { findMany },
    } as never);
    vi.spyOn(service, 'getReport').mockResolvedValue({ rows } as never);
    const approveRates = vi.spyOn(service, 'approveRates');
    vi.mocked(seedReviewedProviderRates).mockReset();
    vi.mocked(seedReviewedProviderRates).mockResolvedValue(0);
    return { approveRates, findMany, service };
  }

  it('approves pending rates, queues a sync for models without rates and reports the rest', async () => {
    const { service, approveRates } = buildService([
      pricingRow({
        attentionLevel: 'red',
        id: 'approvable',
        isRateApprovalAvailable: true,
        key: 'fal/approvable',
        pending: { version: 'rates-v2' },
        provider: 'fal',
      }),
      pricingRow({
        attentionLevel: 'red',
        id: 'no-rates',
        key: 'replicate/no-rates',
      }),
      pricingRow({
        attention: [{ level: 'red', reason: 'Price missing' }],
        attentionLevel: 'red',
        id: 'manual',
        key: 'openai/manual',
        provider: 'openai',
      }),
      pricingRow({ id: 'fine', key: 'fal/fine', provider: 'fal' }),
    ]);
    approveRates.mockResolvedValue({} as never);

    const result = await service.fixPricing('operator-1');

    expect(approveRates).toHaveBeenCalledTimes(1);
    expect(approveRates).toHaveBeenCalledWith(
      'approvable',
      'operator-1',
      'rates-v2',
    );
    expect(result).toEqual({
      approved: [{ id: 'approvable', key: 'fal/approvable' }],
      changed: [],
      repaired: [],
      syncQueued: [
        { id: 'no-rates', key: 'replicate/no-rates', provider: 'replicate' },
      ],
      unresolved: [
        { id: 'manual', key: 'openai/manual', reason: 'Price missing' },
      ],
    });
  });

  it('fixes only the named models', async () => {
    const { service, approveRates } = buildService([
      pricingRow({
        attentionLevel: 'orange',
        id: 'one',
        isRateApprovalAvailable: true,
        pending: { version: 'v2' },
      }),
      pricingRow({
        attentionLevel: 'orange',
        id: 'two',
        isRateApprovalAvailable: true,
        pending: { version: 'v2' },
      }),
    ]);
    approveRates.mockResolvedValue({} as never);

    const result = await service.fixPricing('operator-1', ['two']);

    expect(approveRates).toHaveBeenCalledTimes(1);
    expect(result.approved.map((entry) => entry.id)).toEqual(['two']);
  });

  it('reports rates that would un-price a model instead of approving them or failing the run', async () => {
    const { service, approveRates } = buildService([
      pricingRow({
        attentionLevel: 'orange',
        id: 'flat',
        isRateApprovalAvailable: true,
        key: 'fal/flat',
        pending: { version: 'v2' },
      }),
    ]);
    approveRates.mockRejectedValue(
      new BadRequestException('Approving these rates would leave it unpriced'),
    );

    const result = await service.fixPricing('operator-1');

    expect(result.approved).toEqual([]);
    expect(result.unresolved).toEqual([
      {
        id: 'flat',
        key: 'fal/flat',
        reason: 'Approving these rates would leave it unpriced',
      },
    ]);
  });

  it('reports a model whose rates changed mid-run instead of failing the run', async () => {
    const { service, approveRates } = buildService([
      pricingRow({
        attentionLevel: 'red',
        id: 'raced',
        isRateApprovalAvailable: true,
        pending: { version: 'v2' },
      }),
      pricingRow({
        attentionLevel: 'red',
        id: 'fine',
        isRateApprovalAvailable: true,
        pending: { version: 'v3' },
      }),
    ]);
    approveRates
      .mockRejectedValueOnce(new ConflictException('changed'))
      .mockResolvedValueOnce({} as never);

    const result = await service.fixPricing('operator-1');

    expect(result.changed.map((entry) => entry.id)).toEqual(['raced']);
    expect(result.approved.map((entry) => entry.id)).toEqual(['fine']);
  });

  describe('re-applying the reviewed rate sheet', () => {
    const h3Max = {
      endpoint: 'minimax/h3-max/text-to-video',
      id: 'h3-max',
      key: 'fal/minimax/h3-max/text-to-video',
      provider: 'fal',
    };
    const h3MaxRow = pricingRow({
      attention: [
        {
          level: 'red',
          reason:
            'Provider pricing dimension requires an explicit selected value',
        },
      ],
      attentionLevel: 'red',
      id: 'h3-max',
      key: 'fal/minimax/h3-max/text-to-video',
      provider: 'fal',
    });

    it('prices a model the sync cannot, by re-applying its sheet as the operator', async () => {
      const { approveRates, service } = buildService([h3MaxRow], [h3Max]);
      vi.mocked(seedReviewedProviderRates).mockResolvedValue(1);
      vi.spyOn(service, 'getReport')
        .mockResolvedValueOnce({ rows: [h3MaxRow] } as never)
        .mockResolvedValueOnce({
          rows: [pricingRow({ id: 'h3-max' })],
        } as never);

      const result = await service.fixPricing('operator-1');

      expect(result.repaired).toEqual([
        { id: 'h3-max', key: 'fal/minimax/h3-max/text-to-video' },
      ]);
      expect(result.syncQueued).toEqual([]);
      expect(approveRates).not.toHaveBeenCalled();
      const [, entries, , options] =
        vi.mocked(seedReviewedProviderRates).mock.calls[0] ?? [];
      expect(entries?.map((entry) => entry.endpoint)).toEqual([
        'minimax/h3-max/text-to-video',
      ]);
      expect(options).toEqual({ reviewedBy: 'operator-1' });
    });

    it('falls back to the provider sync when the sheet cannot be applied', async () => {
      const { service } = buildService([h3MaxRow], [h3Max]);

      const result = await service.fixPricing('operator-1');

      expect(result.repaired).toEqual([]);
      expect(result.syncQueued).toEqual([
        {
          id: 'h3-max',
          key: 'fal/minimax/h3-max/text-to-video',
          provider: 'fal',
        },
      ]);
    });

    it('reports a re-applied sheet that still cannot price instead of claiming a repair', async () => {
      const { service } = buildService([h3MaxRow], [h3Max]);
      vi.mocked(seedReviewedProviderRates).mockResolvedValue(1);
      vi.spyOn(service, 'getReport').mockResolvedValue({
        rows: [h3MaxRow],
      } as never);

      const result = await service.fixPricing('operator-1');

      expect(result.repaired).toEqual([]);
      expect(result.unresolved).toEqual([
        {
          id: 'h3-max',
          key: 'fal/minimax/h3-max/text-to-video',
          reason:
            'Provider pricing dimension requires an explicit selected value',
        },
      ]);
    });

    it('leaves a model without a sheet entry to the approval path', async () => {
      const { findMany, service } = buildService(
        [pricingRow({ attentionLevel: 'red', id: 'plain', provider: 'fal' })],
        [
          {
            endpoint: 'no/sheet',
            id: 'plain',
            key: 'fal/no/sheet',
            provider: 'fal',
          },
        ],
      );

      await service.fixPricing('operator-1');

      expect(findMany).toHaveBeenCalledTimes(1);
      expect(seedReviewedProviderRates).not.toHaveBeenCalled();
    });
  });
});
