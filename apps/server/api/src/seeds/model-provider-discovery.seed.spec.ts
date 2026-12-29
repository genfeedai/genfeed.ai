import { ModelProviderOffersService } from '@api/collections/models/services/model-provider-offers.service';
import { ModelsService } from '@api/collections/models/services/models.service';
import { findModelProviderOfferQuote } from '@api/collections/models/utils/model-provider-offer-quote.util';
import {
  seedProviderOfferAssociations,
  seedProviderOfferRegistrations,
} from '@api/seeds/model-provider-offers.seed';
import {
  RATE_SHEET_REVIEWER,
  seedReviewedProviderRates,
} from '@api/seeds/reviewed-provider-rates-seed';
import { buildFlux3ImageInput } from '@api/services/prompt-builder/builders/replicate/flux-3-image.builder';
import { KLING_45_OFFER } from '@genfeedai/contracts/constants';
import {
  REVIEWED_RATE_SHEET_ENTRIES,
  setRuntimeMarginMultiplier,
} from '@genfeedai/pricing';
import { createMockLogger } from '@libs/logger/logger.mock';
import { asPrismaService } from '@libs/prisma/prisma.mock';
import { expect, it, vi } from 'vitest';

const draft = {
  key: 'google/lyria-3-pro',
  endpoint: 'google/lyria-3-pro',
  provider: 'replicate',
  id: 'alternate',
  category: 'music',
  isActive: false,
  isDiscovered: true,
  isProviderVariant: false,
  isDeleted: false,
  isDefault: false,
  isLegacy: false,
  isFree: false,
  lifecycle: 'AVAILABLE',
  reviewStatus: 'pending',
  reviewedAt: null,
  reviewedBy: null,
  rejectionReason: null,
  operatorOverriddenFields: [] as string[],
  organizationId: null,
  reviewedProviderContractVersion: null,
  providerInputSchema: null,
  pendingProviderContractVersion: null,
  config: {},
  cost: 0,
};

function matches(
  row: Record<string, unknown>,
  where: Record<string, unknown>,
): boolean {
  return Object.entries(where).every(([field, expected]) => {
    if (field === 'AND')
      return (
        Array.isArray(expected) &&
        expected.every((condition) => matches(row, condition))
      );
    if (field === 'operatorOverriddenFields')
      return Array.isArray(row[field]) && row[field].length === 0;
    if (field === 'providerContracts') {
      const { some } = expected as { some: Record<string, unknown> };
      const contracts = row[field] as Record<string, unknown>[];
      return contracts.some((contract) =>
        Object.entries(some).every(([key, value]) =>
          key === 'pricing'
            ? contract[key] === (value as { equals: unknown }).equals
            : contract[key] === value,
        ),
      );
    }
    return row[field] === expected;
  });
}

async function syncRate(key: string, row: Record<string, unknown>) {
  const entry = REVIEWED_RATE_SHEET_ENTRIES.find(
    (rate) => rate.endpoint === key,
  );
  if (!entry) throw new Error('Missing execution rate');
  const seed = asPrismaService({
    model: {
      findFirst: async () => row,
      updateMany: async ({
        where,
        data,
      }: {
        where: Record<string, unknown>;
        data: object;
      }) => {
        if (!matches(row, where)) return { count: 0 };
        Object.assign(row, data);
        return { count: 1 };
      },
    },
    modelProviderContract: {
      findUnique: async () => null,
      findMany: async () => [{ outputSchema: { type: 'string' } }],
      upsert: async ({ create }: { create: object }) => {
        row.providerContracts = [create];
        return create;
      },
    },
  });
  await seedReviewedProviderRates(seed, [entry]);
}

/** Catalog keys whose fal endpoint has another name. */
const FAL_ENDPOINTS: Record<string, string> = {
  'fal-ai/gpt-image-2.6-flare': 'openai/gpt-image-2.6/flare/text-to-image',
  'fal/bytedance/seedance-2.6/text-to-video':
    'bytedance/seedance-2.6/text-to-video',
  'fal/blackforestlabs/flux-3/text-to-image':
    'blackforestlabs/flux-3/text-to-image',
  'fal/blackforestlabs/flux-3/edit-image': 'blackforestlabs/flux-3/edit-image',
};

