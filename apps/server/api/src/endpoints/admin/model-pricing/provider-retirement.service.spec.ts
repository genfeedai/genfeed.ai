import { ProviderRetirementService } from '@api/endpoints/admin/model-pricing/provider-retirement.service';
import { ModelLifecycle } from '@genfeedai/contracts';
import { describe, expect, it } from 'vitest';

interface Row {
  category: string;
  id: string;
  isActive: boolean;
  isDefault: boolean;
  key: string;
  lifecycle: string;
  organizationId: string | null;
  provider: string;
}

/** An in-memory registry with the routing settings, read and written as Prisma would. */
function registry(rows: Row[]) {
  const settings = new Map<
    string,
    { isActive: boolean; retiredAt: Date | null }
  >();
  const matches = (row: Row, where: Record<string, unknown>) =>
    row.organizationId === null &&
    row.provider === where.provider &&
    row.lifecycle !== ModelLifecycle.RETIRED &&
    (!where.id || (where.id as { in: string[] }).in.includes(row.id));
  const tx = {
    model: {
      findMany: async ({ where }: { where: Record<string, unknown> }) =>
        rows
          .filter((row) => matches(row, where))
          .map(({ category, id, isDefault, key }) => ({
            category,
            id,
            isDefault,
            key,
          })),
      updateMany: async ({
        data,
        where,
      }: {
        data: Partial<Row>;
        where: Record<string, unknown>;
      }) => {
        for (const row of rows.filter((item) => matches(item, where)))
          Object.assign(row, data);
      },
    },
    providerRoutingSetting: {
      findUnique: async ({ where }: { where: { provider: string } }) =>
        settings.get(where.provider) ?? null,
      upsert: async ({
        create,
        update,
        where,
      }: {
        create: { isActive: boolean; retiredAt: Date | null };
        update: { isActive: boolean; retiredAt: Date | null };
        where: { provider: string };
      }) => {
        settings.set(where.provider, {
          ...(settings.get(where.provider) ?? create),
          ...update,
        });
      },
    },
  };
  const prisma = {
    ...tx,
    $transaction: async (run: (client: typeof tx) => unknown) => run(tx),
  };
  return { prisma, rows, settings };
}

const row = (overrides: Partial<Row>): Row => ({
  category: 'video',
  id: 'id',
  isActive: true,
  isDefault: false,
  key: 'key',
  lifecycle: ModelLifecycle.AVAILABLE,
  organizationId: null,
  provider: 'voyager',
  ...overrides,
});

describe('ProviderRetirementService', () => {
  it('lists what a retirement would change without changing it', async () => {
    const { prisma, rows, settings } = registry([
      row({ id: 'a', isDefault: true, key: 'voyager/a' }),
      row({ category: 'image', id: 'b', key: 'voyager/b' }),
      row({ id: 'c', key: 'fal/c', provider: 'fal' }),
    ]);
    const service = new ProviderRetirementService(prisma as never);

    const result = await service.retire('voyager', true);

    expect(result.models.map((model) => model.key)).toEqual([
      'voyager/a',
      'voyager/b',
    ]);
    expect(result.categoriesLosingDefault).toEqual(['video']);
    expect(rows.every((item) => item.isActive)).toBe(true);
    expect(settings.size).toBe(0);
  });

  it('retires the provider and its platform models, leaving other providers and org rows', async () => {
    const { prisma, rows, settings } = registry([
      row({ id: 'a', isDefault: true, key: 'voyager/a' }),
      row({ id: 'org', key: 'voyager/org', organizationId: 'org-1' }),
      row({ id: 'c', key: 'fal/c', provider: 'fal' }),
    ]);
    const service = new ProviderRetirementService(prisma as never);

    await service.retire('voyager', false);

    expect(rows.find((item) => item.id === 'a')).toMatchObject({
      isActive: false,
      isDefault: false,
      lifecycle: ModelLifecycle.RETIRED,
    });
    expect(rows.find((item) => item.id === 'org')?.isActive).toBe(true);
    expect(rows.find((item) => item.id === 'c')?.isActive).toBe(true);
    expect(settings.get('voyager')?.isActive).toBe(false);
    await expect(service.isRetired('voyager')).resolves.toBe(true);

    await service.restore('voyager');
    await expect(service.isRetired('voyager')).resolves.toBe(false);
    expect(rows.find((item) => item.id === 'a')?.lifecycle).toBe(
      ModelLifecycle.RETIRED,
    );
  });

  it('refuses a provider Genfeed does not know', async () => {
    const service = new ProviderRetirementService(registry([]).prisma as never);

    await expect(service.retire('acme', true)).rejects.toThrow('acme');
  });
});
