import { ModelCreditQuoteService } from '@api/collections/models/services/model-credit-quote.service';
import { projectModelBillablePricingProfile } from '@api/collections/models/utils/model-billable-pricing-profile.util';
import { modelBillableQuoteSnapshotSchema } from '@api/helpers/utils/credits/model-billable-quote.schema';
import {
  MEDIA_OFFER_REGISTRATIONS,
  seedProviderOfferAssociations,
  seedProviderOfferRegistrations,
} from '@api/seeds/model-provider-offers.seed';
import {
  RATE_SHEET_REVIEWER,
  seedReviewedProviderRates,
} from '@api/seeds/reviewed-provider-rates-seed';
import { buildFlux2KleinInput } from '@api/services/prompt-builder/builders/replicate/flux-2-klein.builder';
import {
  applyMargin,
  classifyModelPricingAttention,
  hashReviewedProviderRates,
  hashReviewedRateSheetEntry,
  quoteModelBillablePricing,
  REVIEWED_RATE_SHEET_ENTRIES,
  type ReviewedRateSheetEntry,
} from '@genfeedai/pricing';
import { runWithTenantContext } from '@libs/prisma/tenant-context';
import { assertTenantScopedQuery } from '@libs/prisma/tenant-guard';
import { describe, expect, it, vi } from 'vitest';

const hailuo = REVIEWED_RATE_SHEET_ENTRIES.find(
  (entry) => entry.endpoint === 'minimax/hailuo-2.3-fast',
);
if (!hailuo) throw new Error('The sheet must carry hailuo-2.3-fast');
const hailuoVersion = hashReviewedProviderRates(hailuo.rates);

function modelRow(overrides: Record<string, unknown> = {}) {
  return {
    endpoint: 'minimax/hailuo-2.3-fast',
    hasAudioToggle: false,
    hasResolutionOptions: false,
    id: 'model-1',
    isFree: false,
    key: 'minimax/hailuo-2.3-fast',
    provider: 'replicate',
    providerInputSchema: {
      properties: {
        duration: { enum: [6, 10] },
        resolution: { enum: ['768p', '1080p'] },
      },
    },
    reviewedProviderContractVersion: null,
    ...overrides,
  };
}

function harness(
  row: ReturnType<typeof modelRow> | null,
  reviewed?: unknown,
  observed?: unknown[],
) {
  const prisma = {
    model: {
      findFirst: vi.fn().mockResolvedValue(row),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
    },
    modelProviderContract: {
      findMany: vi.fn().mockResolvedValue(
        observed === undefined
          ? [
              {
                inputSchema: {},
                openapi: {},
                outputSchema: { type: 'string' },
              },
            ]
          : observed,
      ),
      findUnique: vi.fn().mockResolvedValue(reviewed ?? null),
      upsert: vi.fn().mockResolvedValue({}),
    },
  };
  return prisma;
}

