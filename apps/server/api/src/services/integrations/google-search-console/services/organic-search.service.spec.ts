import { OrganicSearchService } from './organic-search.service';

vi.mock('@libs/utils/encryption/encryption.util', () => ({
  EncryptionUtil: { decrypt: (value: string) => value },
}));
const scope = { brandId: 'brand', organizationId: 'org', userId: 'owner' };
const siteUrl = 'sc-domain:example.com';
const account = {
  ...scope,
  id: 'credential',
  externalId: siteUrl,
  accessToken: 'token',
  connectedAt: new Date('2026-01-01'),
};
function fixture() {
  const cache = new Map<string, unknown>();
  const service = new OrganicSearchService(
    {
      find: async (input: typeof scope) =>
        input.userId === scope.userId &&
        input.brandId === scope.brandId &&
        input.organizationId === scope.organizationId
          ? [account]
          : [],
      findOneSelect: async () => account,
    } as never,
    {
      getSearchAnalytics: async (
        _token: string,
        params: { siteUrl: string; dimensions: string[] },
      ) => {
        if (params.siteUrl !== siteUrl) throw new Error('Unbound property');
        return {
          rows:
            params.dimensions[0] === 'date'
              ? [
                  {
                    keys: ['2026-06-02'],
                    impressions: 100,
                    clicks: 7,
                    position: 4,
                  },
                ]
              : [],
        };
      },
      sitemaps: async () => [],
    } as never,
    {
      get: async (key: string) => cache.get(key),
      set: async (key: string, value: unknown) => cache.set(key, value),
    } as never,
  );
  return service;
}
describe('Organic search reports', () => {
  it('keeps cached search results behind the live brand and owner binding', async () => {
    const service = fixture();
    expect((await service.read(scope)).report?.current.clicks).toBe(7);
    for (const change of [
      { brandId: 'other' },
      { userId: 'other' },
      { organizationId: 'other' },
    ]) {
      expect(await service.read({ ...scope, ...change })).toEqual({
        properties: [],
      });
    }
    await expect(
      service.read({ ...scope, siteUrl: 'sc-domain:other.com' }),
    ).rejects.toThrow('connected');
  });
  it('reuses the weekly snapshot across daily runs and replaces it after seven days', async () => {
    const service = fixture();
    for (const date of ['2026-06-10', '2026-06-11', '2026-06-17']) {
      const now = new Date(date);
      await service.review(scope, now);
      const result = await service.read(scope, now);
      expect(result.weeklyReview?.endDate).toBe(
        date === '2026-06-17' ? '2026-06-14' : '2026-06-07',
      );
    }
  });
});
