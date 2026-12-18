import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { ModelsService } from '@api/collections/models/services/models.service';
import { ModelProvider } from '@genfeedai/contracts';
import type {
  IFalModel,
  IFalPriceEstimate,
} from '@workers/interfaces/model-discovery.interface';
import type { FalPriceEstimator } from '@workers/services/fal-estimate-pricing.util';
import { FalModelContractSyncService } from '@workers/services/fal-model-contract-sync.service';
import { hashProviderContract } from '@workers/services/provider-contract.util';

const fixtureDir = fileURLToPath(
  new URL('../../test/fixtures/fal/', import.meta.url),
);
const imageOpenapi = JSON.parse(
  readFileSync(join(fixtureDir, 'image-openapi.json'), 'utf8'),
) as Record<string, unknown>;
const videoOpenapi = JSON.parse(
  readFileSync(join(fixtureDir, 'video-openapi.json'), 'utf8'),
) as Record<string, unknown>;
const pricingFixture = JSON.parse(
  readFileSync(join(fixtureDir, 'pricing.json'), 'utf8'),
) as { prices: Array<Record<string, unknown>> };

/** The image fixture without its image_size input: no pricing selector. */
const flatImageOpenapi = structuredClone(imageOpenapi);
const flatInput = (
  flatImageOpenapi.components as {
    schemas: { ModernImageEditInput: { properties: Record<string, unknown> } };
  }
).schemas.ModernImageEditInput;
delete flatInput.properties.image_size;

function providerModel(
  endpoint = 'fal-ai/per-image',
  openapi: Record<string, unknown> = flatImageOpenapi,
): IFalModel {
  return {
    endpoint_id: endpoint,
    metadata: { category: 'image-to-image', status: 'active' },
    openapi,
  };
}

const unsupportedAnswer: IFalPriceEstimate = {
  endpoint_id: 'fal-ai/per-image',
  error: { type: 'not_supported' },
  index: 0,
  per_request: null,
  status: 'failed',
};
/** fal has no estimate for most endpoints. */
const noEstimate: FalPriceEstimator = (items) =>
  Promise.resolve(items.map(() => unsupportedAnswer));

function price(endpoint: string): Array<Record<string, unknown>> {
  return pricingFixture.prices.filter(
    (candidate) => candidate.endpoint_id === endpoint,
  );
}

const reviewedContract = {
  conditionalDimensions: {},
  discoveredAt: new Date('2026-08-01T00:00:00Z'),
  endpoint: 'fal-ai/per-image',
  id: 'reviewed-contract',
  lastSeenAt: new Date('2026-09-01T00:00:00Z'),
  inputSchema: { type: 'object' },
  mappingStatus: 'supported',
  openapi: { openapi: '3.0.0' },
  outputSchema: { type: 'object' },
  pricing: [
    {
      conditionalDimensions: {},
      currency: 'USD',
      endpoint: 'fal-ai/per-image',
      unit: 'image',
      unitPrice: '0.025',
    },
  ],
  provider: ModelProvider.FAL,
  reviewStatus: 'approved',
  version: 'sha256:reviewed',
};
const reviewedModel = {
  endpoint: 'fal-ai/per-image',
  id: 'model-1',
  isActive: true,
  key: 'fal-ai/per-image',
  provider: ModelProvider.FAL,
  reviewedProviderContractVersion: 'sha256:reviewed',
};

type ReviewedContractFixture = Omit<typeof reviewedContract, 'pricing'> & {
  pricing: unknown;
};

function harness(reviewed: ReviewedContractFixture | null = null) {
  const modelProviderContract = {
    findUnique: vi.fn(),
    update: vi.fn(),
    upsert: vi.fn(),
  };
  const model = { update: vi.fn(), updateMany: vi.fn() };
  const service = new FalModelContractSyncService({
    prisma: { model, modelProviderContract },
  } as unknown as ModelsService);

  modelProviderContract.upsert.mockImplementation(({ create }) =>
    Promise.resolve({ ...create, id: 'contract-1' }),
  );
  modelProviderContract.findUnique.mockResolvedValue(reviewed);
  modelProviderContract.update.mockResolvedValue({});
  model.update.mockResolvedValue({ id: 'model-1' });
  model.updateMany.mockResolvedValue({ count: 1 });
  return { model, modelProviderContract, service };
}

