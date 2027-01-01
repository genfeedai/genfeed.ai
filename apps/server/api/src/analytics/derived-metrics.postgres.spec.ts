import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { runWithActionOrigin } from '@api/action-origin/action-origin.context';
import { ContentPerformanceService } from '@api/collections/content-performance/services/content-performance.service';
import type { OutlierConfigurationService } from '@api/collections/outliers/services/outlier-configuration.service';
import type { OutlierInputsService } from '@api/collections/outliers/services/outlier-inputs.service';
import { OutliersService } from '@api/collections/outliers/services/outliers.service';
import { WinnerClassificationService } from '@api/collections/outliers/services/winner-classification.service';
import { TrendQueryService } from '@api/collections/trends/services/modules/trend-query.service';
import { analyticsPeriodTotalsSql } from '@api/endpoints/analytics/analytics-period-sql';
import { ActionOrigin } from '@genfeedai/contracts';
import { CredentialPlatform, Prisma, PrismaClient } from '@genfeedai/prisma';
import { createMockLogger } from '@libs/logger/logger.mock';
import { PrismaService } from '@libs/prisma/prisma.service';
import { runWithTenantContext } from '@libs/prisma/tenant-context';
import { PrismaPg } from '@prisma/adapter-pg';

vi.unmock('@genfeedai/prisma');
vi.unmock('@prisma/adapter-pg');

// Explicit opt-in only: use an isolated migrated database, never DATABASE_URL.
const connectionString = process.env.BILLING_ACCOUNT_SCOPE_TEST_DATABASE_URL;
const MIGRATION = resolve(
  import.meta.dirname,
  '../../../../../packages/prisma/prisma/migrations/20261231130000_clear_youtube_derived_metrics/migration.sql',
);
const NOW = new Date('2026-09-15T00:00:00Z');
const daysAgo = (days: number) => new Date(NOW.getTime() - days * 86_400_000);
const CONFIG = {
  breakoutThreshold: 10,
  maturityHoursByPlatform: {},
  minimumSampleSize: 5,
  outlierThreshold: 3,
  windowSize: 20,
};

/**
 * YouTube and an Instagram control hold the same numbers, each with a ready
 * baseline, a breakout and scores saved before the platform rule existed. Reads
 * run as the Genfeed app, the one caller that may see YouTube at all.
 */