describe('reviewed provider rates seed', () => {
  it('seeds an approved contract whose version is the rate hash and prices hailuo-2.3-fast', async () => {
    const prisma = harness(modelRow());

    const written = await seedReviewedProviderRates(prisma as never, [hailuo]);

    expect(written).toBe(1);
    const create =
      prisma.modelProviderContract.upsert.mock.calls[0]?.[0].create;
    expect(create).toMatchObject({
      endpoint: 'minimax/hailuo-2.3-fast',
      mappingStatus: 'supported',
      reviewStatus: 'approved',
      reviewedBy: RATE_SHEET_REVIEWER,
      version: hailuoVersion,
    });
    expect(prisma.model.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          reviewedProviderContractVersion: hailuoVersion,
          providerSyncStatus: 'fresh',
        }),
        where: {
          AND: [],
          id: 'model-1',
          isDeleted: false,
          organizationId: null,
          reviewedProviderContractVersion: null,
        },
      }),
    );
    const profile = projectModelBillablePricingProfile(
      {
        ...modelRow(),
        cost: 0,
        costPerUnit: null,
        isActive: true,
        isDeleted: false,
        minCost: null,
        pendingProviderContractVersion: null,
        pricingType: 'flat',
        providerCostUsd: null,
        reviewedProviderContractVersion: hailuoVersion,
      } as never,
      [
        {
          ...create,
          discoveredAt: new Date(create.discoveredAt),
          lastSeenAt: new Date(create.lastSeenAt),
        },
      ],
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
        '2026-12-31T00:00:00Z',
      ),
    ).toMatchObject({
      snapshot: { credits: applyMargin(0.19, 3.33), providerCostUsd: 0.19 },
      status: 'priced',
    });
  });

  it('clears a pending candidate read before the promotion, so it does not show as a price change', async () => {
    const prisma = harness(modelRow());

    await seedReviewedProviderRates(prisma as never, [hailuo]);

    expect(prisma.model.updateMany.mock.calls[0]?.[0].data).toMatchObject({
      pendingProviderContractVersion: null,
      reviewedProviderContractVersion: hailuoVersion,
    });
  });

  it('is idempotent: a row already on these rates is left alone', async () => {
    const prisma = harness(
      modelRow({ reviewedProviderContractVersion: hailuoVersion }),
    );

    expect(await seedReviewedProviderRates(prisma as never, [hailuo])).toBe(0);
    expect(prisma.modelProviderContract.upsert).not.toHaveBeenCalled();
    expect(prisma.model.updateMany).not.toHaveBeenCalled();
  });

  it('skips a model that is not in the registry', async () => {
    const prisma = harness(null);

    expect(await seedReviewedProviderRates(prisma as never, [hailuo])).toBe(0);
  });

  it('never overwrites a contract an operator approved at or after the sheet date', async () => {
    const prisma = harness(
      modelRow({ reviewedProviderContractVersion: 'operator-approved' }),
      {
        pricing: {},
        reviewedAt: new Date('2026-12-01T00:00:00Z'),
        reviewedBy: 'user-1',
      },
    );

    expect(await seedReviewedProviderRates(prisma as never, [hailuo])).toBe(0);
    expect(prisma.model.updateMany).not.toHaveBeenCalled();
  });

  it('replaces an older rate-sheet contract with different rates', async () => {
    const prisma = harness(
      modelRow({ reviewedProviderContractVersion: 'older-sheet' }),
      {
        pricing: {},
        reviewedAt: new Date('2026-01-01T00:00:00Z'),
        reviewedBy: RATE_SHEET_REVIEWER,
      },
    );

    expect(await seedReviewedProviderRates(prisma as never, [hailuo])).toBe(1);
  });

  describe.each([
    'black-forest-labs/flux-3-image',
    'black-forest-labs/flux-3-image-edit',
    'alibaba/wan-3',
  ])('%s, whose approved rates came from a provider refresh', (endpoint) => {
    const entry = REVIEWED_RATE_SHEET_ENTRIES.find(
      (candidate) =>
        candidate.provider === 'replicate' && candidate.endpoint === endpoint,
    );
    if (!entry) throw new Error(`missing ${endpoint} entry`);
    const sheet = entry;
    const fluxRates = [
      ['768sq', 0.041],
      ['1k', 0.048],
      ['1.5k', 0.07],
      ['2k', 0.1],
      ['4k', 0.607],
    ] as const;
    const wanRates = [
      ['480p', 0.05],
      ['720p', 0.1],
      ['1080p', 0.2],
    ] as const;
    const isWan = endpoint === 'alibaba/wan-3';
    const approved = (
      reviewedAt: string,
      reviewedBy: string | null,
      factor = 1,
    ) => ({
      endpoint,
      mappingStatus: 'supported',
      pricing: {
        currency: 'USD',
        rates: (isWan ? wanRates : fluxRates).map(([resolution, usd]) => ({
          component: 'output',
          unit: isWan ? 'second' : 'output',
          unitPriceUsd: usd * factor,
          when: { resolution },
          ...(isWan ? { isPerOutput: true } : {}),
        })),
        source: 'replicate-billing-config',
        sourceUrl: sheet.sourceUrl,
        verifiedAt: reviewedAt,
      },
      provider: 'replicate',
      reviewStatus: 'approved',
      reviewedAt: new Date(reviewedAt),
      reviewedBy,
      version: 'sha256:provider-refresh',
    });
    const seed = async (reviewed: ReturnType<typeof approved>) => {
      const prisma = harness(
        modelRow({
          endpoint,
          key: endpoint,
          reviewedProviderContractVersion: reviewed.version,
        }),
        reviewed,
      );
      return {
        prisma,
        written: await seedReviewedProviderRates(prisma as never, [sheet]),
      };
    };

    // Nothing but the matching rates protects an approval older than the sheet.
    it.each(['user-1', null])(
      'keeps the same rates approved before the sheet date by %s',
      async (reviewer) => {
        const { prisma, written } = await seed(
          approved('2026-09-01T06:00:00.000Z', reviewer),
        );
        expect(written).toBe(0);
        expect(prisma.modelProviderContract.upsert).not.toHaveBeenCalled();
        expect(prisma.model.updateMany).not.toHaveBeenCalled();
      },
    );

    it('keeps a different price an operator approves after the sheet date', async () => {
      const { prisma, written } = await seed(
        approved('2026-12-30T06:00:00.000Z', 'user-1', 2),
      );
      expect(written).toBe(0);
      expect(prisma.modelProviderContract.upsert).not.toHaveBeenCalled();
      expect(prisma.model.updateMany).not.toHaveBeenCalled();
    });
  });

  describe('re-applied by an operator ("Fix pricing")', () => {
    it('proves every platform Model query to the CLOUD tenant guard inside an admin request', async () => {
      const prisma = harness(modelRow());

      await runWithTenantContext({ organizationId: 'org-1' }, async () => {
        await seedReviewedProviderRates(prisma as never, [hailuo], undefined, {
          reviewedBy: 'operator-2',
        });
        const queries = [
          ['findFirst', prisma.model.findFirst.mock.calls[0]?.[0]],
          ['updateMany', prisma.model.updateMany.mock.calls[0]?.[0]],
        ] as const;
        for (const [operation, args] of queries) {
          expect(args).toBeDefined();
          expect(() =>
            assertTenantScopedQuery({
              args,
              isCloud: true,
              model: 'Model',
              operation,
              tenantModelNames: new Set(['Model']),
            }),
          ).not.toThrow();
        }
      });
    });

    it('replaces a contract an operator approved and records who re-applied it', async () => {
      const prisma = harness(
        modelRow({ reviewedProviderContractVersion: 'operator-approved' }),
        {
          pricing: {},
          reviewedAt: new Date('2026-12-01T00:00:00Z'),
          reviewedBy: 'user-1',
        },
      );

      const written = await seedReviewedProviderRates(
        prisma as never,
        [hailuo],
        undefined,
        { reviewedBy: 'operator-2' },
      );

      expect(written).toBe(1);
      const upsert = prisma.modelProviderContract.upsert.mock.calls[0]?.[0];
      expect(upsert.create).toMatchObject({
        reviewStatus: 'approved',
        reviewedBy: 'operator-2',
      });
      expect(prisma.model.updateMany.mock.calls[0]?.[0].data).toMatchObject({
        providerSyncFailureCode: null,
        reviewedBy: 'operator-2',
        reviewedProviderContractVersion: hailuoVersion,
      });
    });

    it('repairs a contract whose dimensions went stale after the provider schema gained a toggle', async () => {
      const prisma = harness(
        modelRow({
          providerInputSchema: {
            properties: {
              duration: { enum: [6, 10] },
              generate_audio: { type: 'boolean' },
              resolution: { enum: ['768p', '1080p'] },
            },
          },
          reviewedProviderContractVersion: hailuoVersion,
        }),
      );

      expect(
        await seedReviewedProviderRates(prisma as never, [hailuo], undefined, {
          reviewedBy: 'operator-2',
        }),
      ).toBe(1);

      const { update } =
        prisma.modelProviderContract.upsert.mock.calls[0]?.[0] ?? {};
      expect(update.pricing.invariantSelectors).toEqual(['generate_audio']);
      expect(update.reviewedBy).toBe('operator-2');
    });

    it('still never promotes without an output schema', async () => {
      const prisma = harness(modelRow(), undefined, []);

      expect(
        await seedReviewedProviderRates(prisma as never, [hailuo], undefined, {
          reviewedBy: 'operator-2',
        }),
      ).toBe(0);
      expect(prisma.modelProviderContract.upsert).not.toHaveBeenCalled();
    });
  });

  it('gives FLUX.3 and Ideogram editing the input schema the old seeds shipped', async () => {
    const flux = REVIEWED_RATE_SHEET_ENTRIES.find(
      (entry) => entry.endpoint === 'black-forest-labs/flux-3-image',
    );
    if (!flux) throw new Error('missing flux entry');
    const prisma = harness(
      modelRow({
        endpoint: 'black-forest-labs/flux-3-image',
        key: 'black-forest-labs/flux-3-image',
        providerInputSchema: null,
      }),
    );

    await seedReviewedProviderRates(prisma as never, [flux]);

    expect(prisma.model.updateMany.mock.calls[0]?.[0].data).toMatchObject({
      providerSchemaFamily: 'flux-3-image-v1',
    });
    expect(
      prisma.model.updateMany.mock.calls[0]?.[0].data.providerInputSchema,
    ).toHaveProperty('properties.resolution');
  });

  it('promotes Nano Banana 3 from its shipped schema before any provider contract was observed', async () => {
    const nanoBanana3 = REVIEWED_RATE_SHEET_ENTRIES.find(
      (entry) => entry.endpoint === 'google/nano-banana-3',
    );
    if (!nanoBanana3) throw new Error('missing Nano Banana 3 entry');
    const prisma = harness(
      modelRow({
        endpoint: 'google/nano-banana-3',
        key: 'google/nano-banana-3',
        providerInputSchema: null,
      }),
      undefined,
      [],
    );

    await seedReviewedProviderRates(prisma as never, [nanoBanana3]);

    expect(prisma.modelProviderContract.upsert).toHaveBeenCalledTimes(1);
    expect(prisma.model.updateMany.mock.calls[0]?.[0].data).toMatchObject({
      providerSchemaFamily: 'replicate-image-v1',
    });
    expect(
      prisma.model.updateMany.mock.calls[0]?.[0].data.providerInputSchema,
    ).toHaveProperty('properties.resolution');
  });

  it.each([
    'openai/gpt-image-2.6/flare/text-to-image',
    'openai/gpt-image-2.6/sunburst/text-to-image',
  ])(
    'promotes and prices GPT Image 2.6 %s although fal published no contract for it',
    async (endpoint) => {
      const entry = REVIEWED_RATE_SHEET_ENTRIES.find(
        (candidate) =>
          candidate.provider === 'fal' && candidate.endpoint === endpoint,
      );
      if (!entry) throw new Error(`missing ${endpoint} entry`);
      const key = endpoint.includes('flare')
        ? 'fal-ai/gpt-image-2.6-flare'
        : 'fal-ai/gpt-image-2.6-sunburst';
      const row = modelRow({
        endpoint,
        key,
        provider: 'fal',
        providerInputSchema: null,
      });
      // fal's pricing list has no 2.6 endpoint, so no contract was ever observed.
      const prisma = harness(row, undefined, []);

      expect(await seedReviewedProviderRates(prisma as never, [entry])).toBe(1);

      const create =
        prisma.modelProviderContract.upsert.mock.calls[0]?.[0].create;
      const data = prisma.model.updateMany.mock.calls[0]?.[0].data;
      expect(data.providerInputSchema).toHaveProperty('properties.quality');
      const profile = projectModelBillablePricingProfile(
        {
          ...row,
          cost: 18,
          costPerUnit: null,
          isActive: true,
          isDeleted: false,
          minCost: null,
          pendingProviderContractVersion: null,
          pricingType: 'conditional',
          providerCostUsd: 0.05268,
          providerInputSchema: data.providerInputSchema,
          reviewedProviderContractVersion: data.reviewedProviderContractVersion,
        } as never,
        [
          {
            ...create,
            discoveredAt: new Date(create.discoveredAt),
            lastSeenAt: new Date(create.lastSeenAt),
          },
        ],
      );
      for (const [input, usd] of [
        [{ prompt: 'a lighthouse' }, 0.05268],
        [{ prompt: 'a lighthouse', quality: 'low' }, 0.00588],
      ] as const)
        expect(
          quoteModelBillablePricing(
            profile,
            { modelKey: key, provider: 'fal' },
            1.5,
            '2026-12-31T00:00:00Z',
            { input, kind: 'dispatch' },
          ),
        ).toMatchObject({
          snapshot: { providerCostUsd: usd },
          status: 'priced',
        });
    },
  );

  it('promotes MiniMax H3 from its shipped schema although Replicate publishes no OpenAPI', async () => {
    const h3 = REVIEWED_RATE_SHEET_ENTRIES.find(
      (entry) => entry.endpoint === 'minimax/h3',
    );
    if (!h3) throw new Error('missing minimax/h3 entry');
    const row = modelRow({
      endpoint: 'minimax/h3',
      hasResolutionOptions: true,
      key: 'minimax/h3',
      providerInputSchema: null,
    });
    // The only observed Replicate contract has no schemas at all.
    const prisma = harness(row, undefined, [
      { inputSchema: {}, openapi: {}, outputSchema: {} },
    ]);

    expect(await seedReviewedProviderRates(prisma as never, [h3])).toBe(1);

    const create =
      prisma.modelProviderContract.upsert.mock.calls[0]?.[0].create;
    expect(create.outputSchema).toEqual({
      format: 'uri',
      title: 'Output',
      type: 'string',
    });
    const data = prisma.model.updateMany.mock.calls[0]?.[0].data;
    const profile = projectModelBillablePricingProfile(
      {
        ...row,
        cost: 217,
        costPerUnit: 44,
        isActive: true,
        isDeleted: false,
        minCost: null,
        pendingProviderContractVersion: null,
        pricingType: 'per-second',
        providerCostUsd: 0.13,
        providerInputSchema: data.providerInputSchema,
        reviewedProviderContractVersion: data.reviewedProviderContractVersion,
      } as never,
      [
        {
          ...create,
          discoveredAt: new Date(create.discoveredAt),
          lastSeenAt: new Date(create.lastSeenAt),
        },
      ],
    );
    expect(profile.requiredSelectorKeys).toEqual(['resolution']);
    for (const [resolution, usd] of [
      ['768P', 0.4],
      ['2K', 0.65],
    ] as const)
      expect(
        quoteModelBillablePricing(
          profile,
          {
            duration: 5,
            // No reference video: the dispatch quote carries zero input seconds.
            inputDuration: 0,
            modelKey: 'minimax/h3',
            provider: 'replicate',
            selectors: { resolution },
          },
          3.33,
          '2026-12-31T00:00:00Z',
        ),
      ).toMatchObject({
        snapshot: { providerCostUsd: usd },
        status: 'priced',
      });
  });

  it('does not overwrite an operator approval that lands during seeding (compare-and-set)', async () => {
    const prisma = harness(modelRow());
    prisma.model.updateMany.mockResolvedValue({ count: 0 });
    const warn = vi.fn();

    expect(
      await seedReviewedProviderRates(prisma as never, [hailuo], { warn }),
    ).toBe(0);
    expect(prisma.model.updateMany.mock.calls[0]?.[0].where).toMatchObject({
      id: 'model-1',
      reviewedProviderContractVersion: null,
    });
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('changed'));
  });

  it('never promotes a contract without an output schema and keeps the model red', async () => {
    const prisma = harness(modelRow(), undefined, [
      { inputSchema: {}, openapi: {}, outputSchema: {} },
    ]);
    const warn = vi.fn();

    expect(
      await seedReviewedProviderRates(prisma as never, [hailuo], { warn }),
    ).toBe(0);
    expect(prisma.modelProviderContract.upsert).not.toHaveBeenCalled();
    expect(prisma.model.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          providerSyncFailureCode: 'rates_unavailable:missing output schema',
        }),
      }),
    );
    expect(prisma.model.updateMany.mock.calls[0]?.[0].data).not.toHaveProperty(
      'reviewedProviderContractVersion',
    );
    expect(warn).toHaveBeenCalledWith(
      expect.stringContaining('missing output schema'),
    );
  });

  it('takes the output schema from the latest observed provider contract', async () => {
    const prisma = harness(modelRow(), undefined, [
      { inputSchema: {}, openapi: {}, outputSchema: {} },
      {
        inputSchema: { properties: {} },
        openapi: { openapi: '3.0.2' },
        outputSchema: { format: 'uri', type: 'string' },
        schemaFamily: 'replicate-video-v1',
      },
    ]);

    await seedReviewedProviderRates(prisma as never, [hailuo]);

    expect(
      prisma.modelProviderContract.upsert.mock.calls[0]?.[0].create,
    ).toMatchObject({
      outputSchema: { format: 'uri', type: 'string' },
      schemaFamily: 'replicate-video-v1',
    });
  });
});