describe('FalModelContractSyncService', () => {
  it('stores an exact candidate and stamps a pending candidate for a new endpoint', async () => {
    const { model, modelProviderContract, service } = harness();
    const now = new Date('2026-08-22T10:00:00.000Z');

    const result = await service.synchronizeModel(
      {
        endpoint: 'fal-ai/per-image',
        id: 'model-1',
        isActive: false,
        provider: ModelProvider.FAL,
        reviewedProviderContractVersion: null,
      },
      providerModel(),
      price('fal-ai/per-image'),
      noEstimate,
      now,
    );

    expect(result).toMatchObject({ drifted: false, quarantined: false });
    expect(modelProviderContract.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        create: expect.objectContaining({
          billingUnit: 'image',
          currency: 'USD',
          endpoint: 'fal-ai/per-image',
          mappingStatus: 'supported',
          modelId: 'model-1',
          provider: ModelProvider.FAL,
          unitPrice: '0.025',
          unitPriceMicros: 25_000n,
        }),
      }),
    );
    expect(model.update).toHaveBeenCalledWith({
      data: expect.objectContaining({
        pendingProviderContractVersion: result.version,
        providerSyncStatus: 'review_required',
      }),
      where: { id: 'model-1' },
    });
    expect(model.update.mock.calls[0]?.[0].data).not.toHaveProperty('isActive');
  });

  it('holds a new endpoint whose one flat price leaves a pricing selector unpriced', async () => {
    const { model, modelProviderContract, service } = harness();

    const result = await service.synchronizeModel(
      {
        endpoint: 'fal-ai/per-image',
        id: 'model-1',
        isActive: false,
        provider: ModelProvider.FAL,
        reviewedProviderContractVersion: null,
      },
      // image_size makes resolution a pricing selector once approved.
      providerModel('fal-ai/per-image', imageOpenapi),
      price('fal-ai/per-image'),
      noEstimate,
    );

    expect(result).toMatchObject({ drifted: false, quarantined: true });
    expect(modelProviderContract.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        create: expect.objectContaining({
          mappingStatus: 'quarantined',
          reviewStatus: 'quarantined',
          unsupportedReason: 'estimate_input_unavailable:image_urls',
        }),
      }),
    );
    expect(model.update.mock.calls[0]?.[0].data.providerSyncStatus).toBe(
      'quarantined',
    );
  });

  it('still offers a reviewed model its price change when the schema has a pricing selector', async () => {
    const { service } = harness({
      ...reviewedContract,
      pricing: [{ ...reviewedContract.pricing[0], unitPrice: '0.02' }],
    });

    const result = await service.synchronizeModel(
      reviewedModel,
      providerModel('fal-ai/per-image', imageOpenapi),
      price('fal-ai/per-image'),
      noEstimate,
    );

    expect(result).toMatchObject({ drifted: true, quarantined: false });
  });

  it('keeps the reviewed rate and reports old and new prices when the provider changes a price', async () => {
    const { model, service } = harness({
      ...reviewedContract,
      pricing: [{ ...reviewedContract.pricing[0], unitPrice: '0.02' }],
    });

    const result = await service.synchronizeModel(
      reviewedModel,
      providerModel(),
      price('fal-ai/per-image'),
      noEstimate,
    );

    expect(result.drifted).toBe(true);
    expect(result.priceChange).toMatchObject({
      changes: [{ newPriceUsd: 0.025, oldPriceUsd: 0.02 }],
      modelKey: 'fal-ai/per-image',
      provider: 'fal',
    });
    const update = model.update.mock.calls[0]?.[0];
    expect(update.data).toMatchObject({
      pendingProviderContractVersion: result.version,
      providerSyncStatus: 'review_required',
    });
    for (const field of [
      'isActive',
      'isDefault',
      'providerInputSchema',
      'providerSchemaFamily',
      'providerCostUsd',
      'pricingType',
      'reviewedProviderContractVersion',
    ])
      expect(update.data).not.toHaveProperty(field);
  });

  it('re-verifies the reviewed contract when the same rates are observed, even after a schema change', async () => {
    const { model, modelProviderContract, service } = harness(reviewedContract);
    const now = new Date('2026-12-05T00:00:00.000Z');

    const result = await service.synchronizeModel(
      reviewedModel,
      {
        ...providerModel(),
        openapi: { ...imageOpenapi, info: { title: 'schema changed' } },
      },
      price('fal-ai/per-image'),
      noEstimate,
      now,
    );

    expect(result.drifted).toBe(false);
    expect(result.priceChange).toBeUndefined();
    expect(modelProviderContract.upsert).not.toHaveBeenCalled();
    expect(modelProviderContract.update).toHaveBeenCalledWith({
      data: { lastSeenAt: now },
      where: { id: 'reviewed-contract' },
    });
    const update = model.update.mock.calls[0]?.[0];
    expect(update.data).toMatchObject({
      pendingProviderContractVersion: null,
      providerSyncStatus: 'fresh',
    });
    expect(update.data).not.toHaveProperty('isActive');
    expect(update.data).not.toHaveProperty('isDefault');
  });

  it('rolls a rate-sheet contract verifiedAt forward when the same rates are observed', async () => {
    const sheetPricing = {
      currency: 'USD',
      rates: [
        { component: 'output', unit: 'output', unitPriceUsd: 0.025, when: {} },
      ],
      source: 'provider-model-page',
      sourceUrl: 'https://fal.ai/models/fal-ai/per-image',
      verifiedAt: '2026-10-06T21:45:00.000Z',
    };
    const { model, modelProviderContract, service } = harness({
      ...reviewedContract,
      pricing: sheetPricing,
    });
    const now = new Date('2026-12-05T00:00:00.000Z');

    const result = await service.synchronizeModel(
      reviewedModel,
      providerModel(),
      price('fal-ai/per-image'),
      noEstimate,
      now,
    );

    expect(result.drifted).toBe(false);
    expect(modelProviderContract.upsert).not.toHaveBeenCalled();
    expect(modelProviderContract.update).toHaveBeenCalledWith({
      data: {
        lastSeenAt: now,
        pricing: { ...sheetPricing, verifiedAt: now.toISOString() },
      },
      where: { id: 'reviewed-contract' },
    });
    expect(model.update.mock.calls[0]?.[0].data).toMatchObject({
      providerSyncStatus: 'fresh',
    });
  });

  it('fails the refresh, keeping the reviewed rate, when no readable price is returned', async () => {
    const { model, service } = harness(reviewedContract);

    const result = await service.synchronizeModel(
      reviewedModel,
      providerModel(),
      [],
      noEstimate,
    );

    expect(result.refreshFailure).toMatchObject({
      modelKey: 'fal-ai/per-image',
      provider: 'fal',
    });
    expect(result.refreshFailure?.reason).toContain(
      'rates_unavailable:missing_pricing',
    );
    const update = model.update.mock.calls[0]?.[0];
    expect(update.data).toMatchObject({ providerSyncStatus: 'failed' });
    expect(update.data).not.toHaveProperty('pendingProviderContractVersion');
    expect(update.data).not.toHaveProperty('isActive');
  });

  it('fails the refresh with the exact reason when fal tiers on a field the schema lacks', async () => {
    const { model, modelProviderContract, service } = harness(reviewedContract);

    const result = await service.synchronizeModel(
      reviewedModel,
      providerModel(),
      [
        ...price('fal-ai/per-image'),
        { ...price('fal-ai/per-image')[0], resolution: '1080p' },
      ],
      noEstimate,
    );

    expect(result.refreshFailure?.code).toBe(
      'rates_unavailable:unmapped_pricing_dimension:resolution',
    );
    expect(modelProviderContract.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        create: expect.objectContaining({
          mappingStatus: 'quarantined',
          unsupportedReason: 'unmapped_pricing_dimension:resolution',
        }),
      }),
    );
    expect(model.update.mock.calls[0]?.[0].data).toMatchObject({
      providerSyncStatus: 'failed',
    });
  });

  it('drafts resolution-tiered fal prices as a pending contract for review, never approved', async () => {
    const { model, modelProviderContract, service } = harness();
    const endpoint = 'fal-ai/modern-video/image-to-video';
    const now = new Date('2026-08-22T10:00:00.000Z');
    const tier = (unitPrice: string, resolution: string) => ({
      currency: 'USD',
      endpoint_id: endpoint,
      resolution,
      unit: 'video_second',
      unit_price: unitPrice,
    });

    const result = await service.synchronizeModel(
      {
        endpoint,
        id: 'model-1',
        isActive: false,
        provider: ModelProvider.FAL,
        reviewedProviderContractVersion: null,
      },
      {
        endpoint_id: endpoint,
        metadata: { category: 'image-to-video', status: 'active' },
        openapi: videoOpenapi,
      },
      [tier('0.17', '720p'), tier('0.29', '1080p')],
      noEstimate,
      now,
    );

    expect(result).toMatchObject({ drifted: false, quarantined: false });
    const create = modelProviderContract.upsert.mock.calls[0]?.[0].create;
    expect(create).toMatchObject({
      billingUnit: 'video_second',
      currency: 'USD',
      mappingStatus: 'supported',
      pricingType: 'conditional',
      reviewStatus: 'pending',
      unitPrice: null,
      unitPriceMicros: null,
      unsupportedReason: null,
    });
    expect(create.pricing).toMatchObject({
      rates: [
        { unitPriceUsd: 0.17, when: { resolution: '720p' } },
        { unitPriceUsd: 0.29, when: { resolution: '1080p' } },
      ],
      source: 'fal-pricing-api',
      verifiedAt: now.toISOString(),
    });
    expect(model.update).toHaveBeenCalledWith({
      data: expect.objectContaining({
        pendingProviderContractVersion: result.version,
        providerSyncStatus: 'review_required',
      }),
      where: { id: 'model-1' },
    });
  });

  it('preserves a legacy active endpoint until its first contract is reviewed', async () => {
    const { model, service } = harness();

    const result = await service.synchronizeModel(
      {
        endpoint: 'fal-ai/per-image',
        id: 'model-1',
        isActive: true,
        provider: ModelProvider.FAL,
        reviewedProviderContractVersion: null,
      },
      providerModel(),
      price('fal-ai/per-image'),
      noEstimate,
    );

    const update = model.update.mock.calls[0]?.[0];
    expect(update.data.pendingProviderContractVersion).toBe(result.version);
    expect(update.data.providerSyncStatus).toBe('review_required');
    expect(update.data).not.toHaveProperty('isActive');
    expect(update.data).not.toHaveProperty('isDefault');
  });

  it('marks the reviewed version fresh without changing activation', async () => {
    const { model, service } = harness();
    const first = await service.synchronizeModel(
      {
        endpoint: 'fal-ai/per-image',
        id: 'model-1',
        isActive: true,
        provider: ModelProvider.FAL,
        reviewedProviderContractVersion: null,
      },
      providerModel(),
      price('fal-ai/per-image'),
      noEstimate,
    );
    vi.clearAllMocks();
    model.update.mockResolvedValue({ id: 'model-1' });

    await service.synchronizeModel(
      {
        endpoint: 'fal-ai/per-image',
        id: 'model-1',
        isActive: true,
        provider: ModelProvider.FAL,
        reviewedProviderContractVersion: first.version,
      },
      providerModel(),
      price('fal-ai/per-image'),
      noEstimate,
    );

    const update = model.update.mock.calls[0]?.[0];
    expect(update.data.providerSyncStatus).toBe('fresh');
    expect(update.data).not.toHaveProperty('isActive');
    expect(update.data).not.toHaveProperty('isDefault');
  });

  it('quarantines unsupported token billing and conditional pricing', async () => {
    for (const endpoint of ['fal-ai/per-token', 'fal-ai/conditional-image']) {
      const { model, modelProviderContract, service } = harness();
      await service.synchronizeModel(
        {
          endpoint,
          id: `model-${endpoint}`,
          isActive: true,
          provider: ModelProvider.FAL,
          reviewedProviderContractVersion: null,
        },
        providerModel(endpoint),
        price(endpoint),
        noEstimate,
      );

      expect(
        modelProviderContract.upsert.mock.calls[0]?.[0].create,
      ).toMatchObject({
        mappingStatus: 'quarantined',
        reviewStatus: 'quarantined',
      });
      expect(model.update.mock.calls[0]?.[0].data.providerSyncStatus).toBe(
        'quarantined',
      );
    }
  });

  it('preserves the schema failure reason when pricing is also unsupported', async () => {
    const { modelProviderContract, service } = harness();

    await service.synchronizeModel(
      {
        endpoint: 'fal-ai/per-token',
        id: 'model-1',
        isActive: false,
        provider: ModelProvider.FAL,
        reviewedProviderContractVersion: null,
      },
      { ...providerModel('fal-ai/per-token'), openapi: {} },
      price('fal-ai/per-token'),
      noEstimate,
    );

    expect(
      modelProviderContract.upsert.mock.calls[0]?.[0].create.unsupportedReason,
    ).toBe('invalid_or_missing_openapi');
  });

  it('records sanitized failure state without mutating the reviewed contract', async () => {
    const { model, service } = harness();
    const now = new Date('2026-08-22T12:00:00.000Z');

    await service.recordFailure('pricing_fetch_failed', now);

    expect(model.updateMany).toHaveBeenCalledWith({
      data: {
        providerSyncFailedAt: now,
        providerSyncFailureCode: 'pricing_fetch_failed',
        providerSyncStatus: 'failed',
      },
      where: {
        isDeleted: false,
        organizationId: null,
        provider: ModelProvider.FAL,
      },
    });
  });

  it('hashes object-key order deterministically', () => {
    expect(hashProviderContract({ a: 1, nested: { x: 2, y: 3 } })).toBe(
      hashProviderContract({ nested: { y: 3, x: 2 }, a: 1 }),
    );
  });
});

