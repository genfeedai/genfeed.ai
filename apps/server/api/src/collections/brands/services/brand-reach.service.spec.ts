import type { Prisma } from '@genfeedai/prisma';
import { asPrismaService } from '@libs/prisma/prisma.mock';
import { BrandReachService } from './brand-reach.service';

// The totals themselves are checked against PostgreSQL in
// brand-reach.postgres.spec.ts, which needs a database.
describe('BrandReachService', () => {
  it('counts a post in no total once it is removed from its network', async () => {
    const queries: string[] = [];
    const service = new BrandReachService(
      asPrismaService({
        $queryRaw: async (query: Prisma.Sql) => {
          queries.push(query.sql);
          return [];
        },
      }),
    );

    await service.findAnalyticsForBrand('brand-1', 'org-1');

    const postTotals = queries.filter((sql) =>
      sql.includes('"post_analytics"'),
    );
    expect(postTotals).toHaveLength(2);
    for (const sql of postTotals) {
      expect(sql).toContain('p."removedFromPlatformAt" IS NULL');
    }
  });
});
