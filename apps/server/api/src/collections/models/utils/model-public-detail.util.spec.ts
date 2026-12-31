import { findPublicModelDetailBySlug } from '@api/collections/models/utils/model-public-detail.util';
import { toPublicModelCatalogDocuments } from '@api/collections/models/utils/public-model-catalog-document.util';
import {
  AssetScope,
  IngredientCategory,
  IngredientStatus,
} from '@genfeedai/contracts';
import {
  getRuntimeMarginMultiplier,
  setRuntimeMarginMultiplier,
} from '@genfeedai/pricing';
import { ModelCatalogSerializer } from '@genfeedai/serializers';
import { asPrismaService } from '@libs/prisma/prisma.mock';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/** Our cost and margin, chosen so that none of them can appear by chance. */
const CONTRACT_USD = 0.0371;
const CATALOG_USD = 0.0419;
const MARGIN = 1.7;
const PROMO_PCT = 43;

function approvedContract(modelId: string, unitPriceUsd: number) {
  return {
    conditionalDimensions: null,
    discoveredAt: new Date('2026-12-01T00:00:00Z'),
    endpoint: 'black-forest-labs/flux-schnell',
    lastSeenAt: new Date('2026-12-01T00:00:00Z'),
    mappingStatus: 'supported',
    modelId,
    pricing: {
      currency: 'USD',
      rates: [{ component: 'output', unit: 'output', unitPriceUsd, when: {} }],
      sourceUrl: 'https://provider.example/pricing',
      verifiedAt: '2026-12-01T00:00:00.000Z',
    },
    provider: 'replicate',
    reviewStatus: 'approved',
    version: 'v1',
  };
}

function buildMockPrisma(ingredientRows: unknown[] = []) {
  const modelRow = {
    aspectRatios: ['1:1', '16:9'],
    capabilities: ['text-to-image'],
    category: 'image',
    cost: 2,
    costTier: 'low',
    defaultAspectRatio: '1:1',
    defaultDuration: null,
    description: 'Fast FLUX image model.',
    durations: [],
    endpoint: 'black-forest-labs/flux-schnell',
    hasAudioToggle: false,
    hasEndFrame: false,
    hasResolutionOptions: false,
    id: 'model-flux-schnell',
    isActive: true,
    isDefault: false,
    isDeleted: false,
    isFree: false,
    isHighlighted: true,
    key: 'black-forest-labs/flux-schnell',
    label: 'FLUX Schnell',
    maxOutputs: 4,
    lifecycle: 'AVAILABLE',
    maxReferences: null,
    minCost: null,
    organizationId: null,
    pendingProviderContractVersion: null,
    pinnedProvider: null,
    pricingType: 'flat',
    provider: 'replicate',
    providerContracts: [approvedContract('model-flux-schnell', CONTRACT_USD)],
    providerCostUsd: CATALOG_USD,
    providerInputSchema: null,
    providerOffers: [],
    qualityTier: 'medium',
    recommendedFor: ['image'],
    reviewedProviderContractVersion: 'v1',
    speedTier: 'fast',
    supportsFeatures: [],
  };

  const ingredientFindMany = vi.fn().mockResolvedValue(ingredientRows);
  const prisma = asPrismaService({
    ingredient: {
      findMany: ingredientFindMany,
    },
    model: {
      findFirst: vi.fn().mockResolvedValue(modelRow),
      findMany: vi.fn().mockResolvedValue([modelRow]),
    },
    modelPriceObservation: {
      findMany: vi.fn().mockResolvedValue([
        {
          billingUnit: 'output',
          contractVersion: 'v1',
          currency: 'USD',
          endpoint: modelRow.endpoint,
          eventType: 'PROMO_DETECTED',
          id: 'observation-1',
          isPromotion: true,
          maxUnitPriceUsd: CONTRACT_USD,
          minUnitPriceUsd: CONTRACT_USD,
          observedAt: new Date(),
          promoDiscountPct: PROMO_PCT,
          promoEndsAt: null,
          provider: 'replicate',
          rates: modelRow.providerContracts[0]?.pricing.rates,
          sourceUrl: 'https://provider.example/pricing',
        },
      ]),
    },
    modelProviderContract: {
      findMany: vi.fn().mockResolvedValue(modelRow.providerContracts),
    },
    providerRoutingSetting: {
      findMany: vi.fn().mockResolvedValue([]),
    },
  });

  return { ingredientFindMany, modelRow, prisma };
}

