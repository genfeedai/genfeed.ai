import type { Prisma } from '@genfeedai/prisma';
import {
  getBrandLimit,
  isRawSqlHandled,
  runWithBrandLimit,
} from '@libs/prisma/brand-limit.context';
import { asPrismaService } from '@libs/prisma/prisma.mock';
import { BrandReachService } from './brand-reach.service';

// The sums themselves are checked against PostgreSQL in
// brand-reach.postgres.spec.ts, which needs a database.
describe('BrandReachService with a post removed from its network', () => {
  /** 300 views on posts still online, 200 more on the removed one. */
  const service = new BrandReachService(
    asPrismaService({
      $queryRaw: async ({ sql }: Prisma.Sql) => {
        // As the brand limit does with a statement nothing has checked.
        if (getBrandLimit() && !isRawSqlHandled()) {
          throw new Error('refused by the brand limit');
        }
        if (!sql.includes('"post_analytics"')) return [];
        const views = sql.includes('p."removedFromPlatformAt" IS NULL')
          ? 300
          : 500;
        return [{ engagements: 0, platform: 'INSTAGRAM', posts: 1, views }];
      },
    }),
  );

  it("shows a member their brand's totals while they are held to it", async () => {
    await expect(
      runWithBrandLimit(['brand-1'], () =>
        service.findForBrand('brand-1', 'org-1'),
      ),
    ).resolves.toMatchObject({ views: 500 });
  });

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
