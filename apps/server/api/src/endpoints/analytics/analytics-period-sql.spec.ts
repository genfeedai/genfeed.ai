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
    'reads the window plus one pre-window baseline row, not the whole history',
    (builder) => {
      const query = builder({
        ...dates,
        brandFilter: Prisma.sql``,
        orgFilter: Prisma.sql`AND "organizationId" = ${'org'}`,
      });
      expect(query.sql).toContain('in_window AS');
      expect(query.sql).toContain('CROSS JOIN LATERAL');
      expect(query.sql).toContain('ORDER BY "date" DESC');
      expect(query.sql).toContain('LIMIT 1');
      expect(query.values).toContain(dates.startDate);
      // Both window arms read only the tenant-scoped observations.
      expect(query.sql).toContain('FROM destination_observations');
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