/** What discovery stored for endpoints the rate sheet ships no schema for. */
const OBSERVED_CONTRACTS: Record<string, object[]> = {
  'google/nano-banana-pro': [
    {
      inputSchema: {
        type: 'object',
        properties: {
          prompt: { type: 'string' },
          resolution: { type: 'string', enum: ['1K', '2K', '4K'] },
        },
        required: ['prompt'],
      },
      outputSchema: { type: 'string', format: 'uri' },
    },
  ],
  'bytedance/seedance-2.6/text-to-video': [
    {
      inputSchema: {
        type: 'object',
        properties: {
          aspect_ratio: { type: 'string', enum: ['auto', '16:9', '9:16'] },
          duration: { type: 'string', enum: ['auto', '4', '5', '10', '30'] },
          generate_audio: { type: 'boolean' },
          prompt: { type: 'string' },
          resolution: { type: 'string', enum: ['720p', '1080p', '4k'] },
        },
        required: ['prompt'],
      },
      outputSchema: {
        type: 'object',
        properties: { video: { type: 'object' } },
      },
    },
  ],
};

/** What the database returns: only the fields the query selected. */
function selected(row: object | undefined, select?: Record<string, unknown>) {
  if (!row || !select) return row;
  return Object.fromEntries(
    Object.entries(row).filter(([field]) => Boolean(select[field])),
  );
}

function registrationFixture(
  primary: string,
  alternate: string,
  missing = false,
) {
  const rows = [primary, alternate].map((key) => ({
    ...draft,
    id: key,
    key,
    endpoint: FAL_ENDPOINTS[key] ?? key,
    provider: key.startsWith('fal') ? 'fal' : 'replicate',
    category: key === primary ? 'music' : 'audio',
    isActive: key === primary,
    isDeleted: false,
    isDiscovered: key === alternate,
    isProviderVariant: false,
    reviewStatus: key === alternate ? 'pending' : null,
    providerInputSchema: null,
    providerContracts: [] as unknown[],
  }));
  const offers: Record<string, unknown>[] = [];
  const prisma = {
    providerRoutingSetting: {
      findUnique: async () => ({}),
      findMany: async () => [],
    },
    model: {
      findUnique: async ({ where }: { where: { key: string; id?: string } }) =>
        where.id
          ? rows[1]
          : where.key === alternate && missing && !rows[1].isProviderVariant
            ? null
            : (rows.find((row) => row.key === where.key) ?? {}),
      create: async ({ data }: { data: object }) =>
        Object.assign(rows[1], data, {
          isDiscovered: false,
          reviewStatus: null,
        }),
      findFirst: async ({
        where,
        include,
        select,
      }: {
        where: { key?: string; provider?: string; id?: string };
        include?: unknown;
        select?: Record<string, unknown>;
      }) =>
        include
          ? { ...rows[0], providerOffers: offers }
          : selected(
              where.id
                ? rows[1]
                : rows.find((row) =>
                    where.key
                      ? row.key === where.key
                      : row.provider === where.provider,
                  ),
              select,
            ),
      update: async ({ data }: { data: object }) =>
        Object.assign(rows[1], data),
      updateMany: async ({
        where,
        data,
      }: {
        where: { id: string };
        data: object;
      }) => {
        const row = rows.find((row) => row.id === where.id);
        if (!row) throw new Error('Unknown registration');
        if (!matches(row, where)) return { count: 0 };
        Object.assign(row, data);
        return { count: 1 };
      },
    },
    modelProviderContract: {
      findMany: async ({ where }: { where: { endpoint: string } }) =>
        OBSERVED_CONTRACTS[where.endpoint] ?? [],
      upsert: async ({ create }: { create: { modelId: string } }) => {
        const contracts = rows.find(
          (row) => row.id === create.modelId,
        )?.providerContracts;
        if (!contracts?.length) contracts?.push(create);
        return contracts?.[0];
      },
    },
    modelProviderOffer: {
      findUnique: async ({
        where,
      }: {
        where: { modelId_executionModelId: { executionModelId: string } };
      }) =>
        offers.find(
          (offer) =>
            offer.id === where.modelId_executionModelId.executionModelId,
        ),
      create: async ({ data }: { data: { executionModelId: string } }) =>
        offers.push({
          id: data.executionModelId,
          priority: 0,
          isActive: true,
          ...data,
          executionModel: rows.find((row) => row.id === data.executionModelId),
        }),
    },
    $executeRaw: vi.fn(),
    $transaction: async (run: (tx: unknown) => Promise<number>) => run(prisma),
  };
  const seed = asPrismaService(prisma);
  const rates = REVIEWED_RATE_SHEET_ENTRIES.filter((entry) =>
    rows.some(
      (row) =>
        row.provider === entry.provider &&
        [row.key, FAL_ENDPOINTS[row.key]].includes(entry.endpoint),
    ),
  );
  const sync = async () => {
    await seedProviderOfferRegistrations(seed);
    await seedReviewedProviderRates(seed, rates);
    await seedProviderOfferAssociations(seed);
  };
  return { seed, rows, offers, rates, sync };
}

