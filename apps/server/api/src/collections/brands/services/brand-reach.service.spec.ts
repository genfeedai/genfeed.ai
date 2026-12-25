import type { Prisma } from '@genfeedai/prisma';
import { asPrismaService } from '@libs/prisma/prisma.mock';
import { BrandReachService } from './brand-reach.service';

// The sums themselves are checked against PostgreSQL in
// brand-reach.postgres.spec.ts, which needs a database.
describe('BrandReachService with a post removed from its network', () => {
  /** 300 views on posts still online, 200 more on the removed one. */
  const service = new BrandReachService(
    asPrismaService({
      $queryRaw: async ({ sql }: Prisma.Sql) => {
        if (!sql.includes('"post_analytics"')) return [];
        const views = sql.includes('p."removedFromPlatformAt" IS NULL')
          ? 300
          : 500;
        return [{ engagements: 0, platform: 'INSTAGRAM', posts: 1, views }];
      },
    }),
  );

  it('leaves it out of the public totals and the public platform totals', async () => {
    await expect(
      service.findPublicForBrand('brand-1', 'org-1'),
    ).resolves.toMatchObject({ views: 300 });
    await expect(
      service.findAnalyticsForBrand('brand-1', 'org-1'),
    ).resolves.toMatchObject({
      platforms: [{ views: 300 }],
      totals: { views: 300 },
    });
  });

  it("keeps it in the owner's totals", async () => {
    await expect(
      service.findForBrand('brand-1', 'org-1'),
    ).resolves.toMatchObject({ views: 500 });
  });
});
