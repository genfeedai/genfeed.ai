import { CredentialRefreshRejectedException } from '@api/collections/credentials/credential-refresh-rejected.exception';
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
function fixture(aiFails = false, historyDays = 0, refreshError?: Error) {
  const stored = new Map<string, Record<string, unknown>>();
  for (let offset = 0; offset < historyDays; offset++) {
    const day = new Date(Date.UTC(2025, 0, 1 + offset))
      .toISOString()
      .slice(0, 10);
    for (const generativeAi of [false, true])
      stored.set(JSON.stringify([day, generativeAi]), { day, generativeAi });
  }
  const cache = new Map<string, unknown>();
  const service = new OrganicSearchService(
    {
      find: async (input: typeof scope) =>
        input.userId === scope.userId &&
        input.brandId === scope.brandId &&
        input.organizationId === scope.organizationId
          ? [
              refreshError
                ? { ...account, accessTokenExpiry: new Date(0) }
                : account,
            ]
          : [],
      findOneSelect: async () => account,
    } as never,
    {
      getSearchAnalytics: async (
        _token: string,
        params: {
          siteUrl: string;
          dimensions: string[];
          scope?: string;
          startDate: string;
        },
      ) => {
        if (params.siteUrl !== siteUrl) throw new Error('Unbound property');
        if (params.scope && aiFails) throw new Error('AI unavailable');
        return {
          rows:
            params.dimensions[0] === 'date'
              ? [
                  {
                    date: '2026-06-02',
                    keys: ['2026-06-02'],
                    impressions: 100,
                    clicks: params.scope ? 2 : 7,
                    position: 4,
                  },
                  ...(params.startDate <= '2025-04-01'
                    ? [
                        {
                          date: '2025-04-01',
                          clicks: 1,
                          impressions: 10,
                          position: 5,
                        },
                      ]
                    : []),
                ]
              : [],
        };
      },
      sitemaps: async () => [],
      refreshToken: async () => {
        throw refreshError;
      },
    } as never,
    {
      get: async (key: string) => cache.get(key),
      set: async (key: string, value: unknown) => cache.set(key, value),
    } as never,
    {
      searchDailyMetric: {
        createMany: async ({
          data,
          skipDuplicates,
        }: {
          data: Record<string, unknown>[];
          skipDuplicates: boolean;
        }) => {
          for (const row of data) {
            const key = JSON.stringify([row.day, row.generativeAi]);
            if (!skipDuplicates && stored.has(key))
              throw new Error('Duplicate');
            stored.set(key, row);
          }
        },
        findMany: async ({
          where,
          take,
          cursor,
          skip = 0,
        }: {
          where: Record<string, unknown>;
          take: number;
          cursor?: Record<string, { day: string; generativeAi: boolean }>;
          skip?: number;
        }) => {
          expect(where).toEqual({
            ...scope,
            siteUrl,
            credentialId: account.id,
          });
          const anchor = cursor && Object.values(cursor)[0];
          const rows = [...stored.values()];
          const start = anchor
            ? rows.findIndex(
                (row) =>
                  row.day === anchor.day &&
                  row.generativeAi === anchor.generativeAi,
              ) + skip
            : 0;
          return rows.slice(start, start + take);
        },
      },
    } as never,
  );
  return service;
}
describe('Organic search reports', () => {
  it('lists only the owner’s connected properties without fetching a report', async () => {
    const service = fixture();
    expect(await service.read({ ...scope, propertiesOnly: true })).toEqual({
      properties: [siteUrl],
    });
    expect(
      await service.read({ ...scope, propertiesOnly: true, brandId: 'other' }),
    ).toEqual({ properties: [] });
  });
  it('asks for a reconnect, not a sign-in, when the grant was revoked', async () => {
    const service = fixture(
      false,
      0,
      new CredentialRefreshRejectedException('Reconnect Search Console.'),
    );
    await expect(service.read(scope)).rejects.toMatchObject({ status: 400 });
  });
  it('exports both daily scopes across batch boundaries without gaps or duplicates', async () => {
    const { archive } = await fixture(false, 505).read({
      ...scope,
      archive: true,
    });
    expect(archive).toHaveLength(1010);
    expect(
      new Set(
        archive?.map((row) => JSON.stringify([row.day, row.generativeAi])),
      ).size,
    ).toBe(1010);
  });
  it('keeps cached search results behind the live brand and owner binding', async () => {
    const service = fixture();
    expect(
      (await service.read(scope, new Date('2026-06-10'))).report?.current
        .clicks,
    ).toBe(7);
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
  it('backfills daily totals once per scope without mixing AI with organic traffic', async () => {
    const service = fixture();
    const now = new Date('2026-06-10');
    await service.review(scope, now);
    await service.review(scope, now);
    const { report } = await service.read(scope, now);
    expect(report?.current.clicks).toBe(7);
    expect(report?.generativeAi).toEqual({
      current: { clicks: 2, impressions: 100, ctr: 0.02 },
      previous: null,
    });
    const { archive } = await service.read({ ...scope, archive: true });
    expect(archive).toHaveLength(4);
    expect(archive).toContainEqual(
      expect.objectContaining({
        day: '2025-04-01',
        generativeAi: true,
        position: null,
      }),
    );
    expect(
      await service.read({ ...scope, archive: true, userId: 'other' }),
    ).toEqual({ properties: [] });
  });
  it('preserves the organic report and archive during an AI outage', async () => {
    const service = fixture(true);
    const now = new Date('2026-06-10');
    await service.review(scope, now);
    expect((await service.read(scope, now)).report).toMatchObject({
      generativeAi: null,
      current: { clicks: 7 },
    });
    expect(
      (await service.read({ ...scope, archive: true })).archive,
    ).toHaveLength(2);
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