it('keeps an untouched Kling discovery inactive through full reference sync', async () => {
  const { rows, offers, sync } = registrationFixture(
    KLING_45_OFFER.modelKey,
    KLING_45_OFFER.executionModelKey,
  );
  const fields = {
    category: 'video',
    isPublic: true,
    providerInputSchema: {
      type: 'object',
      properties: { prompt: { type: 'string' } },
    },
    providerSchemaFamily: 'discovered-video',
    pricingType: 'flat',
    hasSpeech: false,
    hasAudioToggle: true,
    maxReferences: 3,
  };
  Object.assign(rows[0], { category: 'video' });
  Object.assign(rows[1], fields);
  await sync();
  expect(offers).toHaveLength(2);
  expect(rows[1]).toMatchObject({
    ...fields,
    isActive: false,
    isDiscovered: true,
    isProviderVariant: true,
    reviewStatus: 'approved',
  });
});

it.each([
  'missing',
  'discovered',
  'linked pending model with approved pricing',
  'model approved by an earlier sync and left off',
  'disabled offer',
  'manual contract',
  'different price',
  'pending price change',
  'model switch',
  'approved model switch',
  'registration switch',
])(
  'resolves Lyria offers after reference sync with a %s registration',
  async (initial) => {
    setRuntimeMarginMultiplier(1.5);
    const primary = 'fal-ai/lyria3/pro';
    const alternate = 'google/lyria-3-pro';
    const { seed, rows, offers, rates, sync } = registrationFixture(
      primary,
      alternate,
      initial === 'missing',
    );
    if (initial !== 'missing' && initial !== 'discovered') {
      // A previous sync installed the contract and the link. The model
      // itself is still a pending discovery, never approved by a person.
      rows[1].isDiscovered = false;
      await seedReviewedProviderRates(seed, rates);
      await seedProviderOfferAssociations(seed);
      Object.assign(rows[1], {
        isDiscovered: true,
        isActive: false,
        // v0.3.38 approved the rates of the draft and left it off.
        reviewStatus: initial.includes('approved by an earlier sync')
          ? 'approved'
          : 'pending',
      });
      const contract = rows[1].providerContracts[0] as {
        pricing: Record<string, unknown>;
        reviewedBy: string;
        lastSeenAt: Date;
      };
      // The scheduled Replicate refresh confirmed the same price in place.
      contract.lastSeenAt = new Date('2026-12-27T06:00:00.521Z');
      contract.pricing.verifiedAt = contract.lastSeenAt.toISOString();
      expect(contract).toMatchObject({
        reviewStatus: 'approved',
        mappingStatus: 'supported',
        reviewedBy: RATE_SHEET_REVIEWER,
        pricing: {
          source: 'provider-model-page',
          sourceUrl: 'https://replicate.com/google/lyria-3-pro',
          rates: [
            {
              component: 'output',
              unit: 'output',
              unitPriceUsd: 0.08,
              when: {},
            },
          ],
        },
      });
      if (initial === 'manual contract') contract.reviewedBy = 'operator';
      if (initial === 'different price')
        contract.pricing.rates = [
          { component: 'output', unit: 'output', unitPriceUsd: 0.1, when: {} },
        ];
      if (initial === 'disabled offer') offers[1].isActive = false;
      if (initial === 'pending price change')
        Object.assign(rows[1], { pendingProviderContractVersion: 'next' });
      expect(offers).toHaveLength(2);
    }
    if (initial.endsWith('switch')) {
      if (initial === 'approved model switch')
        rows[1].reviewStatus = 'approved';
      const models = new ModelsService(seed, createMockLogger());
      const offersService = new ModelProviderOffersService(seed);
      const setActive = (active: boolean) =>
        initial !== 'registration switch'
          ? models.patch(alternate, { isActive: active })
          : offersService.update(alternate, { isModelActive: active });
      await setActive(true);
      expect(rows[1].isActive).toBe(true);
      await setActive(false);
      await sync();
      expect(rows[1].isActive).toBe(false);
      expect(rows[1].operatorOverriddenFields).toContain('isActive');
      await setActive(true);
      await sync();
      expect(rows[1].isActive).toBe(true);
      return;
    }
    await sync();
    const quote = await findModelProviderOfferQuote(seed, primary, 'org', {
      outputs: 1,
      requests: 1,
    });
    if (
      initial === 'disabled offer' ||
      initial === 'manual contract' ||
      initial === 'pending price change' ||
      initial === 'different price'
    ) {
      expect(quote?.provider).toBe('fal');
      expect(quote?.routedDispatch?.fallback).toBeUndefined();
      if (initial === 'disabled offer') expect(offers[1].isActive).toBe(false);
      else expect(rows[1].isActive).toBe(false);
      return;
    }
    expect(quote).toMatchObject({
      provider: 'replicate',
      routedDispatch: {
        endpoint: alternate,
        fallback: { provider: 'fal', providerCostUsd: 0.08 },
      },
    });
    expect(rows[1]).toMatchObject({
      isProviderVariant: true,
      isPublic: false,
      isDiscovered: false,
      category: 'music',
    });
    rows[1].isActive = false;
    await sync();
    expect(rows[1].isActive).toBe(false);
  },
);