describe('rate sheet frozen variant metadata', () => {
  const entry: ReviewedRateSheetEntry = {
    endpoint: 'openai/gpt-image-2',
    provider: 'replicate',
    sourceUrl: 'https://replicate.com/openai/gpt-image-2',
    verifiedAt: '2026-10-05T00:00:00.000Z',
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
  };
  it('adds a new contract when unchanged rates gain frozen variant rules', async () => {
    const oldVersion = hashReviewedProviderRates(entry.rates);
    const row = modelRow({
      endpoint: entry.endpoint,
      key: entry.endpoint,
      providerInputSchema: {
        properties: { quality: { enum: ['medium'], type: 'string' } },
      },
      reviewedProviderContractVersion: oldVersion,
    });
    const prisma = harness(row, {
      provider: entry.provider,
      endpoint: entry.endpoint,
      version: oldVersion,
      reviewedBy: RATE_SHEET_REVIEWER,
      discoveredAt: new Date(entry.verifiedAt),
      lastSeenAt: new Date(entry.verifiedAt),
      pricing: {
        currency: 'USD',
        sourceUrl: entry.sourceUrl,
        verifiedAt: entry.verifiedAt,
        rates: entry.rates,
      },
    });
    expect(await seedReviewedProviderRates(prisma as never, [entry])).toBe(1);
    expect(prisma.modelProviderContract.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        create: expect.objectContaining({
          version: hashReviewedRateSheetEntry(entry),
          pricing: expect.objectContaining({
            variantRules: entry.variantRules,
          }),
        }),
        update: {},
      }),
    );
    expect(prisma.model.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          reviewedProviderContractVersion: oldVersion,
        }),
        data: expect.objectContaining({
          reviewedProviderContractVersion: hashReviewedRateSheetEntry(entry),
        }),
      }),
    );
  });
  it('keeps unchanged metadata idempotent and preserves the existing operator/CAS guards', async () => {
    const prisma = harness(
      modelRow({
        reviewedProviderContractVersion: hashReviewedRateSheetEntry(entry),
      }),
    );
    expect(await seedReviewedProviderRates(prisma as never, [entry])).toBe(0);
    expect(prisma.modelProviderContract.upsert).not.toHaveBeenCalled();
  });
});

