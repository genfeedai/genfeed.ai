import { runWithActionOrigin } from '@api/action-origin/action-origin.context';
import { YoutubeAppOnlyException } from '@api/action-origin/youtube-app-only.policy';
import {
  IN_APP_CALLERS,
  OUTSIDE_CALLERS,
  YOUTUBE_ROWS_LEFT_OUT,
} from '@api/action-origin/youtube-app-only.testing';
import {
  analyticsAccountPeriodSeriesSql,
  analyticsAccountTopPostsSql,
  analyticsPeriodEngagementSql,
  analyticsPeriodGrowthSeriesSql,
  analyticsPeriodPlatformComparisonSql,
  analyticsPeriodSeriesSql,
  analyticsPeriodTotalsSql,
  analyticsSelectionSql,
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
  it('divides engagement rates by the X-aware exposure, not by views', () => {
    const platforms = analyticsPeriodPlatformComparisonSql({
      ...dates,
      brandFilter: Prisma.empty,
      orgFilter: Prisma.empty,
    });
    const topPosts = analyticsAccountTopPostsSql({
      ...dates,
      credentialId: 'credential',
      limit: 20,
      organizationId: 'org',
    });
    for (const { sql } of [platforms, topPosts]) {
      expect(sql).toContain(
        `WHEN lower("platform"::text) = 'twitter' AND "impressions" > 0`,
      );
    }
    expect(platforms.sql).toContain('::float / rate_exposures) * 100');
    expect(topPosts.sql).toContain('::float / pa."rateExposures") * 100');
  });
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

  describe('YouTube is available only in the Genfeed app', () => {
    const builders = [
      analyticsPeriodTotalsSql,
      analyticsPeriodSeriesSql,
      analyticsPeriodPlatformComparisonSql,
      analyticsPeriodEngagementSql,
      analyticsPeriodGrowthSeriesSql,
    ];
    const build = (builder: (typeof builders)[number]) =>
      builder({
        ...dates,
        brandFilter: Prisma.sql``,
        orgFilter: Prisma.sql`AND "organizationId" = ${'org'}`,
      });

    it.each(
      OUTSIDE_CALLERS.flatMap(([caller, context]) =>
        builders.map((builder) => [caller, context, builder] as const),
      ),
    )('leaves YouTube out for %s', (_caller, context, builder) => {
      const query = runWithActionOrigin(context, () => build(builder));
      expect(query.sql).toMatch(YOUTUBE_ROWS_LEFT_OUT);
    });

    it.each(
      IN_APP_CALLERS.flatMap(([caller, context]) =>
        builders.map((builder) => [caller, context, builder] as const),
      ),
    )('keeps YouTube in for %s', (_caller, context, builder) => {
      const query = runWithActionOrigin(context, () => build(builder));
      expect(query.sql).not.toMatch(YOUTUBE_ROWS_LEFT_OUT);
    });

    it('leaves a published post on a YouTube channel out of the totals of an outside caller', () => {
      const onYoutubeChannel = 'FROM "credentials" AS youtube_channel';
      const [outside, inApp] = [OUTSIDE_CALLERS, IN_APP_CALLERS].map(
        ([[, context]]) =>
          runWithActionOrigin(context, () => build(analyticsPeriodTotalsSql)),
      );
      expect(outside.sql).toContain(onYoutubeChannel);
      expect(inApp.sql).not.toContain(onYoutubeChannel);
    });

    it('keeps YouTube in when no caller is recorded (background workers)', () => {
      expect(build(analyticsPeriodTotalsSql).sql).not.toMatch(
        YOUTUBE_ROWS_LEFT_OUT,
      );
    });

    it.each(OUTSIDE_CALLERS)(
      'refuses an explicit YouTube selection for %s',
      (_caller, context) => {
        expect(() =>
          runWithActionOrigin(context, () =>
            analyticsSelectionSql({ platform: 'youtube' }),
          ),
        ).toThrow(YoutubeAppOnlyException);
      },
    );

    it('still builds an explicit non-YouTube selection for an outside caller', () => {
      const query = runWithActionOrigin(OUTSIDE_CALLERS[0][1], () =>
        analyticsSelectionSql({ platform: 'instagram' }),
      );
      expect(query.values).toContain('instagram');
    });
  });
});