it.each([
  { reviewStatus: 'approved' },
  { reviewStatus: 'rejected' },
  { isDefault: true },
  { isLegacy: true },
  { reviewedAt: new Date() },
  { reviewedBy: 'operator' },
  { rejectionReason: 'declined' },
  { reviewedProviderContractVersion: 'prior' },
  { operatorOverriddenFields: ['label'] },
  { isDeleted: true },
  { lifecycle: 'RETIRED' },
  { organizationId: 'tenant' },
  { isProviderVariant: true, reviewStatus: 'approved' },
  { isDiscovered: false },
  { key: 'different' },
  { provider: 'different' },
  { endpoint: 'different' },
])('leaves a disabled registration untouched with %o', async (override) => {
  const key = 'google/lyria-3-pro';
  const row = { ...draft, ...override };
  await syncRate(key, row);
  expect(row.isActive).toBe(false);
  if (override.reviewStatus === 'rejected')
    expect(row.reviewStatus).toBe('rejected');
});

it.each([
  ['a new installation', true],
  ['an untouched discovery draft', false],
])(
  'keeps GPT Image 2.6 on fal at its own price with Replicate standing by on %s',
  async (_label, missing) => {
    setRuntimeMarginMultiplier(1.5);
    const primary = 'fal-ai/gpt-image-2.6-flare';
    const alternate = 'openai/gpt-image-2.6-flare';
    const { seed, rows, sync } = registrationFixture(
      primary,
      alternate,
      missing,
    );
    Object.assign(rows[0], { category: 'image' });
    const price = (quality: string) =>
      findModelProviderOfferQuote(seed, primary, 'org', {
        height: 1080,
        outputs: 1,
        providerInput: { quality },
        requests: 1,
        width: 1920,
      });

    await sync();

    expect(await price('high')).toMatchObject({
      provider: 'fal',
      routedDispatch: {
        provider: 'fal',
        fallback: {
          endpoint: alternate,
          provider: 'replicate',
          providerCostUsd: 0.128,
        },
      },
    });
    expect(rows[1]).toMatchObject({
      category: 'image',
      isActive: true,
      isProviderVariant: true,
      isPublic: false,
    });
  },
);

