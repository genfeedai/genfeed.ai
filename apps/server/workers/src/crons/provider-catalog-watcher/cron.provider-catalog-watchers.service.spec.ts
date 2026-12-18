import { ModelProvider } from '@genfeedai/contracts';
import { CronProviderCatalogWatchersService } from '@workers/crons/provider-catalog-watcher/cron.provider-catalog-watchers.service';
import { MAX_DRAFTS_PER_RUN } from '@workers/crons/provider-catalog-watcher/provider-catalog-scan';
import { afterEach, describe, expect, it, vi } from 'vitest';

interface FakeRow {
  endpoint: string;
  key: string;
  provider: string;
  [column: string]: unknown;
}

interface KnownRow {
  endpoint: string;
  key: string;
  [column: string]: unknown;
}

/** An in-memory registry: drafts and patches land in `rows`, so tests read what was stored. */
function deps(known: KnownRow[]) {
  const rows: FakeRow[] = [];
  const createDraftModel = async (input: {
    endpoint: string;
    provider: string;
  }) => {
    const row: FakeRow = {
      endpoint: input.endpoint,
      id: `id-${input.endpoint}`,
      key:
        input.provider === 'beatapi'
          ? `beatapi/${input.endpoint}`
          : input.endpoint,
      provider: input.provider,
    };
    rows.push(row);
    return row;
  };
  const patch = async (id: string, columns: Record<string, unknown>) => {
    Object.assign(rows.find((row) => row.id === id) ?? {}, columns);
  };
  const dispatch = async () => undefined;
  const modelsService = {
    patch,
    prisma: {
      platformSetting: { findFirst: async () => null },
      model: { findMany: async () => known },
    },
  };
  return { createDraftModel, dispatch, modelsService, rows };
}

function respondWith(payload: unknown, status = 200) {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response(JSON.stringify(payload), { status })),
  );
}

afterEach(() => vi.unstubAllGlobals());

describe('CronOpenRouterModelWatcherService', () => {
  const recent = Date.now() / 1000 - 86_400;
  const model = (id: string) => ({
    architecture: { output_modalities: ['text'] },
    created: recent,
    id,
    name: `Acme: ${id}`,
    pricing: { completion: '0.000004', prompt: '0.000001' },
  });

  function watcher(known: KnownRow[] = []) {
    const d = deps(known);
    const service = new CronProviderCatalogWatchersService(
      { error: () => undefined, log: () => undefined } as never,
      d.modelsService as never,
      { createDraftModel: d.createDraftModel } as never,
      { dispatch: d.dispatch } as never,
    );
    return { ...d, service };
  }

  it('drafts only the text models the registry lacks, with their token rates', async () => {
    respondWith({ data: [model('acme/new-1'), model('acme/known')] });
    const { rows, service } = watcher([
      {
        endpoint: 'acme/known',
        inputCostPerMillionTokens: 1,
        key: 'acme/known',
        outputCostPerMillionTokens: 4,
      },
    ]);

    const summary = await service.discoverOpenRouterModels();

    expect(rows).toEqual([
      expect.objectContaining({
        endpoint: 'acme/new-1',
        inputCostPerMillionTokens: 1,
        outputCostPerMillionTokens: 4,
        provider: ModelProvider.OPENROUTER,
      }),
    ]);
    expect(summary.draftsCreated).toBe(1);
    expect(summary.errors).toBe(0);
    expect(summary.report.newDrafts.map((draft) => draft.modelKey)).toEqual([
      'acme/new-1',
    ]);
  });

  it('caps one run so a first scan cannot flood the review queue', async () => {
    respondWith({
      data: Array.from({ length: MAX_DRAFTS_PER_RUN + 5 }, (_, i) =>
        model(`acme/m-${i}`),
      ),
    });
    const { rows, service } = watcher();

    await service.discoverOpenRouterModels();

    expect(rows).toHaveLength(MAX_DRAFTS_PER_RUN);
  });

  it('drafts nothing and says so when the list cannot be read', async () => {
    respondWith({}, 503);
    const { rows, service } = watcher();

    const summary = await service.discoverOpenRouterModels();

    expect(rows).toEqual([]);
    expect(summary.report.unreadable[0]?.code).toBe('catalog_unreadable');
  });
});

describe('BeatAPI watcher', () => {
  const model = (id: string, mediaType = 'video') => ({
    availability: 'available',
    id,
    media_type: mediaType,
    name: id,
  });

  it('drafts new video models as pending provider variants and skips known and image ones', async () => {
    respondWith({
      data: {
        data: [
          model('seedance-9'),
          model('seedance-2'),
          model('flux-3.1-image', 'image'),
        ],
      },
    });
    const d = deps([{ endpoint: 'seedance-2', key: 'beatapi/seedance-2' }]);
    const service = new CronProviderCatalogWatchersService(
      { error: () => undefined, log: () => undefined } as never,
      d.modelsService as never,
      { createDraftModel: d.createDraftModel } as never,
      { dispatch: d.dispatch } as never,
    );

    const summary = await service.discoverBeatApiModels();

    expect(d.rows).toEqual([
      expect.objectContaining({
        endpoint: 'seedance-9',
        isProviderVariant: true,
        key: 'beatapi/seedance-9',
        provider: 'beatapi',
      }),
    ]);
    expect(summary.report.newDrafts.map((draft) => draft.modelKey)).toEqual([
      'beatapi/seedance-9',
    ]);
  });
});