describe('direct-provider (HeyGen, ElevenLabs) rate sheet entries', () => {
  const NOW = '2026-12-31T00:00:00Z';

  function sheetEntry(endpoint: string): ReviewedRateSheetEntry {
    const entry = REVIEWED_RATE_SHEET_ENTRIES.find(
      (candidate) => candidate.endpoint === endpoint,
    );
    if (!entry) throw new Error(`The sheet must carry ${endpoint}`);
    return entry;
  }

  /** Seed the entry against a bare registry row and project its billing profile. */
  async function seededProfile(endpoint: string) {
    const { provider } = sheetEntry(endpoint);
    const prisma = harness(
      modelRow({
        endpoint,
        key: endpoint,
        provider,
        providerInputSchema: null,
      }),
      undefined,
      [],
    );
    const written = await seedReviewedProviderRates(prisma as never, [
      sheetEntry(endpoint),
    ]);
    expect(written).toBe(1);
    const create =
      prisma.modelProviderContract.upsert.mock.calls[0]?.[0].create;
    const profile = projectModelBillablePricingProfile(
      {
        ...modelRow({ endpoint, key: endpoint, provider }),
        cost: 0,
        costPerUnit: null,
        isActive: true,
        isDeleted: false,
        minCost: null,
        pendingProviderContractVersion: null,
        pricingType: 'flat',
        providerCostUsd: null,
        providerInputSchema: create.inputSchema,
        reviewedProviderContractVersion: create.version,
      } as never,
      [
        {
          ...create,
          discoveredAt: new Date(create.discoveredAt),
          lastSeenAt: new Date(create.lastSeenAt),
        },
      ],
    );
    return { create, prisma, profile };
  }

  it('ships the native Lyria audio contract for a fresh catalog', async () => {
    const { create, profile } = await seededProfile('fal-ai/lyria3/pro');
    expect(create.outputSchema.properties.audio.properties.url.format).toBe(
      'uri',
    );
    expect(profile.reviewedPricing?.rates[0]).toMatchObject({
      unit: 'output',
      unitPriceUsd: 0.08,
    });
  });

  it.each(MEDIA_OFFER_REGISTRATIONS)(
    'ships a reviewed contract for $endpoint',
    async ({ endpoint, schema, provider }) => {
      const { create, profile } = await seededProfile(endpoint);
      expect(create.provider).toBe(provider);
      expect(create.inputSchema.properties).toEqual(schema.properties);
      expect(profile.reviewedPricing?.rates.length).toBeGreaterThan(0);
    },
  );

  it('prices a fresh Klein installation without a previous provider observation', async () => {
    const { create, profile } = await seededProfile(
      'black-forest-labs/flux-2-klein-4b',
    );
    expect(create.inputSchema.properties.images.maxItems).toBe(5);
    expect(create.inputSchema.properties.output_megapixels.enum).toEqual([
      '0.25',
      '0.5',
      '1',
      '2',
      '4',
    ]);
    expect(create.outputSchema).toMatchObject({
      type: 'array',
      items: { format: 'uri' },
    });
    expect(
      quoteModelBillablePricing(
        profile,
        {
          modelKey: profile.key,
          provider: 'replicate',
          inputMegapixels: 16,
          selectors: { output_megapixels: '1' },
          requests: 1,
          outputs: 1,
        },
        1.5,
        '2026-12-27T00:00:00Z',
      ),
    ).toMatchObject({
      status: 'priced',
      snapshot: { credits: 3, providerCostUsd: 0.017 },
    });
  });

  it('quotes the same original in Studio and at admission with the seeded Klein contract', async () => {
    const { profile } = await seededProfile(
      'black-forest-labs/flux-2-klein-4b',
    );
    const quotes = new ModelCreditQuoteService(
      {
        findBillablePricingProfile: async () => profile,
        prisma: {
          ingredient: {
            findFirst: async () => ({
              mediaProbe: { kind: 'image', width: 6000, height: 4000 },
            }),
          },
        },
      } as never,
      {} as never,
      { cdnUrl: 'https://cdn.example' } as never,
    );
    const quote = (picture: string) =>
      quotes.quoteSnapshotByKey(profile.key, {
        organizationId: 'org',
        outputs: 1,
        requests: 1,
        width: 576,
        height: 1024,
        providerInput: buildFlux2KleinInput('Product photo', [picture], '9:16'),
      });
    const preview = await quote('https://cdn.example/ingredients/images/phone');
    const admitted = await quote(
      'https://cdn.example/ingredients/images/phone?sig=new',
    );
    expect(preview.credits).toBe(4);
    expect(modelBillableQuoteSnapshotSchema.parse(admitted)).toMatchObject({
      credits: preview.credits,
      providerCostUsd: 0.025,
      quantities: {
        inputMegapixels: 24,
        selectors: { output_megapixels: '1' },
        referenceEvidenceHash: preview.quantities.referenceEvidenceHash,
      },
    });
  });

  it('reviews a fresh Schnell installation before its first guest image', async () => {
    const { create, profile } = await seededProfile(
      'black-forest-labs/flux-schnell',
    );
    expect(create.inputSchema.properties.disable_safety_checker.default).toBe(
      false,
    );
    expect(create.outputSchema).toMatchObject({
      type: 'array',
      items: { format: 'uri' },
    });
    expect(profile.reviewedPricing?.rates).toMatchObject([
      { unit: 'output', unitPriceUsd: 0.003 },
    ]);
  });

  it('registers the priced HeyGen Video 1 contract for first frames and dialogue', async () => {
    const fal = await seededProfile('heygen/heygen-video/text-to-video');
    expect(fal.create.inputSchema.properties.image_url.format).toBe('uri');
    const { create, profile } = await seededProfile('heygen/heygen-video-1');
    expect(create.schemaFamily).toBe('heygen-video-v3');
    expect(create.inputSchema.properties.image.format).toBe('uri');
    expect(
      profile.reviewedPricing?.rates.map((rate) => rate.unitPriceUsd),
    ).toEqual([0.02, 0.035, 0.075, 0.075]);
  });

  it('seeds HeyGen from the shipped schema fixtures without an observed contract', async () => {
    const { create, prisma } = await seededProfile('heygen/heygen-voice-1');

    expect(create).toMatchObject({
      endpoint: 'heygen/heygen-voice-1',
      provider: 'heygen',
      reviewStatus: 'approved',
      reviewedBy: RATE_SHEET_REVIEWER,
      schemaFamily: 'heygen-speech-v1',
    });
    expect(create.outputSchema).toHaveProperty('properties.audio_url');
    expect(prisma.model.updateMany.mock.calls[0]?.[0].data).toMatchObject({
      providerSchemaFamily: 'heygen-speech-v1',
      providerSyncStatus: 'fresh',
    });
  });

  it('quotes HeyGen Voice per submitted character at the list price and 3.33x margin', async () => {
    const { profile } = await seededProfile('heygen/heygen-voice-1');
    const quote = (characters: number) =>
      quoteModelBillablePricing(
        profile,
        {
          characters,
          modelKey: 'heygen/heygen-voice-1',
          provider: 'heygen',
        },
        3.33,
        NOW,
      );

    expect(quote(1000)).toMatchObject({
      snapshot: { credits: 10, providerCostUsd: 0.03 },
      status: 'priced',
    });
    expect(quote(5000)).toMatchObject({
      snapshot: { credits: applyMargin(0.15, 3.33), providerCostUsd: 0.15 },
      status: 'priced',
    });
    // Without a character count the request is unpriceable, never flat-billed.
    expect(
      quoteModelBillablePricing(
        profile,
        { modelKey: 'heygen/heygen-voice-1', provider: 'heygen' },
        3.33,
        NOW,
      ),
    ).toMatchObject({ status: 'unresolved' });
  });

  it('seeds TRELLIS from the shipped schema fixtures and quotes the build at 27 credits', async () => {
    const { create, profile } = await seededProfile('firtoz/trellis');

    expect(create).toMatchObject({
      endpoint: 'firtoz/trellis',
      provider: 'replicate',
      reviewStatus: 'approved',
      reviewedBy: RATE_SHEET_REVIEWER,
    });
    expect(create.inputSchema).toHaveProperty('properties.images');
    expect(create.outputSchema).toBeDefined();
    expect(
      quoteModelBillablePricing(
        profile,
        { modelKey: 'firtoz/trellis', provider: 'replicate' },
        3.33,
        NOW,
      ),
    ).toMatchObject({
      snapshot: { credits: 27, providerCostUsd: 0.081 },
      status: 'priced',
    });
    expect(applyMargin(0.081, 3.33)).toBe(27);
  });

  it('seeds Rodin Gen-2 from the shipped schema fixtures and quotes the build at 134 credits', async () => {
    const { create, profile } = await seededProfile('hyper3d/rodin');

    expect(create).toMatchObject({
      endpoint: 'hyper3d/rodin',
      provider: 'replicate',
      reviewStatus: 'approved',
      reviewedBy: RATE_SHEET_REVIEWER,
    });
    expect(create.inputSchema).toHaveProperty('properties.images');
    expect(
      quoteModelBillablePricing(
        profile,
        { modelKey: 'hyper3d/rodin', provider: 'replicate' },
        3.33,
        NOW,
      ),
    ).toMatchObject({
      snapshot: { credits: 134, providerCostUsd: 0.4 },
      status: 'priced',
    });
    expect(applyMargin(0.4, 3.33)).toBe(134);
  });

  describe('HeyGen avatar engines', () => {
    const quote = (
      profile: Awaited<ReturnType<typeof seededProfile>>['profile'],
      endpoint: string,
      duration: number,
      avatarType?: string,
    ) =>
      quoteModelBillablePricing(
        profile,
        {
          duration,
          modelKey: endpoint,
          provider: 'heygen',
          ...(avatarType ? { selectors: { avatar_type: avatarType } } : {}),
        },
        3.33,
        NOW,
      );

    it('seeds both engines from the avatar schema fixture without a resolution selector', async () => {
      for (const endpoint of ['heygen/avatar-iv', 'heygen/avatar-v']) {
        const { create, profile } = await seededProfile(endpoint);
        expect(create).toMatchObject({
          endpoint,
          provider: 'heygen',
          reviewStatus: 'approved',
          schemaFamily: 'heygen-avatar-v3',
        });
        expect(create.inputSchema).not.toHaveProperty('properties.resolution');
        expect(profile.requiredSelectorKeys).not.toContain('resolution');
      }
    });

    it('prices Avatar IV per output second by avatar type', async () => {
      const { profile } = await seededProfile('heygen/avatar-iv');
      const iv = (avatarType: string) =>
        quote(profile, 'heygen/avatar-iv', 5, avatarType);

      // $0.0385/s photo avatar; $0.0805/s digital twin and studio avatar.
      expect(iv('photo_avatar')).toMatchObject({
        snapshot: { costSource: 'reviewed-provider', credits: 65 },
        status: 'priced',
      });
      expect(iv('digital_twin')).toMatchObject({
        snapshot: { credits: 135 },
        status: 'priced',
      });
      expect(iv('studio_avatar')).toMatchObject({
        snapshot: { credits: 135 },
        status: 'priced',
      });
    });

    it('prices Avatar V at $0.12 per second for a digital twin only', async () => {
      const { profile } = await seededProfile('heygen/avatar-v');

      // 5 s is $0.60, sold at 3.33x: $1.998.
      expect(
        quote(profile, 'heygen/avatar-v', 5, 'digital_twin'),
      ).toMatchObject({ snapshot: { credits: 200 }, status: 'priced' });
      expect(
        quote(profile, 'heygen/avatar-v', 5, 'photo_avatar'),
      ).toMatchObject({ status: 'unresolved' });
    });

    it.each(['heygen/heygen-avatar-6', 'heygen/heygen-avatar-6-turbo'])(
      'seeds %s with a resolution selector and no avatar type',
      async (endpoint) => {
        const { create, profile } = await seededProfile(endpoint);
        expect(create).toMatchObject({
          endpoint,
          provider: 'heygen',
          reviewStatus: 'approved',
          schemaFamily: 'heygen-avatar-v3',
        });
        expect(create.inputSchema).toHaveProperty('properties.resolution');
        expect(create.inputSchema).not.toHaveProperty('properties.avatar_type');
        expect(profile.requiredSelectorKeys).not.toContain('avatar_type');
      },
    );

    it.each([
      ['heygen/heygen-avatar-6', '1080p', 0.1],
      ['heygen/heygen-avatar-6', '2k', 0.145],
      ['heygen/heygen-avatar-6-turbo', '1080p', 0.05],
      ['heygen/heygen-avatar-6-turbo', '2k', 0.0875],
    ])(
      'prices %s at %s for $%s per second',
      async (endpoint, resolution, usdPerSecond) => {
        const { profile } = await seededProfile(endpoint);
        const result = quoteModelBillablePricing(
          profile,
          {
            duration: 10,
            modelKey: endpoint,
            provider: 'heygen',
            selectors: { resolution },
          },
          3.33,
          NOW,
        );

        expect(result).toMatchObject({
          snapshot: { costSource: 'reviewed-provider' },
          status: 'priced',
        });
        expect(
          result.status === 'priced' && result.snapshot.providerCostUsd,
        ).toBeCloseTo(usdPerSecond * 10, 6);
      },
    );

    it('refuses an Avatar 6 quote that names no resolution', async () => {
      const { profile } = await seededProfile('heygen/heygen-avatar-6');
      expect(
        quoteModelBillablePricing(
          profile,
          {
            duration: 5,
            modelKey: 'heygen/heygen-avatar-6',
            provider: 'heygen',
          },
          3.33,
          NOW,
        ),
      ).toMatchObject({ status: 'unresolved' });
    });

    it.each(['720p', '4k'])(
      'refuses Avatar 6 at the unpriced %s resolution',
      async (resolution) => {
        const { profile } = await seededProfile('heygen/heygen-avatar-6');
        expect(
          quoteModelBillablePricing(
            profile,
            {
              duration: 5,
              modelKey: 'heygen/heygen-avatar-6',
              provider: 'heygen',
              selectors: { resolution },
            },
            3.33,
            NOW,
          ),
        ).toMatchObject({ status: 'unresolved' });
      },
    );

    it.each(['image', 'prompt'])(
      'refuses the unpriced %s avatar type instead of guessing',
      async (avatarType) => {
        const { profile } = await seededProfile('heygen/avatar-iv');
        expect(quote(profile, 'heygen/avatar-iv', 5, avatarType)).toMatchObject(
          { status: 'unresolved' },
        );
      },
    );

    it('refuses a quote without an avatar type', async () => {
      const { profile } = await seededProfile('heygen/avatar-iv');
      expect(quote(profile, 'heygen/avatar-iv', 5)).toMatchObject({
        status: 'unresolved',
      });
    });

    it('seeds photo animation and prices it per second with no selector', async () => {
      const { create, profile } = await seededProfile('heygen/avatar');
      expect(create).toMatchObject({
        endpoint: 'heygen/avatar',
        provider: 'heygen',
        reviewStatus: 'approved',
        schemaFamily: 'heygen-image-v3',
      });
      expect(profile.requiredSelectorKeys).toEqual([]);

      // $0.0385/s at 3.33x: 5 s is 65 credits, 12 s is 154.
      expect(quote(profile, 'heygen/avatar', 5)).toMatchObject({
        snapshot: { costSource: 'reviewed-provider', credits: 65 },
        status: 'priced',
      });
      expect(quote(profile, 'heygen/avatar', 12)).toMatchObject({
        snapshot: { credits: 154 },
        status: 'priced',
      });
    });

    it('seeds video translation and prices it per second with no selector', async () => {
      const { create, profile } = await seededProfile(
        'heygen/video-translation',
      );
      expect(create).toMatchObject({
        endpoint: 'heygen/video-translation',
        provider: 'heygen',
        reviewStatus: 'approved',
        schemaFamily: 'heygen-video-translation-v3',
      });
      expect(profile.requiredSelectorKeys).toEqual([]);

      // $0.0167/s at 3.33x: 5 s is 28 credits, 12 s is 67.
      expect(quote(profile, 'heygen/video-translation', 5)).toMatchObject({
        snapshot: { costSource: 'reviewed-provider', credits: 28 },
        status: 'priced',
      });
      expect(quote(profile, 'heygen/video-translation', 12)).toMatchObject({
        snapshot: { credits: 67 },
        status: 'priced',
      });
    });
  });

  it.each([
    ['elevenlabs/eleven_v4', 0.08, 27],
    ['elevenlabs/eleven_multilingual_v2', 0.08, 27],
    ['elevenlabs/eleven_flash_v2_5', 0.04, 14],
  ])(
    'quotes %s per submitted character at the list price and 3.33x margin',
    async (endpoint, usdPerThousand, credits) => {
      const { create, profile } = await seededProfile(endpoint);
      expect(create).toMatchObject({
        provider: 'elevenlabs',
        schemaFamily: 'elevenlabs-speech-v1',
      });
      const quote = (characters?: number) =>
        quoteModelBillablePricing(
          profile,
          {
            ...(characters === undefined ? {} : { characters }),
            modelKey: endpoint,
            provider: 'elevenlabs',
          },
          3.33,
          NOW,
        );

      expect(quote(1000)).toMatchObject({
        snapshot: {
          costSource: 'reviewed-provider',
          credits,
          providerCostUsd: usdPerThousand,
        },
        status: 'priced',
      });
      expect(quote()).toMatchObject({ status: 'unresolved' });
    },
  );
});