const nanoBananaPro = {
  aspect_ratio: '16:9',
  output_format: 'jpg',
  prompt: 'a lighthouse',
  resolution: '4K',
  safety_filter_level: 'block_only_high',
};
const picture = 'https://cdn.example.org/source.jpg';

it.each([
  {
    alternate: 'fal-ai/nano-banana-pro',
    backupCost: 0.3,
    category: 'image',
    primary: 'google/nano-banana-pro',
    providerInput: nanoBananaPro,
  },
  {
    alternate: 'fal-ai/nano-banana-pro/edit',
    backupCost: 0.3,
    category: 'image',
    primary: 'google/nano-banana-pro',
    providerInput: { ...nanoBananaPro, image_input: [picture] },
  },
  {
    alternate: 'fal/blackforestlabs/flux-3/text-to-image',
    backupCost: 0.048,
    category: 'image',
    primary: 'black-forest-labs/flux-3-image',
    providerInput: buildFlux3ImageInput('a lighthouse'),
  },
  {
    alternate: 'fal/blackforestlabs/flux-3/edit-image',
    backupCost: 0.048,
    category: 'image-edit',
    primary: 'black-forest-labs/flux-3-image-edit',
    providerInput: buildFlux3ImageInput('add a boat', [picture]),
  },
])(
  'keeps $primary on Replicate at its own price with $alternate standing by',
  async ({ alternate, backupCost, category, primary, providerInput }) => {
    setRuntimeMarginMultiplier(1.5);
    for (const missing of [true, false]) {
      const { seed, rows, rates, sync } = registrationFixture(
        primary,
        alternate,
        missing,
      );
      Object.assign(rows[0], { category });
      const quote = (input?: Record<string, unknown>) =>
        findModelProviderOfferQuote(seed, primary, 'org', {
          height: 1080,
          outputs: 1,
          providerInput: input,
          requests: 1,
          selectors: { resolution: providerInput.resolution },
          width: 1920,
        });

      await sync();

      const main = rates.find((entry) => entry.provider === 'replicate');
      const routed = await quote(providerInput);
      expect(routed).toMatchObject({
        provider: 'replicate',
        reviewedPricing: { rates: main?.rates },
        routedDispatch: {
          provider: 'replicate',
          fallback: {
            executionModelKey: alternate,
            provider: 'fal',
            providerCostUsd: backupCost,
          },
        },
      });
      expect(rows[1]).toMatchObject({
        category,
        isActive: true,
        isProviderVariant: true,
        isPublic: false,
      });

      // An estimate has no provider input yet: same price, no backup.
      const estimate = await quote();
      expect(estimate?.rateVersion).toBe(routed?.rateVersion);
      expect(estimate?.routedDispatch?.fallback).toBeUndefined();

      // Without reviewed rates the model keeps its catalog price, not fal's.
      Object.assign(rows[0], { providerContracts: [] });
      expect(await quote(providerInput)).toBeUndefined();
    }
  },
);

it('makes Seedance 2.6 on the cheaper Replicate, with fal behind it and alone at 1080p', async () => {
  setRuntimeMarginMultiplier(1.5);
  const primary = 'fal/bytedance/seedance-2.6/text-to-video';
  const alternate = 'bytedance/seedance-2.6';
  const { seed, rows, sync } = registrationFixture(primary, alternate, false);
  Object.assign(rows[0], { category: 'video' });
  Object.assign(rows[1], { category: 'video' });
  const quote = (resolution: string) =>
    findModelProviderOfferQuote(seed, primary, 'org', {
      duration: 10,
      outputs: 1,
      providerInput: {
        aspect_ratio: '16:9',
        duration: '10',
        generate_audio: true,
        prompt: 'Make waves',
        resolution,
      },
      requests: 1,
      selectors: { resolution },
    });

  await sync();

  for (const resolution of ['720p', '4k'])
    expect(await quote(resolution)).toMatchObject({
      provider: 'replicate',
      routedDispatch: {
        endpoint: alternate,
        fallback: { executionModelKey: primary, provider: 'fal' },
      },
    });
  const fullHd = await quote('1080p');
  expect(fullHd?.provider).toBe('fal');
  expect(fullHd?.routedDispatch?.fallback).toBeUndefined();
});