describe('fal refresh of a rate-sheet contract', () => {
  /** What the reviewed rate sheet seeds: per-resolution rates fal's API never states. */
  const sheetContract = {
    ...reviewedContract,
    endpoint: 'minimax/h3-max/text-to-video',
    pricing: {
      currency: 'USD',
      rates: [
        {
          component: 'output',
          isPerOutput: true,
          unit: 'second',
          unitPriceUsd: 0.05,
          when: { resolution: '480P' },
        },
        {
          component: 'output',
          isPerOutput: true,
          unit: 'second',
          unitPriceUsd: 0.16,
          when: { resolution: '1080P' },
        },
      ],
      source: 'provider-model-page',
      sourceUrl: 'https://fal.ai/models/minimax/h3-max/text-to-video',
      verifiedAt: '2026-10-06T21:45:00.000Z',
    },
  };
  const sheetModel = {
    ...reviewedModel,
    endpoint: 'minimax/h3-max/text-to-video',
    key: 'fal/minimax/h3-max/text-to-video',
  };
  const falPrice = (unit: string, unitPrice: number) => [
    {
      currency: 'USD',
      endpoint_id: 'minimax/h3-max/text-to-video',
      unit,
      unit_price: unitPrice,
    },
  ];

  it('confirms the sheet when fal states its base rate in the plural unit', async () => {
    const { model, service } = harness(sheetContract);

    const result = await service.synchronizeModel(
      sheetModel,
      providerModel('minimax/h3-max/text-to-video'),
      falPrice('seconds', 0.05),
      noEstimate,
      new Date('2026-10-16T07:00:00Z'),
    );

    expect(result).toMatchObject({ drifted: false });
    expect(model.update.mock.calls[0]?.[0].data).toMatchObject({
      pendingProviderContractVersion: null,
      providerSyncStatus: 'fresh',
    });
  });

  it('keeps a variant sheet when fal states a base rate that matches none of its variants', async () => {
    const { model, modelProviderContract, service } = harness(sheetContract);

    const result = await service.synchronizeModel(
      sheetModel,
      providerModel('minimax/h3-max/text-to-video'),
      falPrice('seconds', 0.005),
      noEstimate,
      new Date('2026-10-16T07:00:00Z'),
    );

    expect(result.drifted).toBe(false);
    expect(result.priceChange).toBeUndefined();
    expect(modelProviderContract.upsert).not.toHaveBeenCalled();
    expect(model.update.mock.calls[0]?.[0].data).toMatchObject({
      pendingProviderContractVersion: null,
      providerSyncFailureCode: 'rates_unavailable:fal_rate_unverifiable',
    });
  });

  it('puts a model a stale flat candidate left in review back to fresh', async () => {
    const { model, service } = harness(sheetContract);

    await service.synchronizeModel(
      sheetModel,
      providerModel('minimax/h3-max/text-to-video'),
      falPrice('seconds', 0.005),
      noEstimate,
      new Date('2026-10-16T07:00:00Z'),
    );

    expect(model.updateMany).toHaveBeenCalledExactlyOnceWith({
      data: { providerSyncStatus: 'fresh' },
      where: { id: 'model-1', providerSyncStatus: 'review_required' },
    });
  });

  it('reports a different base rate as a price change when the sheet has one flat rate', async () => {
    const flatSheet = {
      ...sheetContract,
      pricing: {
        ...sheetContract.pricing,
        rates: [sheetContract.pricing.rates[0]],
      },
    };
    const { model, service } = harness(flatSheet);

    const result = await service.synchronizeModel(
      sheetModel,
      providerModel('minimax/h3-max/text-to-video'),
      falPrice('seconds', 0.03),
      noEstimate,
      new Date('2026-10-16T07:00:00Z'),
    );

    expect(result.drifted).toBe(true);
    expect(model.update.mock.calls[0]?.[0].data).toMatchObject({
      providerSyncStatus: 'review_required',
    });
  });

  it('leaves the reviewed sheet untouched, and says why it cannot be re-verified, when fal prices in an opaque unit', async () => {
    const { model, modelProviderContract, service } = harness(sheetContract);

    const result = await service.synchronizeModel(
      sheetModel,
      providerModel('minimax/h3-max/text-to-video'),
      falPrice('units', 1),
      noEstimate,
      new Date('2026-10-16T07:00:00Z'),
    );

    expect(result.refreshFailure).toBeUndefined();
    expect(model.update).toHaveBeenCalledExactlyOnceWith({
      data: {
        pendingProviderContractVersion: null,
        providerSyncFailureCode: 'rates_unavailable:fal_rate_unverifiable',
      },
      where: { id: 'model-1' },
    });
    expect(modelProviderContract.upsert).not.toHaveBeenCalled();
  });
});

