import { OutlierBrandNicheService } from '@api/collections/outlier-library/services/outlier-brand-niche.service';
import { describe, expect, it, vi } from 'vitest';

function serviceWith(configs: unknown[]) {
  const findMany = vi
    .fn()
    .mockResolvedValue(configs.map((config) => ({ config })));
  return {
    findMany,
    service: new OutlierBrandNicheService({
      trendPreferences: { findMany },
    } as never),
  };
}

describe('OutlierBrandNicheService', () => {
  it('names each niche once, from the keywords, hashtags and categories of the preferences', async () => {
    const { service } = serviceWith([
      { keywords: ['home workout'] },
      { hashtags: ['#fitness'], keywords: [] },
      { categories: ['artificial intelligence'] },
    ]);

    expect(await service.listNiches()).toEqual(['ai', 'fitness']);
  });

  it('gives no niche for terms that name none, and survives a preference of any shape', async () => {
    const { service } = serviceWith([
      null,
      'fitness',
      { keywords: 'fitness' },
      { keywords: [42, null] },
      { keywords: ['quarterly widgets'] },
    ]);

    expect(await service.listNiches()).toEqual([]);
  });

  it('reads the preferences alone, never of a deleted brand or organization', async () => {
    const { findMany, service } = serviceWith([]);

    await service.listNiches();

    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        select: { config: true },
        take: expect.any(Number),
        where: {
          isDeleted: false,
          OR: [{ brandId: null }, { brand: { is: { isDeleted: false } } }],
          organization: { is: { isDeleted: false } },
        },
      }),
    );
  });
});
