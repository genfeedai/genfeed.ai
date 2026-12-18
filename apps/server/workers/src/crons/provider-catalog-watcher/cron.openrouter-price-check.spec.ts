import { classifyModelRowPricingAttention } from '@api/collections/models/utils/model-pricing-attention.util';
import {
  ModelCategory,
  ModelLifecycle,
  ModelProvider,
} from '@genfeedai/contracts';
import { CronProviderCatalogWatchersService } from '@workers/crons/provider-catalog-watcher/cron.provider-catalog-watchers.service';
import { afterEach, describe, expect, it, vi } from 'vitest';

type Row = Record<string, unknown>;

function row(overrides: Row = {}): Row {
  return {
    category: ModelCategory.TEXT,
    cost: 1,
    costPerUnit: null,
    defaultDuration: null,
    endpoint: 'acme/known',
    hasAudioToggle: false,
    hasResolutionOptions: false,
    id: 'model-1',
    inputCostPerMillionTokens: 1,
    isActive: true,
    isDeleted: false,
    isFree: false,
    key: 'acme/known',
    lifecycle: ModelLifecycle.AVAILABLE,
    minCost: 0,
    organizationId: null,
    outputCostPerMillionTokens: 4,
    pendingProviderContractVersion: null,
    pricingType: 'flat',
    provider: ModelProvider.OPENROUTER,
    providerCostUsd: null,
    providerInputSchema: null,
    providerPricingSyncedAt: null,
    providerSyncFailureCode: null,
    providerSyncStatus: null,
    reviewedProviderContractVersion: null,
    ...overrides,
  };
}

const listed = (id: string, prompt: string, completion: string) => ({
  architecture: { output_modalities: ['text'] },
  // Listed long ago: a known row is checked whatever its listing date.
  created: 1_700_000_000,
  id,
  name: `Acme: ${id}`,
  pricing: { completion, prompt },
});

/** One registry with contracts and price observations, all in memory. */
function harness(rows: Row[], agentMargin = 2) {
  const contracts: Row[] = [];
  const observations: Row[] = [];
  const writes: Row[] = [];
  const prisma = {
    platformSetting: {
      findFirst: async () => ({
        marginMultiplierAgentChat: agentMargin,
        marginMultiplierGeneration: 1.5,
      }),
    },
    model: {
      findMany: async () => rows.map((item) => ({ ...item })),
      updateMany: async ({ where, data }: { where: Row; data: Row }) => {
        const match = rows.find((item) =>
          Object.entries(where).every(([key, value]) => item[key] === value),
        );
        if (!match) return { count: 0 };
        Object.assign(match, data);
        writes.push(data);
        return { count: 1 };
      },
      update: async (args: { data: Row; where: { id: string } }) => {
        writes.push(args.data);
        Object.assign(
          rows.find((item) => item.id === args.where.id) ?? {},
          args.data,
        );
      },
    },
    modelPriceObservation: {
      create: async (args: { data: Row }) => {
        observations.push(args.data);
      },
    },
    modelProviderContract: {
      upsert: async (args: {
        create: Row;
        update: Row;
        where: { provider_endpoint_version: Row };
      }) => {
        const found = contracts.find(
          (item) =>
            item.version === args.where.provider_endpoint_version.version &&
            item.endpoint === args.where.provider_endpoint_version.endpoint,
        );
        if (found) Object.assign(found, args.update);
        else contracts.push({ discoveredAt: new Date(), ...args.create });
      },
    },
  };
  Object.assign(prisma, {
    $transaction: async <T>(run: (client: typeof prisma) => Promise<T>) => {
      const snapshot = structuredClone({ rows, contracts, observations });
      try {
        return await run(prisma);
      } catch (error) {
        rows.splice(0, rows.length, ...snapshot.rows);
        contracts.splice(0, contracts.length, ...snapshot.contracts);
        observations.splice(0, observations.length, ...snapshot.observations);
        throw error;
      }
    },
  });
  const service = new CronProviderCatalogWatchersService(
    { error: () => undefined, log: () => undefined } as never,
    { patch: async () => undefined, prisma } as never,
    { createDraftModel: async () => null } as never,
    { dispatch: async () => undefined } as never,
  );
  return { contracts, observations, prisma, rows, service, writes };
}

