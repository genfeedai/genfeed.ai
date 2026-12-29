import { findPublicModelCreditRates } from '@api/collections/models/utils/public-credit-rates.util';
import { asPrismaService } from '@libs/prisma/prisma.mock';
import { describe, expect, it, vi } from 'vitest';

function source(provider: string, overrides: Record<string, unknown> = {}) {
  return {
    category: 'IMAGE',
    cost: 99,
    costPerUnit: null,
    endpoint: `${provider}/model`,
    hasAudioToggle: false,
    hasResolutionOptions: false,
    id: provider,
    isActive: true,
    isDeleted: false,
    isFree: false,
    key: `${provider}/model`,
    lifecycle: 'AVAILABLE',
    minCost: null,
    organizationId: null,
    pendingProviderContractVersion: null,
    pinnedProvider: null,
    pricingType: 'flat',
    provider,
    providerCostUsd: 9,
    providerInputSchema: null,
    reviewedProviderContractVersion: `${provider}-v1`,
    ...overrides,
  };
}

function contract(provider: string, unitPriceUsd: number) {
  return {
    conditionalDimensions: null,
    discoveredAt: new Date('2026-12-01T00:00:00Z'),
    endpoint: `${provider}/model`,
    lastSeenAt: new Date('2026-12-01T00:00:00Z'),
    mappingStatus: 'supported',
    modelId: provider,
    pricing: {
      currency: 'USD',
      rates: [{ component: 'output', unit: 'output', unitPriceUsd, when: {} }],
      sourceUrl: 'https://example.com/pricing',
      verifiedAt: '2026-12-01T00:00:00.000Z',
    },
    provider,
    reviewStatus: 'approved',
    version: `${provider}-v1`,
  };
}

const CONTRACTS = [contract('fal', 0.02), contract('replicate', 0.04)];

async function creditsOf(
  model: Record<string, unknown>,
  {
    contracts = CONTRACTS,
    disabled = [],
  }: { contracts?: typeof CONTRACTS; disabled?: string[] } = {},
) {
  const rates = await findPublicModelCreditRates(
    asPrismaService({
      model: { findMany: vi.fn().mockResolvedValue([model]) },
      modelProviderContract: { findMany: vi.fn().mockResolvedValue(contracts) },
      providerRoutingSetting: {
        findMany: vi
          .fn()
          .mockResolvedValue(disabled.map((provider) => ({ provider }))),
      },
    }),
    ['replicate'],
  );
  return rates.get('replicate')?.map((rate) => rate.creditsPerUnit);
}

const fal = { executionModel: source('fal'), isActive: true };
const replicate = { executionModel: source('replicate'), isActive: true };

describe('findPublicModelCreditRates', () => {
  it('prices a model from its approved contract, not its catalog cost', async () => {
    expect(
      await creditsOf({ ...source('replicate'), providerOffers: [] }),
    ).toEqual([6]);
  });

  it('takes the cheapest offer a customer can get', async () => {
    const model = { ...source('replicate'), providerOffers: [replicate, fal] };

    expect(await creditsOf(model)).toEqual([3]);
    expect(await creditsOf(model, { disabled: ['fal'] })).toEqual([6]);
    expect(await creditsOf({ ...model, pinnedProvider: 'replicate' })).toEqual([
      6,
    ]);
    expect(
      await creditsOf({
        ...model,
        providerOffers: [replicate, { ...fal, isActive: false }],
      }),
    ).toEqual([6]);
  });

  it('states no price without an approved contract', async () => {
    expect(
      await creditsOf(
        { ...source('replicate'), providerOffers: [] },
        { contracts: [] },
      ),
    ).toEqual([]);
  });

  it('shows nothing about what a provider charges', async () => {
    const rates = await findPublicModelCreditRates(
      asPrismaService({
        model: {
          findMany: vi
            .fn()
            .mockResolvedValue([
              { ...source('replicate'), providerOffers: [] },
            ]),
        },
        modelProviderContract: {
          findMany: vi.fn().mockResolvedValue(CONTRACTS),
        },
        providerRoutingSetting: { findMany: vi.fn().mockResolvedValue([]) },
      }),
      ['replicate'],
    );

    expect(Object.keys(rates.get('replicate')?.[0] ?? {}).sort()).toEqual([
      'creditsPerUnit',
      'unit',
      'when',
    ]);
  });
});