/**
 * Only the fal and Replicate contract syncs observe a provider schema, so an
 * entry from any other provider is promoted from a shipped fixture or not at
 * all.
 */
describe('rate sheet entries without a schema-observing scanner', () => {
  const entries = REVIEWED_RATE_SHEET_ENTRIES.filter(
    (entry) => entry.provider !== 'replicate' && entry.provider !== 'fal',
  );

  it.each(
    entries.map((entry) => [entry.provider, entry.endpoint, entry] as const),
  )('prices %s %s with nothing observed', async (provider, endpoint, entry) => {
    const row = modelRow({
      endpoint,
      key: endpoint,
      provider,
      providerInputSchema: null,
    });
    const prisma = harness(row, undefined, []);

    expect(await seedReviewedProviderRates(prisma as never, [entry])).toBe(1);

    const create =
      prisma.modelProviderContract.upsert.mock.calls[0]?.[0].create;
    expect(create.outputSchema).toMatchObject({ type: 'object' });
    const profile = projectModelBillablePricingProfile(
      {
        ...row,
        cost: 0,
        costPerUnit: null,
        isActive: true,
        isDeleted: false,
        minCost: null,
        pendingProviderContractVersion: null,
        pricingType: 'flat',
        providerCostUsd: null,
        providerInputSchema: create.inputSchema,
        reviewedProviderContractVersion: create.version,
      } as never,
      [
        {
          ...create,
          discoveredAt: new Date(create.discoveredAt),
          lastSeenAt: new Date(create.lastSeenAt),
        },
      ],
    );
    expect(
      classifyModelPricingAttention({
        category: 'video',
        isActive: true,
        isFree: false,
        margin: 3.33,
        now: new Date('2026-12-31T00:00:00Z'),
        profile,
        provider,
        providerSyncStatus: 'fresh',
      }),
    ).toEqual([]);
  });
});

