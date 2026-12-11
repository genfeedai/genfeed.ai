import { SuperAdminGuard } from '@api/common/guards/super-admin.guard';
import { IpWhitelistGuard } from '@api/endpoints/admin/guards/ip-whitelist.guard';
import { AdminModelPricingController } from '@api/endpoints/admin/model-pricing/model-pricing.controller';
import type { AdminModelPricingService } from '@api/endpoints/admin/model-pricing/model-pricing.service';
import type { ProviderPriceSyncService } from '@api/endpoints/admin/model-pricing/provider-price-sync.service';
import type { ProviderRetirementService } from '@api/endpoints/admin/model-pricing/provider-retirement.service';
import { RolesGuard } from '@api/helpers/guards/roles/roles.guard';
import { ModelSerializer } from '@genfeedai/serializers';
import type { Request } from 'express';
import { describe, expect, it } from 'vitest';

interface FixResult {
  approved: { id: string; key: string }[];
  changed: unknown[];
  syncQueued: { id: string; key: string; provider: string }[];
  unresolved: { id: string; key: string; reason: string }[];
}

/**
 * The pricing store and the provider price-import queue. Approvals, fix
 * requests, report reads and queued imports are recorded as they happen.
 */
function setup(fix: Partial<FixResult> = {}, retiredProviders: string[] = []) {
  const approvals: { modelId: string; operator: string; version: string }[] =
    [];
  const fixRequests: { modelIds?: string[]; operator: string }[] = [];
  const usageRequests: number[] = [];
  const reportSources: string[] = [];
  const queuedImports: string[][] = [];
  const queuedFetches: unknown[] = [];
  const pricing = {
    approveRates: async (
      modelId: string,
      operator: string,
      version: string,
    ) => {
      approvals.push({ modelId, operator, version });
      return {};
    },
    fixPricing: async (operator: string, modelIds?: string[]) => {
      fixRequests.push({ modelIds, operator });
      return {
        approved: [],
        changed: [],
        syncQueued: [],
        unresolved: [],
        ...fix,
      };
    },
    getUsage: async (days: number) => {
      usageRequests.push(days);
      return { periodDays: days, rows: [] };
    },
    getReport: async (source: string) => {
      reportSources.push(source);
      return {
        id: 'model-pricing',
        isConversionPolicyConfigured: approvals.length > 0,
        marginMultiplierGeneration: approvals.length > 0 ? 3.33 : null,
        retrievedAt: '2026-10-05T00:00:00Z',
        rows: [],
        source,
      };
    },
  };
  const priceSync = {
    enqueueModelFetch: async (data: unknown) => {
      queuedFetches.push(data);
      return { jobId: 'job-fetch' };
    },
    enqueue: async (providers: string[]) => {
      queuedImports.push(providers);
      return providers.map((provider) => ({
        jobId: `job-${provider}`,
        provider,
      }));
    },
  };
  const retirements: { isDryRun: boolean; provider: string }[] = [];
  const retirement = {
    isRetired: async (provider: string) => retiredProviders.includes(provider),
    restore: async (provider: string) => ({ provider }),
    retire: async (provider: string, isDryRun: boolean) => {
      retirements.push({ isDryRun, provider });
      return { isDryRun, models: [], provider };
    },
  };
  const controller = new AdminModelPricingController(
    pricing as unknown as AdminModelPricingService,
    priceSync as unknown as ProviderPriceSyncService,
    retirement as unknown as ProviderRetirementService,
  );
  return {
    approvals,
    controller,
    fixRequests,
    queuedFetches,
    queuedImports,
    reportSources,
    retirements,
    usageRequests,
  };
}

const operatorRequest = (originalUrl: string) =>
  ({
    context: { userId: 'operator-1' },
    get: () => 'api.example',
    originalUrl,
    protocol: 'https',
  }) as unknown as Request;

const anonymousRequest = { context: {} } as unknown as Request;