function attentionOf(model: Row, contracts: Row[]) {
  return classifyModelRowPricingAttention(
    model as never,
    contracts as never,
    1.43,
    new Date(),
  );
}

function respondWith(payload: unknown, status = 200) {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response(JSON.stringify(payload), { status })),
  );
}

afterEach(() => vi.unstubAllGlobals());

describe('OpenRouter watcher price check on known rows', () => {
  it.each([
    [2.5, false],
    [1.8, true],
  ] as const)(
    'checks a doubled token price against the %s× agent setting',
    async (margin, urgent) => {
      respondWith({ data: [listed('acme/known', '0.000002', '0.000004')] });
      const h = harness([row()], margin);
      const summary = await h.service.discoverOpenRouterModels();
      expect(summary.report.priceChanges[0]?.isUrgent).toBe(urgent);
    },
  );

  it('writes and reports nothing when the catalogue matches the approved rate', async () => {
    respondWith({ data: [listed('acme/known', '0.000001', '0.000004')] });
    const h = harness([row()]);

    const summary = await h.service.discoverOpenRouterModels();

    expect(h.writes).toEqual([]);
    expect(h.contracts).toEqual([]);
    expect(h.observations).toEqual([]);
    expect(summary.report.priceChanges).toEqual([]);
    expect(summary.report.delisted).toEqual([]);
  });

  it('stores a changed price as pending and orange, keeping the approved rate', async () => {
    respondWith({ data: [listed('acme/known', '0.000002', '0.000004')] });
    const h = harness([row()]);

    const summary = await h.service.discoverOpenRouterModels();

    const [stored] = h.rows;
    expect(stored).toMatchObject({
      inputCostPerMillionTokens: 1,
      outputCostPerMillionTokens: 4,
      providerSyncStatus: 'review_required',
    });
    expect(h.contracts).toEqual([
      expect.objectContaining({
        endpoint: 'acme/known',
        provider: ModelProvider.OPENROUTER,
        reviewStatus: 'pending',
        version: stored?.pendingProviderContractVersion,
      }),
    ]);
    expect(h.contracts[0]?.pricing).toMatchObject({
      inputUsdPerMillion: 2,
      outputUsdPerMillion: 4,
      sourceUrl: 'https://openrouter.ai/acme/known',
    });
    expect(h.observations).toHaveLength(1);
    expect(summary.report.priceChanges).toEqual([
      expect.objectContaining({
        changes: [
          expect.objectContaining({
            component: 'input',
            newPriceUsd: 0.000002,
            oldPriceUsd: 0.000001,
            unit: 'input-token',
          }),
        ],
        modelKey: 'acme/known',
      }),
    ]);
    expect(attentionOf(stored ?? {}, h.contracts)).toEqual([
      expect.objectContaining({
        code: 'price_change_pending',
        level: 'orange',
      }),
    ]);
  });

  it('reports one pending price once, not on every run', async () => {
    respondWith({ data: [listed('acme/known', '0.000002', '0.000004')] });
    const h = harness([row()]);
    await h.service.discoverOpenRouterModels();
    const writes = h.writes.length;

    respondWith({ data: [listed('acme/known', '0.000002', '0.000004')] });
    const summary = await h.service.discoverOpenRouterModels();

    expect(h.writes).toHaveLength(writes);
    expect(h.observations).toHaveLength(1);
    expect(summary.report.priceChanges).toEqual([]);
  });

  it('retries the price change after an observation fails', async () => {
    respondWith({ data: [listed('acme/known', '0.000002', '0.000004')] });
    const h = harness([row()]);
    vi.spyOn(h.prisma.modelPriceObservation, 'create').mockRejectedValueOnce(
      new Error('offline'),
    );
    await h.service.discoverOpenRouterModels();
    expect(h.rows[0]?.pendingProviderContractVersion).toBeNull();
    const retry = await h.service.discoverOpenRouterModels();
    expect(retry.report.priceChanges).toHaveLength(1);
    expect(h.observations).toHaveLength(1);
  });

  it('does not reopen a price already approved during the scan', async () => {
    respondWith({ data: [listed('acme/known', '0.000002', '0.000004')] });
    const h = harness([row()]);
    const snapshot = await h.prisma.model.findMany();
    vi.spyOn(h.prisma.model, 'findMany').mockResolvedValue(snapshot);
    Object.assign(h.rows[0] ?? {}, { inputCostPerMillionTokens: 2 });
    const summary = await h.service.discoverOpenRouterModels();

    expect(h.rows[0]?.pendingProviderContractVersion).toBeNull();
    expect(h.contracts).toEqual([]);
    expect(h.observations).toEqual([]);
    expect(summary.report.priceChanges).toEqual([]);
    expect(summary.errors).toBe(0);
  });

  it('keeps a newer pending rate when the scan read an older one', async () => {
    respondWith({ data: [listed('acme/known', '0.000002', '0.000004')] });
    const h = harness([row()]);
    await h.service.discoverOpenRouterModels();
    const snapshot = await h.prisma.model.findMany();
    vi.spyOn(h.prisma.model, 'findMany').mockResolvedValue(snapshot);
    Object.assign(h.rows[0] ?? {}, { pendingProviderContractVersion: 'newer' });
    respondWith({ data: [listed('acme/known', '0.000001', '0.000004')] });
    await h.service.discoverOpenRouterModels();
    expect(h.rows[0]?.pendingProviderContractVersion).toBe('newer');
  });

  it('drops the pending change when the price returns to the approved rate', async () => {
    respondWith({ data: [listed('acme/known', '0.000002', '0.000004')] });
    const h = harness([row()]);
    await h.service.discoverOpenRouterModels();

    respondWith({ data: [listed('acme/known', '0.000001', '0.000004')] });
    await h.service.discoverOpenRouterModels();

    expect(h.rows[0]).toMatchObject({
      pendingProviderContractVersion: null,
      providerSyncStatus: 'fresh',
    });
    expect(attentionOf(h.rows[0] ?? {}, h.contracts)).toEqual([]);
  });

  it('flags a model gone from the catalogue without retiring it', async () => {
    respondWith({ data: [listed('acme/other', '0.000001', '0.000004')] });
    const h = harness([row()]);

    const summary = await h.service.discoverOpenRouterModels();

    expect(h.rows[0]).toMatchObject({
      isActive: true,
      lifecycle: ModelLifecycle.AVAILABLE,
      providerSyncStatus: 'delisted',
    });
    expect(summary.report.delisted).toEqual([
      expect.objectContaining({ modelKey: 'acme/known' }),
    ]);
    expect(attentionOf(h.rows[0] ?? {}, h.contracts)).toEqual([
      expect.objectContaining({ code: 'provider_delisted', level: 'orange' }),
    ]);

    const second = await h.service.discoverOpenRouterModels();
    expect(second.report.delisted).toEqual([]);
  });

  it('clears the delisted flag when the model is listed again', async () => {
    respondWith({ data: [listed('acme/other', '0.000001', '0.000004')] });
    const h = harness([row()]);
    await h.service.discoverOpenRouterModels();

    respondWith({ data: [listed('acme/known', '0.000001', '0.000004')] });
    await h.service.discoverOpenRouterModels();

    expect(h.rows[0]).toMatchObject({
      providerSyncFailureCode: null,
      providerSyncStatus: 'fresh',
    });
  });

  it('delists nothing when the catalogue cannot be read', async () => {
    const h = harness([row()]);
    respondWith({}, 503);
    await h.service.discoverOpenRouterModels();
    respondWith({ data: [] });
    await h.service.discoverOpenRouterModels();

    expect(h.writes).toEqual([]);
  });

  it('skips retired rows and rows priced in credits per token', async () => {
    respondWith({ data: [listed('acme/known', '0.000009', '0.000009')] });
    const h = harness([
      row({ lifecycle: ModelLifecycle.RETIRED }),
      row({
        endpoint: 'acme/gone',
        id: 'model-2',
        key: 'acme/gone',
        lifecycle: ModelLifecycle.RETIRED,
      }),
      row({ id: 'model-3', pricingType: 'per-token' }),
    ]);

    const summary = await h.service.discoverOpenRouterModels();

    expect(h.writes).toEqual([]);
    expect(summary.report.priceChanges).toEqual([]);
    expect(summary.report.delisted).toEqual([]);
  });

  it('ignores a request-dependent price', async () => {
    respondWith({ data: [listed('acme/known', '-1', '-1')] });
    const h = harness([row()]);

    await h.service.discoverOpenRouterModels();

    expect(h.writes).toEqual([]);
  });
});