it('seeds a priced Kling 4.5 execution variant without a prior discovery or a second public model', async () => {
  const key = 'kwaivgi/kling-v4.5-preview';
  const entry = REVIEWED_RATE_SHEET_ENTRIES.find(
    (rate) => rate.endpoint === key,
  );
  if (!entry) throw new Error('Replicate Kling 4.5 needs reviewed rates');
  const existing = harness(
    modelRow({ key, endpoint: key, reviewedProviderContractVersion: 'manual' }),
    { reviewedBy: 'admin', reviewedAt: new Date('2026-12-24') },
  );
  expect(await seedReviewedProviderRates(existing as never, [entry])).toBe(0);
  expect(existing.model.updateMany).not.toHaveBeenCalled();
  const prisma = harness(
    modelRow({ key, endpoint: key, providerInputSchema: null }),
    null,
    [],
  );
  expect(await seedReviewedProviderRates(prisma as never, [entry])).toBe(1);
  expect(
    prisma.modelProviderContract.upsert.mock.calls[0][0].create,
  ).toMatchObject({
    inputSchema: {
      properties: {
        start_image: { type: 'string' },
        end_image: { type: 'string' },
      },
    },
    outputSchema: { type: 'string', format: 'uri' },
    pricing: {
      rates: [
        { unitPriceUsd: 0.049, when: { resolution: '480p' } },
        { unitPriceUsd: 0.197, when: { resolution: '1080p' } },
      ],
    },
  });
});