describe.skipIf(!connectionString)(
  'metrics Genfeed calculates, on PostgreSQL',
  () => {
    const db = connectionString
      ? new PrismaClient({ adapter: new PrismaPg({ connectionString }) })
      : null;
    const database = () => {
      if (!db) throw new Error('A disposable test database is required');
      return db;
    };
    let prisma: PrismaService;
    let organizationId: string;
    let brandId: string;
    let userId: string;
    const accounts: Record<string, string> = {};
    const snapshots: Record<string, string> = {};

    const inApp = <T>(read: () => Promise<T>): Promise<T> =>
      runWithTenantContext({ organizationId }, () =>
        runWithActionOrigin({ origin: ActionOrigin.UI }, read),
      );

    async function seed(platform: 'instagram' | 'youtube') {
      const enumPlatform =
        platform === 'youtube'
          ? CredentialPlatform.YOUTUBE
          : CredentialPlatform.INSTAGRAM;
      const owner = { brandId, organizationId };
      const { id: credentialId } = await database().credential.create({
        data: { ...owner, platform: enumPlatform, userId },
      });
      accounts[platform] = credentialId;
      for (const [index, views] of [
        100, 100, 100, 100, 100, 10_000,
      ].entries()) {
        const id = `${platform}-${index}-${organizationId}`;
        await database().post.create({
          data: {
            ...owner,
            credentialId,
            description: id,
            id,
            platform,
            publishedAt: daysAgo(10),
            userId,
          },
        });
        await database().postAnalytics.create({
          data: {
            ...owner,
            credentialId,
            date: daysAgo(1),
            engagementRate: 12,
            metricAvailability: { views: 'observed' },
            platform: enumPlatform,
            postId: id,
            totalLikes: 10,
            totalViews: views,
            userId,
          },
        });
      }
      await database().contentPerformance.create({
        data: {
          ...owner,
          data: { engagementRate: 12, views: 10_000 },
          engagementRate: 12,
          performanceScore: 90,
          platform,
          postId: `${platform}-5-${organizationId}`,
          views: 10_000,
        },
      });
      const account = {
        ...owner,
        accountId: credentialId,
        accountType: 'credential',
        contentType: 'video',
        platform,
      };
      const snapshot = await database().outlierBaselineSnapshot.create({
        data: {
          ...account,
          breakoutThreshold: 10,
          computedAt: NOW,
          contributorIds: [],
          exclusions: {},
          idempotencyKey: `${platform}-key`,
          inputFingerprint: 'seed',
          maturityMs: 0,
          medianViews: 100,
          minimumSampleSize: 5,
          outlierThreshold: 3,
          sampleSize: 6,
          status: 'ready',
          unknownEligibility: {},
          windowSize: 20,
        },
      });
      snapshots[platform] = snapshot.id;
      await database().outlierPostPerformance.create({
        data: {
          ...account,
          baselineSnapshotId: snapshot.id,
          eligibility: 'eligible',
          exclusionReasons: [],
          isContributor: true,
          isPinnedUnknown: false,
          isPromotedUnknown: false,
          logicalPostId: `${platform}-5`,
          measuredAt: NOW,
          outlierRatio: 100,
          outlierTier: 'breakout',
          views: 10_000,
        },
      });
      await database().trend.create({
        data: {
          ...owner,
          data: { growthRate: 40, mentions: 10_000, metadata: {} },
          isCurrent: true,
          platform,
          topic: `${platform} topic`,
          viralityScore: 77,
        },
      });
    }

    const outliers = () =>
      new OutliersService(
        prisma,
        {
          authorize: async (scope: { accountId?: string }) => ({
            accountId: scope.accountId,
            accountType: 'credential',
            brandId,
            organizationId,
          }),
        } as unknown as OutlierInputsService,
        {} as OutlierConfigurationService,
      );

    beforeAll(() => {
      prisma = new PrismaService({
        get: (key: string) =>
          ({ DATABASE_URL: connectionString, GENFEED_CLOUD: '1' })[
            key as 'DATABASE_URL' | 'GENFEED_CLOUD'
          ],
        mediaUrlConfig: { cdnUrl: 'https://cdn.test' },
      } as never);
    });

    beforeEach(async () => {
      const suffix = randomUUID();
      userId = `dm-user-${suffix}`;
      organizationId = `dm-org-${suffix}`;
      brandId = `dm-brand-${suffix}`;
      await database().user.create({ data: { handle: userId, id: userId } });
      await database().organization.create({
        data: {
          id: organizationId,
          label: organizationId,
          slug: organizationId,
          userId,
        },
      });
      await database().brand.create({
        data: {
          id: brandId,
          label: brandId,
          organizationId,
          slug: brandId,
          userId,
        },
      });
      await seed('youtube');
      await seed('instagram');
    });

    afterEach(async () => {
      const where = { organizationId };
      await database().outlierPostPerformance.deleteMany({ where });
      await database().outlierBaselineSnapshot.deleteMany({ where });
      await database().trend.deleteMany({ where });
      await database().contentPerformance.deleteMany({ where });
      await database().postAnalytics.deleteMany({ where });
      await database().post.deleteMany({ where });
      await database().credential.deleteMany({ where });
      await database().brand.deleteMany({ where });
      await database().organization.deleteMany({
        where: { id: organizationId },
      });
      await database().user.deleteMany({ where: { id: userId } });
    });

    afterAll(async () => {
      await db?.$disconnect();
      await prisma?.$disconnect();
    });

    it('serves a stored ready baseline for Instagram and none for YouTube', async () => {
      const service = outliers();
      const list = (platform: string) =>
        inApp(async () => {
          const { docs } = await service.list(
            {
              accountId: accounts[platform],
              accountType: 'credential',
              brandId,
              organizationId,
            },
            {},
          );
          return docs.map(({ medianViews }) => medianViews);
        });

      await expect(list('instagram')).resolves.toEqual([100]);
      await expect(list('youtube')).resolves.toEqual([]);
      await expect(
        inApp(() => service.findOne(organizationId, snapshots.instagram)),
      ).resolves.toMatchObject({ medianViews: 100 });
      await expect(
        inApp(() => service.findOne(organizationId, snapshots.youtube)),
      ).rejects.toThrow();
    });

    it('ranks the stored Instagram breakout and leaves the YouTube one out', async () => {
      const { docs, total } = await inApp(() =>
        outliers().listLatestPerformances(organizationId, {}),
      );

      expect(docs.map(({ platform }) => platform)).toEqual(['instagram']);
      expect(total).toBe(1);
    });

    it('names an Instagram winner and no YouTube one', async () => {
      const service = new WinnerClassificationService(prisma, {
        resolve: async () => CONFIG,
      } as unknown as OutlierConfigurationService);
      const winners = await inApp(() =>
        service.classifyAll({ brandId, organizationId }, NOW),
      );

      expect(winners.map(({ postId }) => postId)).toEqual([
        `instagram-5-${organizationId}`,
      ]);
    });

    it('returns YouTube counters without a rate or a score', async () => {
      const service = new ContentPerformanceService(prisma, createMockLogger());
      const rows = await inApp(() =>
        service.queryPerformance({ brandId } as never, organizationId),
      );
      const of = (platform: string) =>
        rows.find((row) => row.platform === platform);

      expect(of('instagram')).toMatchObject({
        engagementRate: 12,
        performanceScore: 90,
        views: 10_000,
      });
      expect(of('youtube')).toMatchObject({ views: 10_000 });
      expect(of('youtube')?.engagementRate ?? null).toBeNull();
      expect(of('youtube')?.performanceScore ?? null).toBeNull();
    });

    it('counts YouTube views in a period but not in its engagement rate', async () => {
      const totals = async () => {
        const [row] = await inApp(() =>
          prisma.$queryRaw<Array<Record<string, unknown>>>(
            analyticsPeriodTotalsSql({
              brandFilter: Prisma.sql`AND "brandId" = ${brandId}`,
              endDate: NOW,
              orgFilter: Prisma.sql`AND "organizationId" = ${organizationId}`,
              startDate: daysAgo(20),
            }),
          ),
        );
        return row;
      };
      const both = await totals();
      await database().postAnalytics.updateMany({
        data: { totalLikes: 5000 },
        where: { organizationId, platform: CredentialPlatform.YOUTUBE },
      });
      const liked = await totals();

      expect(Number(both.total_views)).toBe(21_000);
      expect(Number(liked.total_likes)).toBeGreaterThan(
        Number(both.total_likes),
      );
      expect(Number(both.rate_engagement)).toBe(60);
      expect(Number(liked.rate_engagement)).toBe(60);
      expect(Number(liked.rate_exposures)).toBe(10_500);
    });

    it('drops the stored score of a YouTube trend and keeps its views', async () => {
      const trends = await inApp(() =>
        new TrendQueryService(prisma).findActiveTrends({
          brandId,
          organizationId,
        }),
      );
      const of = (platform: string) =>
        trends.find((trend) => trend.platform === platform);

      expect(of('instagram')).toMatchObject({
        growthRate: 40,
        viralityScore: 77,
      });
      expect(of('youtube')).toMatchObject({
        growthRate: 0,
        mentions: 10_000,
        viralityScore: 0,
      });
    });

    it('clears what was stored for YouTube and nothing else', async () => {
      await database().$executeRawUnsafe(
        `DO $clear$ BEGIN ${readFileSync(MIGRATION, 'utf8')} END $clear$;`,
      );

      const stored = async (platform: 'instagram' | 'youtube') => ({
        analytics: await database().postAnalytics.findFirstOrThrow({
          orderBy: { totalViews: 'desc' },
          select: { engagementRate: true, totalLikes: true, totalViews: true },
          where: {
            organizationId,
            platform:
              platform === 'youtube'
                ? CredentialPlatform.YOUTUBE
                : CredentialPlatform.INSTAGRAM,
          },
        }),
        baseline: await database().outlierBaselineSnapshot.findFirstOrThrow({
          select: { isDeleted: true, medianViews: true },
          where: { organizationId, platform },
        }),
        performance: await database().contentPerformance.findFirstOrThrow({
          select: { data: true, engagementRate: true, performanceScore: true },
          where: { organizationId, platform },
        }),
        post: await database().outlierPostPerformance.findFirstOrThrow({
          select: { outlierRatio: true, outlierTier: true, views: true },
          where: { organizationId, platform },
        }),
      });
      await expect(stored('youtube')).resolves.toEqual({
        analytics: { engagementRate: 0, totalLikes: 10, totalViews: 10_000 },
        baseline: { isDeleted: true, medianViews: null },
        performance: {
          data: { views: 10_000 },
          engagementRate: null,
          performanceScore: null,
        },
        post: { outlierRatio: null, outlierTier: null, views: 10_000 },
      });
      await expect(stored('instagram')).resolves.toEqual({
        analytics: { engagementRate: 12, totalLikes: 10, totalViews: 10_000 },
        baseline: { isDeleted: false, medianViews: 100 },
        performance: {
          data: { engagementRate: 12, views: 10_000 },
          engagementRate: 12,
          performanceScore: 90,
        },
        post: { outlierRatio: 100, outlierTier: 'breakout', views: 10_000 },
      });
    });
  },
);