describe('fal drafts priced from estimates', () => {
  const endpoint = 'fal-ai/modern-video/image-to-video';
  const draft = {
    endpoint,
    id: 'model-1',
    isActive: false,
    provider: ModelProvider.FAL,
    reviewedProviderContractVersion: null,
  };
  const video = {
    endpoint_id: endpoint,
    metadata: { category: 'image-to-video', status: 'active' },
    openapi: videoOpenapi,
  };
  /** One flat price, which cannot state what each resolution costs. */
  const flat = [
    {
      currency: 'USD',
      endpoint_id: endpoint,
      unit: 'video_second',
      unit_price: '0.17',
    },
  ];
  const estimator = (rates: Record<string, string>) =>
    vi.fn<FalPriceEstimator>((items) =>
      Promise.resolve(
        items.map(({ endpoint_id, input }, index) => ({
          endpoint_id,
          error: null,
          index,
          per_request: {
            components: [
              {
                billing_unit: { kind: 'unit', name: 'second' },
                dimensions: [['resolution', String(input.resolution)]],
                metric: 'video_seconds',
                quantity: String(Number.parseFloat(String(input.duration))),
                rate: rates[String(input.resolution)] ?? '0.5',
              },
            ],
          },
          status: 'complete',
        })),
      ),
    );

  async function approvedFromEstimates() {
    const { modelProviderContract, service } = harness();
    await service.synchronizeModel(
      draft,
      video,
      flat,
      estimator({ '1080p': '0.29', '720p': '0.17' }),
    );
    const { create } = modelProviderContract.upsert.mock.calls[0]?.[0] ?? {};
    return {
      contract: {
        ...create,
        id: 'reviewed-contract',
        reviewStatus: 'approved',
      },
      model: {
        ...draft,
        key: endpoint,
        reviewedProviderContractVersion: create.version as string,
      },
    };
  }

  it('drafts every resolution at the rate fal estimates, for review', async () => {
    const { contract } = await approvedFromEstimates();

    expect(contract).toMatchObject({
      mappingStatus: 'supported',
      unsupportedReason: null,
    });
    expect(contract.pricing).toMatchObject({
      rates: expect.arrayContaining([
        expect.objectContaining({
          unit: 'second',
          unitPriceUsd: 0.17,
          when: { resolution: '720p' },
        }),
        expect.objectContaining({
          unit: 'second',
          unitPriceUsd: 0.29,
          when: { resolution: '1080p' },
        }),
      ]),
      source: 'fal-pricing-estimate',
    });
  });

  it('leaves an estimated draft waiting for an operator', async () => {
    const { model, service } = harness();

    await service.synchronizeModel(
      draft,
      video,
      flat,
      estimator({ '1080p': '0.29', '720p': '0.17' }),
    );

    expect(model.update.mock.calls[0]?.[0].data.providerSyncStatus).toBe(
      'review_required',
    );
  });

  it('keeps the draft quarantined, and says why, when the estimate request fails', async () => {
    const { modelProviderContract, service } = harness();

    const result = await service.synchronizeModel(draft, video, flat, () =>
      Promise.reject(new Error('fal is down')),
    );

    expect(result.quarantined).toBe(true);
    expect(
      modelProviderContract.upsert.mock.calls[0]?.[0].create,
    ).toMatchObject({
      reviewStatus: 'quarantined',
      unsupportedReason: 'estimate_request_failed',
    });
  });

  it('re-verifies an approved estimate when fal states the same rates', async () => {
    const approved = await approvedFromEstimates();
    const { model, modelProviderContract, service } = harness(
      approved.contract,
    );

    const result = await service.synchronizeModel(
      approved.model,
      video,
      flat,
      estimator({ '1080p': '0.29', '720p': '0.17' }),
    );

    expect(result.drifted).toBe(false);
    expect(result.refreshFailure).toBeUndefined();
    expect(modelProviderContract.upsert).not.toHaveBeenCalled();
    expect(model.update.mock.calls[0]?.[0].data).toMatchObject({
      providerSyncStatus: 'fresh',
    });
  });

  it('offers a changed estimate for review and keeps the approved rates', async () => {
    const approved = await approvedFromEstimates();
    const { model, service } = harness(approved.contract);

    const result = await service.synchronizeModel(
      approved.model,
      video,
      flat,
      estimator({ '1080p': '0.35', '720p': '0.17' }),
    );

    expect(result.drifted).toBe(true);
    expect(result.priceChange?.changes).toEqual([
      expect.objectContaining({ newPriceUsd: 0.35, oldPriceUsd: 0.29 }),
    ]);
    expect(model.update.mock.calls[0]?.[0].data).not.toHaveProperty(
      'reviewedProviderContractVersion',
    );
  });

  it('fails the refresh instead of comparing a flat price once the estimate is gone', async () => {
    const approved = await approvedFromEstimates();
    const { service } = harness(approved.contract);

    const result = await service.synchronizeModel(
      approved.model,
      video,
      flat,
      noEstimate,
    );

    expect(result.drifted).toBe(false);
    expect(result.refreshFailure?.code).toContain('rates_unavailable:');
  });

  it('does not ask for estimates for a model reviewed from another source', async () => {
    const { service } = harness(reviewedContract);
    const estimate = estimator({});

    await service.synchronizeModel(
      reviewedModel,
      providerModel('fal-ai/per-image', imageOpenapi),
      price('fal-ai/per-image'),
      estimate,
    );

    expect(estimate).not.toHaveBeenCalled();
  });
});