describe('private operator pricing boundary', () => {
  it('requires platform admin and IP allowlist guards', () => {
    expect(
      Reflect.getMetadata('__guards__', AdminModelPricingController),
    ).toEqual([IpWhitelistGuard, SuperAdminGuard, RolesGuard]);
  });

  it('serializes source and snapshot metadata without widening the ordinary model serializer', async () => {
    const { controller, reportSources } = setup();

    const response = await controller.getReport(
      operatorRequest('/v1/admin/model-pricing'),
    );

    expect(response).toMatchObject({
      data: { attributes: { marginMultiplierGeneration: null, rows: [] } },
    });
    expect(reportSources).toEqual([
      'https://api.example/v1/admin/model-pricing',
    ]);
    const ordinary = ModelSerializer.serialize({
      config: { secret: 'must-not-escape' },
      id: 'ordinary',
      providerCostUsd: 0.2,
    });
    expect(JSON.stringify(ordinary)).not.toContain('providerCostUsd');
    expect(JSON.stringify(ordinary)).not.toContain('must-not-escape');
  });

  describe('usage', () => {
    it('reads 30 days by default and the days the operator asks for', async () => {
      const { controller, usageRequests } = setup();

      expect(await controller.getUsage({})).toEqual({
        periodDays: 30,
        rows: [],
      });
      await controller.getUsage({ days: '90' });

      expect(usageRequests).toEqual([30, 90]);
    });

    it.each([{ days: '0' }, { days: '366' }, { days: 'abc' }, { other: '1' }])(
      'refuses the query %j',
      async (query) => {
        const { controller, usageRequests } = setup();

        await expect(controller.getUsage(query)).rejects.toThrow(
          'days must be a whole number from 1 to 365',
        );
        expect(usageRequests).toEqual([]);
      },
    );
  });

  it('approves pending rates as the authenticated operator and returns the refreshed report', async () => {
    const { approvals, controller, reportSources } = setup();

    const response = await controller.approveRates(
      operatorRequest('/v1/admin/model-pricing/model-1/approve-rates'),
      'model-1',
      { expectedPendingVersion: 'rates-v2' },
    );

    expect(approvals).toEqual([
      { modelId: 'model-1', operator: 'operator-1', version: 'rates-v2' },
    ]);
    expect(reportSources).toEqual([
      'https://api.example/v1/admin/model-pricing',
    ]);
    expect(response).toMatchObject({
      data: { attributes: { marginMultiplierGeneration: 3.33, rows: [] } },
    });
  });

  it('refuses an approval without an authenticated operator', async () => {
    const { approvals, controller } = setup();

    await expect(
      controller.approveRates(anonymousRequest, 'model-1', {
        expectedPendingVersion: 'rates-v2',
      }),
    ).rejects.toThrow();
    expect(approvals).toEqual([]);
  });

  it('requires the pending version the operator reviewed', async () => {
    const { approvals, controller } = setup();

    await expect(
      controller.approveRates(
        operatorRequest('/v1/admin/model-pricing/model-1/approve-rates'),
        'model-1',
        {},
      ),
    ).rejects.toThrow('expectedPendingVersion');
    expect(approvals).toEqual([]);
  });

  describe('sync', () => {
    it('queues every provider by default', async () => {
      const { controller, queuedImports } = setup();

      const response = await controller.sync(undefined);

      expect(queuedImports).toEqual([['fal', 'higgsfield', 'replicate']]);
      expect(response).toEqual({
        queued: [
          { jobId: 'job-fal', provider: 'fal' },
          { jobId: 'job-higgsfield', provider: 'higgsfield' },
          { jobId: 'job-replicate', provider: 'replicate' },
        ],
      });
    });

    it('queues a single named provider', async () => {
      const { controller, queuedImports } = setup();

      await controller.sync({ provider: 'replicate' });

      expect(queuedImports).toEqual([['replicate']]);
    });

    it('rejects an unknown provider without queueing', async () => {
      const { controller, queuedImports } = setup();

      await expect(controller.sync({ provider: 'openai' })).rejects.toThrow(
        'provider must be one of',
      );
      expect(queuedImports).toEqual([]);
    });
  });

  describe('fetch', () => {
    it('queues Fetch now for one provider endpoint', async () => {
      const { controller, queuedFetches } = setup();

      const response = await controller.fetchModel({
        category: 'video',
        endpoint: 'acme/brand-new-video',
        provider: 'replicate',
      });

      expect(response).toEqual({ jobId: 'job-fetch' });
      expect(queuedFetches).toEqual([
        {
          category: 'video',
          endpoint: 'acme/brand-new-video',
          provider: 'replicate',
        },
      ]);
    });

    it.each([
      { category: 'video', endpoint: 'no-owner', provider: 'replicate' },
      { category: 'video', endpoint: 'acme/x', provider: 'voyager' },
      { category: 'not-a-category', endpoint: 'acme/x', provider: 'fal' },
      { category: 'video', endpoint: '../../etc', provider: 'fal' },
      { category: 'video', endpoint: 'acme/../etc', provider: 'fal' },
    ])('rejects %o without queueing', async (body) => {
      const { controller, queuedFetches } = setup();

      await expect(controller.fetchModel(body)).rejects.toThrow(
        'endpoint (owner/name) and category are required',
      );
      expect(queuedFetches).toEqual([]);
    });
  });

  describe('providers', () => {
    it('refuses Fetch now for a retired provider', async () => {
      const { controller, queuedFetches } = setup({}, ['replicate']);

      await expect(
        controller.fetchModel({
          category: 'video',
          endpoint: 'acme/new-video',
          provider: 'replicate',
        }),
      ).rejects.toThrow('replicate is retired');
      expect(queuedFetches).toEqual([]);
    });

    it('retires a provider only with an explicit dry-run choice', async () => {
      const { controller, retirements } = setup();

      await expect(
        controller.retireProvider('voyager', { isDryRun: true }),
      ).resolves.toEqual({ isDryRun: true, models: [], provider: 'voyager' });
      await expect(controller.retireProvider('voyager', {})).rejects.toThrow(
        'isDryRun',
      );
      await expect(
        controller.retireProvider('Voyager!', { isDryRun: false }),
      ).rejects.toThrow('isDryRun');
      expect(retirements).toEqual([{ isDryRun: true, provider: 'voyager' }]);
    });
  });

  describe('fix', () => {
    const request = operatorRequest('/v1/admin/model-pricing/fix');

    it('fixes the named models as the authenticated operator', async () => {
      const { controller, fixRequests } = setup({
        approved: [{ id: 'model-1', key: 'fal/one' }],
      });

      const response = await controller.fix(request, {
        modelIds: ['model-1'],
      });

      expect(fixRequests).toEqual([
        { modelIds: ['model-1'], operator: 'operator-1' },
      ]);
      expect(response).toMatchObject({
        approved: [{ id: 'model-1', key: 'fal/one' }],
      });
    });

    it('fixes every model that needs it when none are named', async () => {
      const { controller, fixRequests } = setup();

      await controller.fix(request, undefined);

      expect(fixRequests).toEqual([
        { modelIds: undefined, operator: 'operator-1' },
      ]);
    });

    it('queues one provider price import per provider that has models without rates', async () => {
      const { controller, queuedImports } = setup({
        syncQueued: [
          { id: 'a', key: 'fal/a', provider: 'fal' },
          { id: 'b', key: 'fal/b', provider: 'fal' },
          { id: 'c', key: 'replicate/c', provider: 'replicate' },
        ],
      });

      await controller.fix(request, {});

      expect(queuedImports).toEqual([['fal', 'replicate']]);
    });

    it('does not queue an import when every model was fixed or needs a hand-set price', async () => {
      const { controller, queuedImports } = setup({
        unresolved: [{ id: 'a', key: 'x/a', reason: 'No price' }],
      });

      await controller.fix(request, {});

      expect(queuedImports).toEqual([]);
    });

    it('refuses without an authenticated operator', async () => {
      const { controller, fixRequests } = setup();

      await expect(controller.fix(anonymousRequest, {})).rejects.toThrow();
      expect(fixRequests).toEqual([]);
    });

    it('rejects a malformed model list', async () => {
      const { controller, fixRequests } = setup();

      await expect(
        controller.fix(request, { modelIds: 'model-1' }),
      ).rejects.toThrow('modelIds');
      expect(fixRequests).toEqual([]);
    });
  });
});
