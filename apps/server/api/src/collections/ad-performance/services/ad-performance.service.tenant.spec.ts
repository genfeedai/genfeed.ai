import { AdPerformanceService } from '@api/collections/ad-performance/services/ad-performance.service';
import type { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import {
  createInMemoryPrisma,
  createInMemoryTables,
  type Row,
} from '@api/shared/testing/in-memory-tables';
import { AdsPlatform } from '@genfeedai/contracts/interfaces';
import { asPrismaService } from '@libs/prisma/prisma.mock';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.unmock('@genfeedai/prisma');

/** The in-memory tables know JSON text search as `contains`. */
const asContains = (value: unknown): unknown => {
  if (Array.isArray(value)) return value.map(asContains);
  if (typeof value !== 'object' || value === null || value instanceof Date)
    return value;
  return Object.fromEntries(
    Object.entries(value).map(([key, part]) => [
      key === 'string_contains' ? 'contains' : key,
      asContains(part),
    ]),
  );
};

/** The service on in-memory ad rows and watched advertisers. */
function createWorld() {
  const tables = createInMemoryTables({
    unique: { adPerformance: ['organizationId', 'identityKey'] },
  });
  const world = {
    /** Runs before each query, as `adPerformance.upsert`; throw to fail it. */
    onQuery: (_statement: string): void => {},
  };
  /** The options of each transaction, oldest first. */
  const transactions: unknown[] = [];
  const client = createInMemoryPrisma(tables, {
    onQuery: (statement) => world.onQuery(statement),
  }) as PrismaService;
  const prisma = asPrismaService({
    $transaction: (
      work: Parameters<PrismaService['$transaction']>[0],
      options?: unknown,
    ) => {
      transactions.push(options);
      return client.$transaction(work as never);
    },
    adPerformance: {
      ...client.adPerformance,
      findFirst: client.adPerformance.findFirst,
      findMany: (args: unknown) =>
        client.adPerformance.findMany(asContains(args) as never),
      update: client.adPerformance.update,
      updateMany: client.adPerformance.updateMany,
      upsert: client.adPerformance.upsert,
    },
    adWatchedAdvertiser: client.adWatchedAdvertiser,
  });

  let seeded = 0;
  return {
    rows: () => tables.table('adPerformance'),
    seed: (columns: Row = {}) => {
      seeded += 1;
      return tables.insert('adPerformance', {
        adPlatform: 'meta',
        brandId: null,
        data: {},
        id: `ad-${String(seeded).padStart(4, '0')}`,
        organizationId: 'org-1',
        performanceScore: 50,
        researchFreshnessState: null,
        researchSource: null,
        scope: 'public',
        ...columns,
      });
    },
    service: new AdPerformanceService(prisma),
    tables,
    transactions,
    world,
  };
}

const ids = (records: Array<{ id?: unknown }>) =>
  records.map((record) => record.id);

/** A row of the Meta research this brand saved from Discovery. */
const SAVED = {
  brandId: 'brand-1',
  externalAccountId: 'account',
  researchSnapshotKey: 'discovery:meta',
  researchSource: 'meta_ads_library',
  scope: 'organization',
};
const creative = (extra: Row = {}) => ({
  discoveryQuery: 'Coffee beans',
  imageUrls: ['https://example.com/a'],
  targetingCountries: ['FR'],
  ...extra,
});
const query = {
  brandId: 'brand-1',
  keyword: 'coffee',
  limit: 24,
  mediaType: 'visual' as const,
  normalizedCountries: ['FR'],
  organizationId: 'org-1',
  platform: AdsPlatform.META as const,
};

/** A research row of the organization, as Discover may show it. */
const RESEARCH = {
  researchFreshnessState: 'fresh',
  researchSource: 'x_ads_repository',
  scope: 'organization',
};

const OBSERVED = new Date('2026-08-23T10:00:00.000Z');
const WATCH_KEY = 'watch-1';
const record = (externalAdId: string, extra: Row = {}) => ({
  adPlatform: 'x',
  externalAdId,
  granularity: 'ad',
  organizationId: 'org-1',
  researchFreshnessState: 'fresh',
  researchObservedAt: OBSERVED,
  researchSnapshotId: 'snapshot-1',
  researchSnapshotKey: WATCH_KEY,
  researchSource: 'x_ads_repository',
  ...extra,
});
const snapshot = (records: Array<Record<string, unknown>>) => ({
  expectedBrandId: null,
  observedAt: OBSERVED,
  organizationId: 'org-1',
  records,
  researchSource: 'x_ads_repository',
  snapshotId: 'snapshot-1',
  snapshotKey: WATCH_KEY,
});

describe('AdPerformanceService', () => {
  let h: ReturnType<typeof createWorld>;

  beforeEach(() => {
    h = createWorld();
  });

  describe('saved Discovery sources', () => {
    const saved = (columns: Row = {}, data: Row = {}) =>
      h.seed({
        ...SAVED,
        externalAdId: `ext-${h.rows().length}`,
        data: creative(data),
        ...columns,
      });

    it('reads only what this brand saved from this platform', async () => {
      const own = saved();
      for (const other of [
        { organizationId: 'org-2' },
        { brandId: 'brand-2' },
        { brandId: null },
        { isDeleted: true },
        { scope: 'public' },
        { researchSource: 'tiktok_creative_center' },
        { researchSnapshotKey: 'watch-1' },
        { adPlatform: 'tiktok' },
      ])
        saved(other);
      const before = structuredClone(h.rows());

      expect(ids(await h.service.findSavedDiscoverySources(query))).toEqual([
        own.id,
      ]);
      expect(h.rows()).toEqual(before);
    });

    it('matches the keyword in any case and only the asked countries', async () => {
      const match = saved();
      const headline = saved(
        { headlineText: 'Best COFFEE' },
        { discoveryQuery: 'x' },
      );
      saved({}, { discoveryQuery: 'tea' });
      saved({}, { targetingCountries: ['DE'] });

      expect(ids(await h.service.findSavedDiscoverySources(query))).toEqual([
        match.id,
        headline.id,
      ]);
    });

    it.each([
      { ...query, brandId: '' },
      { ...query, organizationId: '' },
    ])('reads nothing without both a brand and an organization', async (q) => {
      saved();

      expect(await h.service.findSavedDiscoverySources(q)).toEqual([]);
    });

    it('returns no more than the asked number', async () => {
      saved();
      saved();

      expect(
        await h.service.findSavedDiscoverySources({ ...query, limit: 1 }),
      ).toHaveLength(1);
    });

    it('looks no further than five pages of a hundred rows', async () => {
      for (let index = 0; index < 500; index++) saved({}, { imageUrls: [] });
      const beyond = saved();

      expect(await h.service.findSavedDiscoverySources(query)).toEqual([]);

      h.rows()[449].data = creative();
      expect(ids(await h.service.findSavedDiscoverySources(query))).toEqual([
        h.rows()[449].id,
      ]);
      expect(beyond.id).not.toBe(h.rows()[449].id);
    });

    it('drops unsafe and unfitting media and repeats, keeping the stored identity', async () => {
      saved(
        { externalAdId: 'video' },
        { creativeType: 'video', imageUrls: ['https://example.com/poster'] },
      );
      saved({ externalAdId: 'bad' }, { imageUrls: ['javascript:bad'] });
      const real = saved(
        { externalAdId: 'image' },
        {
          id: 'spoof',
          imageUrls: ['https://example.com/i', 'https://example.com/i'],
        },
      );
      saved({ externalAdId: 'image' });

      const result = await h.service.findSavedDiscoverySources({
        ...query,
        mediaType: 'image',
      });

      expect(ids(result)).toEqual([real.id]);
    });

    it('takes only ads whose landing page is exactly the searched Google domain', async () => {
      const [exact] = [
        'https://example.com/x',
        'https://example.com.evil/x',
        'https://sub.example.com',
        'https://user@example.com',
        'https://elsewhere.com',
      ].map((landingPageUrl) =>
        saved(
          {
            adPlatform: 'google-ads',
            externalAccountId: 'AR123',
            researchSnapshotKey: 'discovery:google',
            researchSource: 'google_ads_transparency_center',
          },
          { advertiserName: 'example.com', landingPageUrl },
        ),
      );

      const result = await h.service.findSavedDiscoverySources({
        ...query,
        keyword: 'example.com',
        platform: AdsPlatform.GOOGLE,
      });

      expect(ids(result)).toEqual([exact.id]);
    });

    it('prefers hinted rows, and searches the same brand when the hints give nothing', async () => {
      const hinted = saved({}, { discoveryQuery: 'tea' });
      const found = saved();
      const foreign = saved({ organizationId: 'org-2' });
      const search = (cachedSourceIds: string[]) =>
        h.service.findSavedDiscoverySources({ ...query, cachedSourceIds });

      expect(ids(await search([String(hinted.id)]))).toEqual([hinted.id]);
      expect(ids(await search([String(foreign.id), 'gone']))).toEqual([
        found.id,
      ]);
    });
  });

  describe('findTopPerformers', () => {
    it('filters by platform, industry and scope and orders by the metric', async () => {
      const low = h.seed({ industry: 'fitness', roas: 1 });
      const high = h.seed({ industry: 'fitness', roas: 3 });
      h.seed({ industry: 'fitness', roas: 2 });
      h.seed({ industry: 'food', roas: 9 });
      h.seed({ adPlatform: 'x', industry: 'fitness', roas: 9 });
      h.seed({ industry: 'fitness', roas: 9, scope: 'organization' });
      h.seed({ industry: 'fitness', roas: null });

      const result = await h.service.findTopPerformers({
        adPlatform: 'meta',
        industry: 'fitness',
        metric: 'roas',
        scope: 'public',
      });

      expect(ids(result).slice(0, 1)).toEqual([high.id]);
      expect(ids(result)).toHaveLength(3);
      expect(ids(result).at(-1)).toBe(low.id);
    });

    it('returns the ten best scores unless told otherwise, and nothing for zero', async () => {
      for (let score = 1; score <= 12; score++)
        h.seed({ performanceScore: score });
      h.seed({ performanceScore: null });

      const result = await h.service.findTopPerformers({});

      expect(result.map((row) => row.performanceScore)).toEqual([
        12, 11, 10, 9, 8, 7, 6, 5, 4, 3,
      ]);
      expect(await h.service.findTopPerformers({ limit: 0 })).toEqual([]);
    });

    const visibility = () => ({
      elsewhere: h.seed({ organizationId: 'org-2', performanceScore: 90 }),
      orgWide: h.seed({ ...RESEARCH, performanceScore: 80 }),
      ownBrand: h.seed({
        ...RESEARCH,
        brandId: 'brand-1',
        performanceScore: null,
      }),
      siblingBrand: h.seed({ ...RESEARCH, brandId: 'brand-2' }),
      stale: h.seed({ ...RESEARCH, researchFreshnessState: 'stale' }),
      foreignResearch: h.seed({ ...RESEARCH, organizationId: 'org-2' }),
      deletedResearch: h.seed({ ...RESEARCH, isDeleted: true }),
      publicResearch: h.seed({ ...RESEARCH, scope: 'public' }),
      unscored: h.seed({ performanceScore: null }),
    });

    it("shows the public corpus with the organization's own fresh research for its brand", async () => {
      const seeded = visibility();

      const result = await h.service.findTopPerformers({
        brandId: 'brand-1',
        organizationId: 'org-1',
        scope: 'public',
      });

      expect(ids(result)).toEqual([
        seeded.elsewhere.id,
        seeded.orgWide.id,
        seeded.ownBrand.id,
      ]);
    });

    it('shows only organization-wide research when no brand is active', async () => {
      const seeded = visibility();

      const result = await h.service.findTopPerformers({
        organizationId: 'org-1',
        scope: 'public',
      });

      expect(ids(result)).toEqual([seeded.elsewhere.id, seeded.orgWide.id]);
    });

    it('ranks by a metric that is only stored in the row data', async () => {
      h.seed({ data: { conversions: 1 }, performanceScore: 99 });
      const best = h.seed({ data: { conversions: 15 }, performanceScore: 70 });

      const result = await h.service.findTopPerformers({
        limit: 1,
        metric: 'conversions',
        scope: 'public',
      });

      expect(ids(result)).toEqual([best.id]);
    });
  });

  describe('findPublicById', () => {
    it('shows a public ad without the identity its data may carry', async () => {
      const ad = h.seed({
        data: { brand: 'stale', hook: 'Save', organization: 'stale' },
      });

      const result = await h.service.findPublicById(String(ad.id));

      expect(result?.data).toEqual({ hook: 'Save' });
      expect(result).not.toHaveProperty('brand');
      expect(result).not.toHaveProperty('organization');
    });

    it.each<[string, Row]>([
      ['private', { scope: 'organization' }],
      ['deleted', { isDeleted: true }],
      ['tenant research', { researchSource: 'x_ads_repository' }],
    ])('hides a %s ad from someone signed out', async (_name, columns) => {
      const ad = h.seed(columns);

      expect(await h.service.findPublicById(String(ad.id))).toBeNull();
    });

    it('shows a research ad only to its organization and brand', async () => {
      const ad = String(h.seed({ ...RESEARCH, brandId: 'brand-1' }).id);
      const find = (organizationId: string, brandId?: string) =>
        h.service.findPublicById(ad, organizationId, brandId);

      expect(await find('org-1', 'brand-1')).toMatchObject({ id: ad });
      expect(await find('org-1', 'brand-2')).toBeNull();
      expect(await find('org-1')).toBeNull();
      expect(await find('org-2', 'brand-1')).toBeNull();
      expect(await h.service.findPublicById(ad)).toBeNull();
    });
  });

  describe('replacing a research snapshot', () => {
    const watch = (columns: Row = {}) =>
      h.tables.insert('adWatchedAdvertiser', {
        brandId: null,
        id: WATCH_KEY,
        lastSnapshotId: null,
        lastSuccessfulAt: null,
        organizationId: 'org-1',
        ...columns,
      });
    /** A row of an earlier snapshot of the same watched advertiser. */
    const earlier = (externalAdId: string, columns: Row = {}) =>
      h.seed({
        ...RESEARCH,
        externalAdId,
        identityKey: `old-${externalAdId}`,
        researchObservedAt: new Date('2026-08-20T00:00:00.000Z'),
        researchSnapshotKey: WATCH_KEY,
        ...columns,
      });

    it('stores the new ads, retires the ones no longer seen and nothing else', async () => {
      const watched = watch();
      const gone = earlier('gone');
      const undated = earlier('undated', { researchObservedAt: null });
      const kept = [
        earlier('newer', {
          researchObservedAt: new Date('2026-08-24T00:00:00.000Z'),
        }),
        earlier('org', { organizationId: 'org-2' }),
        earlier('brand', { brandId: 'brand-1' }),
        earlier('source', { researchSource: 'meta_ads_library' }),
        earlier('watch', { researchSnapshotKey: 'watch-2' }),
      ];

      await expect(
        h.service.replaceResearchSnapshot(snapshot([record('current')])),
      ).resolves.toEqual({ applied: true, recordCount: 1 });

      expect([gone.isDeleted, undated.isDeleted]).toEqual([true, true]);
      expect(kept.map((row) => row.isDeleted)).toEqual(kept.map(() => false));
      expect(h.rows().at(-1)).toMatchObject({
        externalAdId: 'current',
        identityKey:
          'v1|research|x_ads_repository|__organization__|watch-1|x||ad||||current',
        isDeleted: false,
      });
      expect(watched).toMatchObject({
        freshnessState: 'fresh',
        lastIngestionStatus: 'success',
        lastSnapshotId: 'snapshot-1',
        lastSnapshotRecordCount: 1,
        lastSuccessfulAt: OBSERVED,
      });
      expect(h.transactions).toEqual([{ isolationLevel: 'Serializable' }]);
    });

    it('clears the whole earlier result when a successful export is empty', async () => {
      const watched = watch();
      const gone = earlier('gone');

      await h.service.replaceResearchSnapshot(snapshot([]));

      expect(gone.isDeleted).toBe(true);
      expect(watched).toMatchObject({
        freshnessState: 'empty',
        lastSnapshotRecordCount: 0,
        lastSuccessfulAt: OBSERVED,
      });
    });

    const stored = () =>
      structuredClone([h.rows(), h.tables.table('adWatchedAdvertiser')]);

    it('ignores a snapshot older than the one already stored', async () => {
      watch({
        lastSnapshotId: 'snapshot-newer',
        lastSuccessfulAt: new Date('2026-08-23T11:00:00.000Z'),
      });
      earlier('kept');
      const before = stored();

      await expect(
        h.service.replaceResearchSnapshot(snapshot([record('late')])),
      ).resolves.toEqual({ applied: false, recordCount: 0 });
      expect(stored()).toEqual(before);
    });

    it.each<[string, Row, Array<Row>, string]>([
      [
        'records of another brand than the watched one',
        { brandId: 'brand-1' },
        [record('a', { brandId: 'brand-2' })],
        'expected brand does not match',
      ],
      [
        'a record with a brand the watch does not have',
        {},
        [record('a', { brandId: 'brand-2' })],
        'must match the watched advertiser brand',
      ],
      [
        'records of another organization',
        {},
        [record('a', { organizationId: 'org-2' })],
        'must match the requested tenant',
      ],
      [
        'a watch of another organization',
        { organizationId: 'org-2' },
        [record('a')],
        'watch scope was not found',
      ],
      ['a deleted watch', { isDeleted: true }, [], 'watch scope was not found'],
    ])('writes nothing for %s', async (_name, columns, records, message) => {
      watch(columns);
      earlier('kept');
      const before = stored();

      await expect(
        h.service.replaceResearchSnapshot(snapshot(records)),
      ).rejects.toThrow(message);
      expect(stored()).toEqual(before);
    });

    it.each([
      ['retiring the old rows fails', 'adPerformance.updateMany'],
      ['the watch cannot be advanced', 'adWatchedAdvertiser.updateMany'],
    ])('keeps the earlier snapshot when %s', async (_name, failing) => {
      watch();
      earlier('kept');
      const before = stored();
      h.world.onQuery = (statement) => {
        if (statement === failing) throw new Error('write failed');
      };

      await expect(
        h.service.replaceResearchSnapshot(snapshot([record('a')])),
      ).rejects.toThrow('write failed');
      expect(stored()).toEqual(before);
    });

    it('takes back its rows when a newer snapshot landed meanwhile', async () => {
      const watched = watch();
      earlier('kept');
      const rows = structuredClone(h.rows());
      h.world.onQuery = (statement) => {
        if (statement === 'adWatchedAdvertiser.updateMany')
          watched.lastSuccessfulAt = new Date('2026-08-23T12:00:00.000Z');
      };

      await expect(
        h.service.replaceResearchSnapshot(snapshot([record('a')])),
      ).rejects.toThrow('superseded concurrently');
      expect(h.rows()).toEqual(rows);
    });

    it('marks only the failing provider of that advertiser stale', async () => {
      const own = earlier('own');
      const others = [
        earlier('org', { organizationId: 'org-2' }),
        earlier('source', { researchSource: 'meta_ads_library' }),
        earlier('watch', { researchSnapshotKey: 'watch-2' }),
        earlier('deleted', { isDeleted: true }),
      ];

      await expect(
        h.service.markResearchSnapshotStale(
          'org-1',
          WATCH_KEY,
          'x_ads_repository',
        ),
      ).resolves.toBe(1);

      expect(own).toMatchObject({
        isDeleted: false,
        researchFreshnessState: 'stale',
      });
      expect(others.map((row) => row.researchFreshnessState)).toEqual(
        others.map(() => 'fresh'),
      );
    });
  });

  describe('upsert', () => {
    it('keeps identity in columns and out of the stored data', async () => {
      await h.service.upsert({
        adPlatform: 'meta',
        brand: 'stale-brand',
        brandId: 'brand-1',
        credential: 'stale-credential',
        credentialId: 'credential-1',
        date: '2026-06-01',
        externalAccountId: 'act-1',
        externalCampaignId: 'campaign-1',
        granularity: 'campaign',
        organization: 'stale-org',
        organizationId: 'org-1',
        providerPayload: { attributionSetting: '7d_click' },
      });

      const [row] = h.rows();
      expect(row).toMatchObject({
        brandId: 'brand-1',
        credentialId: 'credential-1',
        date: new Date('2026-06-01'),
        externalAccountId: 'act-1',
        identityKey:
          'v1|meta|2026-06-01T00:00:00.000Z|campaign|act-1|campaign-1||',
        organizationId: 'org-1',
      });
      expect(row.data).toEqual({
        adPlatform: 'meta',
        date: '2026-06-01',
        externalAccountId: 'act-1',
        externalCampaignId: 'campaign-1',
        granularity: 'campaign',
        providerPayload: { attributionSetting: '7d_click' },
      });
    });

    it('takes no organization from the legacy alias', async () => {
      await expect(
        h.service.upsert({
          adPlatform: 'meta',
          date: '2026-06-01',
          externalAccountId: 'act-1',
          granularity: 'campaign',
          organization: 'legacy-org',
        }),
      ).rejects.toThrow('AdPerformance organizationId is required');
      expect(h.rows()).toEqual([]);
    });
  });
});
