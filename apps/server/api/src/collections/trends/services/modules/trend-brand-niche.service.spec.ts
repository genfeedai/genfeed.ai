import { TrendBrandNicheService } from '@api/collections/trends/services/modules/trend-brand-niche.service';

function serviceWith(options: {
  brand?: Record<string, unknown> | null;
  brands?: Array<Record<string, unknown>>;
  preferences?: Record<string, unknown> | null;
}) {
  const findOne = vi.fn().mockResolvedValue(options.brand ?? null);
  const find = vi.fn().mockResolvedValue(options.brands ?? []);
  const getPreferences = vi.fn().mockResolvedValue(options.preferences ?? null);
  const service = new TrendBrandNicheService(
    { find, findOne } as never,
    { getPreferences } as never,
  );
  return { find, findOne, getPreferences, service };
}

const BRAND = { description: null, id: 'brand-1', label: 'Genfeed' };

describe('TrendBrandNicheService', () => {
  it('reads the niche terms from the brand preferences, the way the Trends page does', async () => {
    const { findOne, getPreferences, service } = serviceWith({
      brand: BRAND,
      preferences: {
        categories: ['marketing'],
        hashtags: ['#aivideo'],
        keywords: ['ai video'],
      },
    });

    await expect(service.read('org-1', 'brand-1')).resolves.toEqual({
      brand: { id: 'brand-1', label: 'Genfeed' },
      matchTerms: ['ai video', 'aivideo', 'marketing'],
      terms: ['ai video', 'aivideo', 'marketing'],
    });
    expect(findOne).toHaveBeenCalledWith({
      id: 'brand-1',
      isDeleted: false,
      organizationId: 'org-1',
    });
    expect(getPreferences).toHaveBeenCalledWith('org-1', 'brand-1');
  });

  it('searches a description as one phrase but matches on its single words', async () => {
    const { service } = serviceWith({
      brand: { ...BRAND, description: 'AI video tools for marketing teams' },
    });

    await expect(service.read('org-1', 'brand-1')).resolves.toMatchObject({
      terms: ['ai video tools marketing'],
    });
    const matchTerms = await service.matchTerms('org-1', 'brand-1');
    expect(matchTerms).toContain('marketing');
    expect(matchTerms).not.toContain('ai video tools marketing');
  });

  it('has no terms for a brand with no niche, and no read for a missing brand', async () => {
    await expect(
      serviceWith({ brand: BRAND }).service.matchTerms('org-1', 'brand-1'),
    ).resolves.toEqual([]);

    const missing = serviceWith({ brand: null }).service;
    await expect(missing.read('org-1', 'brand-1')).resolves.toBeNull();
    await expect(missing.matchTerms('org-1', 'brand-1')).resolves.toEqual([]);
  });

  it("lists the organization's brands by id and label", async () => {
    const { find, service } = serviceWith({
      brands: [
        { id: 'brand-1', label: 'Acme' },
        { id: 'brand-2', label: '' },
      ],
    });

    await expect(service.listChoices('org-1')).resolves.toEqual([
      { id: 'brand-1', label: 'Acme' },
      { id: 'brand-2', label: 'brand-2' },
    ]);
    expect(find).toHaveBeenCalledWith({
      isDeleted: false,
      organizationId: 'org-1',
    });
  });
});