it('associates both Kling offers on a fresh install and reuses an existing approved row without resetting it', async () => {
  const key = 'kwaivgi/kling-v4.5-preview';
  const logical = { id: 'fal', key: 'fal/kling/v4.5-preview/text-to-video' };
  const rows = new Map<string, Record<string, unknown>>([
    [logical.key, logical],
  ]);
  const offers = new Map<string, string>();
  const prisma = {
    providerRoutingSetting: { findUnique: async () => ({}) },
    model: {
      findUnique: async ({ where }: { where: { key: string } }) =>
        rows.get(where.key) ?? (where.key === key ? null : {}),
      create: async ({ data }: { data: { key: string } }) =>
        rows.set(data.key, { id: 'replicate', ...data }),
      findFirst: async ({ where }: { where: { key: string } }) =>
        rows.get(where.key),
      update: async ({ data }: { data: Record<string, unknown> }) =>
        rows.set(key, { ...rows.get(key), ...data }),
    },
    modelProviderOffer: {
      findUnique: async ({
        where,
      }: {
        where: { modelId_executionModelId: { executionModelId: string } };
      }) => offers.get(where.modelId_executionModelId.executionModelId),
      create: async ({
        data,
      }: {
        data: { executionModelId: string; modelId: string };
      }) => offers.set(data.executionModelId, data.modelId),
    },
    $executeRaw: vi.fn(),
    $transaction: async (run: (tx: unknown) => Promise<number>) => run(prisma),
  };
  await seedProviderOfferRegistrations(prisma as never);
  expect(rows.get(key)).toMatchObject({
    isPublic: false,
    isProviderVariant: true,
    provider: 'replicate',
    endpoint: key,
    hasSpeech: true,
    hasAudioToggle: false,
  });
  rows.set(key, {
    ...rows.get(key),
    isProviderVariant: false,
    reviewedProviderContractVersion: 'operator',
    isActive: false,
  });
  await seedProviderOfferRegistrations(prisma as never);
  await seedProviderOfferAssociations(prisma as never);
  expect(rows.get(key)).toMatchObject({
    isProviderVariant: true,
    reviewedProviderContractVersion: 'operator',
    isActive: false,
  });
  expect([...offers]).toEqual([
    ['fal', 'fal'],
    ['replicate', 'fal'],
  ]);
  expect(await seedProviderOfferAssociations(prisma as never)).toBe(0);
});