describe('findPublicModelDetailBySlug', () => {
  it('queries strictly PUBLIC GENERATED visual sample outputs and strips internal keys', async () => {
    const createdAt = new Date('2026-12-08T12:00:00.000Z');
    const { ingredientFindMany, prisma } = buildMockPrisma([
      {
        category: IngredientCategory.IMAGE,
        cdnUrl: 'https://cdn.genfeed.test/ingredients/img-1.webp',
        createdAt,
        generationPrompt:
          'Minimalist studio product shot of a brass espresso machine',
        id: 'ing-1',
        metadata: {
          duration: null,
          height: 1024,
          model: 'black-forest-labs/flux-schnell',
          width: 1024,
        },
        modelUsed: 'black-forest-labs/flux-schnell',
        prompt: null,
        s3Key: 'ingredients/private-key.webp',
        thumbnailKey: 'ingredients/thumb-key.webp',
        thumbnailUrl: 'https://cdn.genfeed.test/ingredients/thumb-1.webp',
      },
    ]);

    const detail = await findPublicModelDetailBySlug(
      prisma,
      'black-forest-labs-flux-schnell',
    );

    expect(ingredientFindMany).toHaveBeenCalledWith(
      expect.objectContaining({
        take: 12,
        where: expect.objectContaining({
          category: {
            in: [IngredientCategory.IMAGE, IngredientCategory.VIDEO],
          },
          isDeleted: false,
          s3Key: { not: null },
          scope: AssetScope.PUBLIC,
          status: IngredientStatus.GENERATED,
        }),
      }),
    );

    expect(detail?.sampleOutputs).toEqual([
      {
        category: 'IMAGE',
        cdnUrl: 'https://cdn.genfeed.test/ingredients/img-1.webp',
        createdAt: '2026-12-08T12:00:00.000Z',
        duration: null,
        height: 1024,
        id: 'ing-1',
        modelKey: 'black-forest-labs/flux-schnell',
        prompt: 'Minimalist studio product shot of a brass espresso machine',
        thumbnailUrl: 'https://cdn.genfeed.test/ingredients/thumb-1.webp',
        width: 1024,
      },
    ]);
    expect(detail?.sampleOutputs?.[0]).not.toHaveProperty('s3Key');
    expect(detail?.sampleOutputs?.[0]).not.toHaveProperty('thumbnailKey');
  });
});

describe('which models the detail lookup prices', () => {
  type ModelQuery = {
    select?: Record<string, unknown>;
    where: { id?: { in: string[] } };
  };

  /** A registry of several models that answers `id: { in }` like the database. */
  function buildCatalog(overrides: Record<string, unknown> = {}) {
    const { modelRow, prisma } = buildMockPrisma();
    const rows = [
      ...['a', 'b', 'c'].map((name) => ({
        ...modelRow,
        id: `model-${name}`,
        key: `vendor/${name}`,
      })),
      { ...modelRow, ...overrides },
    ];
    const schemasLoadedFor: string[] = [];
    vi.mocked(prisma.model.findMany).mockImplementation(((
      query: ModelQuery,
    ) => {
      const ids = query.where.id?.in;
      const found = rows.filter((row) => !ids || ids.includes(row.id));
      if (query.select?.providerInputSchema) {
        schemasLoadedFor.push(...found.map(({ id }) => id));
      }
      return Promise.resolve(found);
    }) as never);
    return { modelRow, prisma, schemasLoadedFor };
  }

  it('loads the provider schema of the requested model only', async () => {
    const { modelRow, prisma, schemasLoadedFor } = buildCatalog();

    const detail = await findPublicModelDetailBySlug(prisma, modelRow.key);

    expect(detail?.id).toBe(modelRow.id);
    expect(new Set(schemasLoadedFor)).toEqual(new Set([modelRow.id]));
  });

  it('still hides a model that cannot be priced', async () => {
    const { modelRow, prisma } = buildCatalog({
      cost: 0,
      providerCostUsd: null,
      providerSyncStatus: 'FAILED',
      reviewedProviderContractVersion: null,
    });
    vi.mocked(prisma.modelProviderContract.findMany).mockResolvedValue([]);

    expect(await findPublicModelDetailBySlug(prisma, modelRow.key)).toBeNull();
  });
});

/** Every key and every number in a response, however deep. */
function contentsOf(value: unknown): { keys: string[]; numbers: number[] } {
  const keys: string[] = [];
  const numbers: number[] = [];
  JSON.stringify(value, (key, item: unknown) => {
    if (key) keys.push(key);
    if (typeof item === 'number') numbers.push(item);
    return item;
  });
  return { keys, numbers };
}

describe('what the public model responses say about our cost', () => {
  const previousMargin = getRuntimeMarginMultiplier();

  beforeEach(() => {
    setRuntimeMarginMultiplier(MARGIN);
  });

  afterEach(() => {
    setRuntimeMarginMultiplier(previousMargin);
  });

  async function detailResponse() {
    const { prisma } = buildMockPrisma();
    return await findPublicModelDetailBySlug(
      prisma,
      'black-forest-labs-flux-schnell',
    );
  }

  async function listResponse() {
    const { modelRow, prisma } = buildMockPrisma();
    const docs = await toPublicModelCatalogDocuments(prisma, [
      modelRow as never,
    ]);
    return ModelCatalogSerializer.serialize(docs);
  }

  it('states what a customer pays, from the approved rate', async () => {
    const creditRates = [{ creditsPerUnit: 6.307, unit: 'output', when: {} }];

    expect((await detailResponse())?.creditRates).toEqual(creditRates);
    expect(JSON.stringify(await listResponse())).toContain(
      JSON.stringify(creditRates),
    );
  });

  it.each([
    ['detail', detailResponse],
    ['list', listResponse],
  ])(
    'carries no cost, margin or provider rate in the %s',
    async (_name, respond) => {
      const { keys, numbers } = contentsOf(await respond());

      expect(keys).toContain('creditsPerUnit');
      expect(
        keys.filter((key) =>
          /usd|margin|markup|vendor|promo|discount|cheapest|history|^rates$|sourceUrl|providerCost|contract/i.test(
            key,
          ),
        ),
      ).toEqual([]);
      for (const secret of [CONTRACT_USD, CATALOG_USD, MARGIN, PROMO_PCT]) {
        expect(numbers).not.toContain(secret);
      }
    },
  );

  it('names the providers without saying which one is cheaper', async () => {
    expect((await detailResponse())?.providers).toEqual([
      {
        endpoint: 'black-forest-labs/flux-schnell',
        id: 'native',
        isActive: true,
        isPrimary: true,
        provider: 'replicate',
      },
    ]);
  });
});
