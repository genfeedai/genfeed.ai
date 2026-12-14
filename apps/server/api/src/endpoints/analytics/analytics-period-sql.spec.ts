import {
  analyticsAccountPeriodSeriesSql,
  analyticsAccountTopPostsSql,
  analyticsPeriodEngagementSql,
  analyticsPeriodGrowthSeriesSql,
  analyticsPeriodPlatformComparisonSql,
  analyticsPeriodSeriesSql,
  analyticsPeriodTotalsSql,
} from '@api/endpoints/analytics/analytics-period-sql';
import { Prisma } from '@genfeedai/prisma';

describe('active daily analytics SQL', () => {
  const dates = {
    startDate: new Date('2026-01-01'),
    endDate: new Date('2026-01-31'),
  };
  it.each([
    analyticsPeriodTotalsSql,
    analyticsPeriodSeriesSql,
    analyticsPeriodPlatformComparisonSql,
    analyticsPeriodEngagementSql,
    analyticsPeriodGrowthSeriesSql,
  ])(
    'excludes deleted observations and keeps unavailable views distinct from impressions',
    (builder) => {
      const query = builder({
        ...dates,
        brandFilter: Prisma.sql`AND "brandId" = ${'brand'}`,
        orgFilter: Prisma.sql`AND "organizationId" = ${'org'}`,
      });
      expect(query.sql).toContain('WHERE "isDeleted" = false');
      expect(query.sql).toContain(
        `WHEN "metricAvailability"->>'views' = 'unavailable' THEN NULL`,
      );
      expect(query.values).toContain('org');
    },
  );
  it.each([
    analyticsPeriodTotalsSql,
    analyticsPeriodSeriesSql,
    analyticsPeriodPlatformComparisonSql,
    analyticsPeriodEngagementSql,
    analyticsPeriodGrowthSeriesSql,
  ])(
    'builds history in set-based passes over tenant-scoped observations',
    (builder) => {
      const query = builder({
        ...dates,
        brandFilter: Prisma.sql``,
        orgFilter: Prisma.sql`AND "organizationId" = ${'org'}`,
      });
      // Identity is resolved once per post; nothing is rescanned per row.
      expect(query.sql).toContain('destinations AS MATERIALIZED');
      expect(query.sql).not.toContain('LATERAL');
      // The table is read in one place, behind the tenant filter.
      expect(query.sql.match(/FROM "post_analytics"/g)).toHaveLength(1);
      expect(query.values).toContain(dates.startDate);
      expect(query.values).toContain('org');
    },
  );
  it('excludes deleted observations from credential history', () => {
    const query = analyticsAccountPeriodSeriesSql({
      ...dates,
      credentialId: 'credential',
      organizationId: 'org',
    });
    expect(query.sql).toContain('WHERE "isDeleted" = false');
    expect(query.values).toContain('org');
  });
  it('excludes deleted latest observations from account top posts', () => {
    const query = analyticsAccountTopPostsSql({
      ...dates,
      credentialId: 'credential',
      organizationId: 'org',
      limit: 20,
    });
    expect(query.sql).toContain('WHERE "isDeleted" = false');
    expect(query.values).toContain('org');
  });
});