it('activates only a pristine reviewed HeyGen placeholder when first associating it', async () => {
  const logical = {
    id: 'public',
    key: 'fal/heygen/heygen-video/text-to-video',
  };
  const direct = {
    id: 'hidden',
    key: 'heygen/heygen-video-1',
    isActive: false,
    isProviderVariant: false,
    reviewedProviderContractVersion: 'reviewed',
  };
  const prisma = {
    model: {
      findFirst: async ({ where }: { where: { key: string } }) =>
        [logical, direct].find((row) => row.key === where.key),
      update: async ({ data }: { data: { isProviderVariant: boolean } }) =>
        Object.assign(direct, data),
      updateMany: async ({
        where,
        data,
      }: {
        where: Record<string, unknown>;
        data: { isActive: boolean };
      }) => {
        expect(where).toMatchObject({
          id: direct.id,
          isActive: false,
          isProviderVariant: false,
          isPublic: false,
          isDeleted: false,
          organizationId: null,
          reviewedBy: null,
          reviewedAt: null,
          lifecycle: 'AVAILABLE',
          operatorOverriddenFields: { isEmpty: true },
          reviewedProviderContractVersion: 'reviewed',
        });
        Object.assign(direct, data);
      },
    },
    modelProviderOffer: { findUnique: async () => ({}) },
    $executeRaw: vi.fn(),
    $transaction: async (run: (tx: unknown) => Promise<number>) => run(prisma),
  };
  await seedProviderOfferAssociations(prisma as never);
  expect(direct).toMatchObject({ isActive: true, isProviderVariant: true });
  direct.isActive = false;
  await seedProviderOfferAssociations(prisma as never);
  expect(direct.isActive).toBe(false);
});

it('does not reattach an execution model retired by an operator', async () => {
  const tx = {
    model: {
      findFirst: vi
        .fn()
        .mockResolvedValueOnce({ id: 'logical' })
        .mockResolvedValueOnce({
          id: 'previous',
          lifecycle: 'RETIRED',
          isProviderVariant: true,
        })
        .mockResolvedValue(null),
    },
    modelProviderOffer: {
      findUnique: vi.fn().mockResolvedValue(null),
      create: vi.fn(),
    },
  };
  const seed = {
    $transaction: async (run: (client: typeof tx) => Promise<number>) =>
      run(tx),
  };
  expect(await seedProviderOfferAssociations(seed as never)).toBe(0);
});
