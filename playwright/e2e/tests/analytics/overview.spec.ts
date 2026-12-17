import { APP_ROUTES } from '@genfeedai/contracts/constants';
import type {
  IAnalytics,
  IBrandWithStats,
  ITimeSeriesApiDataPoint,
  ITimeSeriesPlatformMetricsResponse,
} from '@genfeedai/contracts/interfaces';
import type { Locator, Page } from '@playwright/test';
import { createPlaywrightApiRoutePattern } from '../../config/environment';
import {
  mockActiveSubscription,
  mockAnalyticsData,
} from '../../fixtures/api-mocks.fixture';
import { expect, test } from '../../fixtures/auth.fixture';
import { AnalyticsPage } from '../../pages/analytics.page';
import { buildAnalyticsPeriodOverview } from '../../utils/api-interceptor';
import { brandPath, orgPath } from '../../utils/app-chrome';
import { assertNoErrorBoundaryFallback } from '../../utils/route-assertions';

/**
 * E2E Tests for Analytics Overview
 *
 * Tests verify analytics page display, metric cards,
 * charts, navigation between tabs, and filtering.
 * All API calls are mocked.
 */

const OVERVIEW_ROUTE = brandPath(APP_ROUTES.ANALYTICS.OVERVIEW);

// Account and platform metadata come from the selected scope. Period gains
// and destination coverage come from the shared overview endpoint.
const PERIOD_OVERVIEW = createPlaywrightApiRoutePattern(
  'analytics/overview\\?',
);
const ORGANIZATION_ANALYTICS = createPlaywrightApiRoutePattern(
  'organizations/[^/]+/analytics\\?',
);
const BRAND_ANALYTICS = createPlaywrightApiRoutePattern(
  'brands/[^/]+/analytics\\?',
);
// `GET /analytics/timeseries` (`AnalyticsTimeseriesWithPlatformsSerializer`
// over `AnalyticsService.getTimeSeriesData`) — the chart source.
const ANALYTICS_TIMESERIES = createPlaywrightApiRoutePattern(
  'analytics/timeseries\\?',
);

// The measured period includes all four engagement types and full view coverage.
const PERIOD_TOTALS = {
  totalComments: 96,
  totalLikes: 640,
  totalSaves: 28,
  totalShares: 60,
  totalViews: 12450,
};
const PERIOD_ENGAGEMENT =
  PERIOD_TOTALS.totalLikes +
  PERIOD_TOTALS.totalComments +
  PERIOD_TOTALS.totalShares +
  PERIOD_TOTALS.totalSaves;
const PERIOD_ENGAGEMENT_RATE =
  (PERIOD_ENGAGEMENT / PERIOD_TOTALS.totalViews) * 100;

const ORGANIZATION_METRICS: Partial<IAnalytics> = {
  activePlatforms: ['instagram', 'tiktok'],
  bestPerformingPlatform: 'instagram',
  totalBrands: 1,
  totalCredentialsConnected: 3,
};

async function mockUnmeasuredPosts(page: Page, count: number) {
  await page.route(PERIOD_OVERVIEW, (route) =>
    route.fulfill({
      json: buildAnalyticsPeriodOverview({
        totalPosts: count,
        publishedDestinations: count,
        eligibleDestinations: count,
      }),
    }),
  );
}

function platformMetrics(views: number): ITimeSeriesPlatformMetricsResponse {
  return {
    comments: 2,
    engagementRate: 4.2,
    likes: Math.round(views / 20),
    saves: 1,
    shares: 3,
    views,
  };
}

const TIMESERIES: ITimeSeriesApiDataPoint[] = [
  {
    date: '2026-03-03',
    instagram: platformMetrics(1200),
    tiktok: platformMetrics(800),
  },
  {
    date: '2026-03-04',
    instagram: platformMetrics(2400),
    tiktok: platformMetrics(1500),
  },
];

async function mockOverviewData(
  page: Page,
  kpiEndpoint: RegExp = BRAND_ANALYTICS,
): Promise<string[]> {
  const kpiRequests: string[] = [];
  await page.route(PERIOD_OVERVIEW, async (route) => {
    kpiRequests.push(route.request().url());
    await route.fulfill({
      json: buildAnalyticsPeriodOverview({
        totalPosts: 18,
        totalViews: PERIOD_TOTALS.totalViews,
        totalEngagement: PERIOD_ENGAGEMENT,
        avgEngagementRate: PERIOD_ENGAGEMENT_RATE,
        growth: { engagement: 16, posts: 0, views: 21 },
        coveredDestinations: 18,
        eligibleDestinations: 18,
        viewDestinations: 18,
        publishedDestinations: 18,
      }),
    });
  });
  await page.route(kpiEndpoint, async (route) => {
    await route.fulfill({
      body: JSON.stringify({
        data: {
          attributes: ORGANIZATION_METRICS,
          id:
            kpiEndpoint === BRAND_ANALYTICS
              ? 'brand-1'
              : 'mock-org-id-e2e-test',
          type: 'analytic',
        },
      }),
      contentType: 'application/json',
      status: 200,
    });
  });
  // `GET /analytics/brands/leaderboard` is a collection; the org has no
  // ranked brands here, which keeps the leaderboards out of these tests.
  await page.route(
    createPlaywrightApiRoutePattern('analytics/brands/leaderboard\\?'),
    async (route) => {
      await route.fulfill({
        body: JSON.stringify({ data: [] }),
        contentType: 'application/json',
        status: 200,
      });
    },
  );
  await page.route(ANALYTICS_TIMESERIES, async (route) => {
    await route.fulfill({
      body: JSON.stringify({
        data: TIMESERIES.map((point) => ({
          attributes: point,
          id: point.date,
          type: 'analytics-timeseries-with-platforms',
        })),
      }),
      contentType: 'application/json',
      status: 200,
    });
  });
  return kpiRequests;
}

/**
 * Organization reporting loads a page of brands and a separate collection
 * of platform rows scoped to the organization.
 */
async function mockOrganizationOverviewData(page: Page): Promise<void> {
  const brand: IBrandWithStats = {
    activePlatforms: ['instagram', 'tiktok'],
    avgEngagementRate: PERIOD_ENGAGEMENT_RATE,
    growth: 12,
    id: 'brand-1',
    name: 'Brand 1',
    organizationId: 'mock-org-id-e2e-test',
    organizationName: 'Test Organization',
    totalEngagement: PERIOD_ENGAGEMENT,
    totalPosts: 18,
    totalViews: PERIOD_TOTALS.totalViews,
  };
  await page.route(
    createPlaywrightApiRoutePattern('analytics/brands\\?'),
    async (route) => {
      await route.fulfill({
        body: JSON.stringify({
          data: {
            attributes: {
              data: [brand],
              pagination: { limit: 10, page: 1, total: 1, totalPages: 1 },
            },
            id: 'analytics-brands',
            type: 'analytics-brand-stats',
          },
        }),
        contentType: 'application/json',
        status: 200,
      });
    },
  );
  await page.route(
    createPlaywrightApiRoutePattern(
      'organizations/[^/]+/analytics/platforms\\?',
    ),
    async (route) => {
      await route.fulfill({
        body: JSON.stringify({ data: [] }),
        contentType: 'application/json',
        status: 200,
      });
    },
  );
}

function kpiCard(page: Page, label: string): Locator {
  return page
    .locator('main')
    .getByTestId('metric-card')
    .filter({ has: page.getByText(label, { exact: true }) });
}

function dateParams(url: string): { endDate: string; startDate: string } {
  const params = new URL(url).searchParams;
  return {
    endDate: params.get('endDate') ?? '',
    startDate: params.get('startDate') ?? '',
  };
}

function daysBetween(startDate: string, endDate: string): number {
  return Math.round(
    (Date.parse(endDate) - Date.parse(startDate)) / (24 * 60 * 60 * 1000),
  );
}

test.describe('Analytics Overview', () => {
  test.beforeEach(async ({ authenticatedPage }) => {
    await mockActiveSubscription(authenticatedPage, {
      credits: 1000,
      plan: 'pro',
    });
    await mockAnalyticsData(authenticatedPage);
  });

  test('organic search shows the selected property and its queries', async ({
    authenticatedPage: page,
  }) => {
    const metrics = { clicks: 31, impressions: 310, ctr: 0.1, position: 6.4 };
    const property = 'sc-domain:example.com';
    await page.route(
      createPlaywrightApiRoutePattern('services/google-search-console/report'),
      async (route) => {
        const params = new URL(route.request().url()).searchParams;
        const report = {
          siteUrl: property,
          startDate: '2026-03-01',
          endDate: '2026-03-28',
          previousStartDate: '2026-02-01',
          previousEndDate: '2026-02-28',
          current: metrics,
          generativeAi: {
            current: { clicks: 3, impressions: 12, ctr: 0.25 },
            previous: null,
          },
          previous: { ...metrics, clicks: 18 },
          queries: [{ keys: ['studio product photography'], ...metrics }],
          countries: [],
          devices: [],
          pages: [],
          daily: [],
          audits: [],
          sitemaps: [],
          opportunities: [],
        };
        await route.fulfill({
          json: {
            properties: ['sc-domain:another.example', property],
            report:
              params.get('siteUrl') === property && params.get('brandId')
                ? report
                : undefined,
          },
        });
      },
    );
    await page.goto(OVERVIEW_ROUTE);
    await page.getByText('Organic search', { exact: true }).click();
    await page.getByRole('combobox', { name: 'Choose a property' }).click();
    await page.getByRole('option', { name: property, exact: true }).click();
    await expect(
      page.getByRole('cell', { name: 'studio product photography' }),
    ).toBeVisible();
    await expect(page.getByRole('cell', { name: '10%' })).toBeVisible();
    await expect(
      page.getByRole('heading', { name: 'Google AI Overviews and AI Mode' }),
    ).toBeVisible();
    await expect(page.getByText('25%', { exact: true }).first()).toBeVisible();
  });
  test('organic search downloads history when live search is unavailable', async ({
    authenticatedPage: page,
  }) => {
    const property = 'sc-domain:example.com';
    await page.route(
      createPlaywrightApiRoutePattern('services/google-search-console/report'),
      async (route) => {
        const params = new URL(route.request().url()).searchParams;
        if (params.get('propertiesOnly') === 'true') {
          await route.fulfill({ json: { properties: [property] } });
        } else if (
          params.get('archive') === 'true' &&
          params.get('siteUrl') === property
        ) {
          await route.fulfill({
            json: {
              properties: [property],
              archive: [
                {
                  day: '2026-10-12',
                  generativeAi: true,
                  clicks: 3,
                  impressions: 12,
                  position: null,
                },
              ],
            },
          });
        } else {
          await route.fulfill({
            status: 503,
            json: { message: 'Search Console unavailable' },
          });
        }
      },
    );
    await page.goto(OVERVIEW_ROUTE);
    await page.getByText('Organic search', { exact: true }).click();
    const button = page.getByRole('button', {
      name: 'Download daily history (CSV)',
    });
    await expect(button).toBeVisible({ timeout: 30000 });
    const pending = page.waitForEvent('download');
    await button.click();
    const download = await pending;
    expect(download.suggestedFilename()).toBe('search-console.csv');
    const stream = await download.createReadStream();
    let csv = '';
    for await (const chunk of stream) csv += chunk;
    expect(csv).toContain('2026-10-12,generativeAi,3,12,0.25,');
  });
  test.describe('Page Display', () => {
    test('should show the connect-accounts empty state without analytics data', async ({
      authenticatedPage,
    }) => {
      const analyticsPage = new AnalyticsPage(authenticatedPage);
      const kpiRequests: string[] = [];
      // A valid brand with nothing connected or published yet.
      await authenticatedPage.route(BRAND_ANALYTICS, async (route) => {
        kpiRequests.push(route.request().url());
        await route.fulfill({
          body: JSON.stringify({
            data: {
              attributes: {
                activePlatforms: [],
                avgEngagementRate: 0,
                engagementGrowth: 0,
                totalCredentialsConnected: 0,
                totalEngagement: 0,
                totalPosts: 0,
                totalViews: 0,
                viewsGrowth: 0,
              } satisfies Partial<IAnalytics>,
              id: 'brand-1',
              type: 'analytic',
            },
          }),
          contentType: 'application/json',
          status: 200,
        });
      });

      await analyticsPage.goto();

      await expect(authenticatedPage).toHaveURL(/analytics\/overview/);
      await expect(
        analyticsPage.sectionHeading('Connect accounts to see analytics'),
      ).toBeVisible();
      await expect(
        authenticatedPage.getByRole('button', { name: /connect accounts/i }),
      ).toBeVisible();
      await expect(
        authenticatedPage.locator('main').getByTestId('metric-card'),
      ).toHaveCount(0);
      expect(kpiRequests.length).toBeGreaterThan(0);
      await assertNoErrorBoundaryFallback(authenticatedPage, analyticsPage.url);
    });

    for (const colorScheme of ['light', 'dark'] as const) {
      test(`should show the warming-up banner as one aligned notice (${colorScheme})`, async ({
        authenticatedPage,
      }) => {
        await authenticatedPage.emulateMedia({ colorScheme });
        await authenticatedPage.setViewportSize({ height: 900, width: 1440 });
        // Accounts connected and posts published, but no tracked performance.
        await mockUnmeasuredPosts(authenticatedPage, 6);
        await authenticatedPage.route(BRAND_ANALYTICS, async (route) => {
          await route.fulfill({
            body: JSON.stringify({
              data: {
                attributes: {
                  activePlatforms: ['instagram'],
                  avgEngagementRate: 0,
                  engagementGrowth: 0,
                  totalCredentialsConnected: 2,
                  totalEngagement: 0,
                  totalPosts: 6,
                  totalViews: 0,
                  viewsGrowth: 0,
                } satisfies Partial<IAnalytics>,
                id: 'brand-1',
                type: 'analytic',
              },
            }),
            contentType: 'application/json',
            status: 200,
          });
        });
        await authenticatedPage.route(ANALYTICS_TIMESERIES, async (route) => {
          await route.fulfill({
            body: JSON.stringify({ data: [] }),
            contentType: 'application/json',
            status: 200,
          });
        });

        await authenticatedPage.goto(OVERVIEW_ROUTE);

        const banner = authenticatedPage
          .getByRole('status')
          .filter({ hasText: 'Warming up' });
        await expect(banner).toBeVisible();
        await expect(banner).toContainText(
          'Accounts are connected, but there is not enough tracked performance yet.',
        );
        const create = banner.getByRole('link', { name: 'Create content' });
        const manage = banner.getByRole('link', {
          name: 'Manage connections',
        });
        await expect(create).toBeVisible();
        await expect(manage).toBeVisible();

        // On a wide screen the actions sit beside the copy in one row, not
        // wrapped under it or stacked on top of each other.
        const [bannerBox, createBox, manageBox] = await Promise.all([
          banner.boundingBox(),
          create.boundingBox(),
          manage.boundingBox(),
        ]);
        expect(bannerBox).not.toBeNull();
        expect(createBox).not.toBeNull();
        expect(manageBox).not.toBeNull();
        expect(
          Math.abs((createBox?.y ?? 0) - (manageBox?.y ?? 99)),
        ).toBeLessThan(2);
        expect(createBox?.x ?? 0).toBeGreaterThan(
          (bannerBox?.x ?? 0) + (bannerBox?.width ?? 0) / 2,
        );
        expect(bannerBox?.height ?? 999).toBeLessThan(120);
      });
    }

    test('should not claim accounts are connected when none are', async ({
      authenticatedPage,
    }) => {
      await authenticatedPage.setViewportSize({ height: 900, width: 1440 });
      // Posts exist, but no account is connected and nothing is tracked yet
      // (genfeedai/genfeed.ai#9658).
      await mockUnmeasuredPosts(authenticatedPage, 3);
      await authenticatedPage.route(BRAND_ANALYTICS, async (route) => {
        await route.fulfill({
          body: JSON.stringify({
            data: {
              attributes: {
                activePlatforms: [],
                avgEngagementRate: 0,
                engagementGrowth: 0,
                totalCredentialsConnected: 0,
                totalEngagement: 0,
                totalPosts: 3,
                totalViews: 0,
                viewsGrowth: 0,
              } satisfies Partial<IAnalytics>,
              id: 'brand-1',
              type: 'analytic',
            },
          }),
          contentType: 'application/json',
          status: 200,
        });
      });
      await authenticatedPage.route(ANALYTICS_TIMESERIES, async (route) => {
        await route.fulfill({
          body: JSON.stringify({ data: [] }),
          contentType: 'application/json',
          status: 200,
        });
      });

      await authenticatedPage.goto(OVERVIEW_ROUTE);

      const banner = authenticatedPage
        .getByRole('status')
        .filter({ hasText: 'No accounts connected' });
      await expect(banner).toBeVisible();
      await expect(banner).toContainText(
        'No social accounts are connected yet.',
      );
      await expect(
        banner.getByRole('link', { name: 'Connect accounts' }),
      ).toBeVisible();
      // Case-sensitive: the zero-account copy reads "…accounts are connected yet".
      await expect(
        authenticatedPage.getByText(/Accounts are connected, but/),
      ).toHaveCount(0);

      // The empty trend chart keeps its full frame, with the ghost preview
      // and the explained next step inside it, not a collapsed blank sliver.
      const emptyChart = authenticatedPage.locator(
        '[data-slot="chart-empty-state"]',
      );
      await expect(emptyChart).toBeVisible();
      await expect(
        emptyChart.getByText(
          'Trend lines will appear here once performance data lands',
        ),
      ).toBeVisible();
      await expect(
        emptyChart.locator('[data-slot="chart-ghost"]'),
      ).toBeVisible();
      const chartBox = await emptyChart.boundingBox();
      expect(chartBox?.height ?? 0).toBeGreaterThanOrEqual(280);
    });

    test('should show engagement metrics', async ({ authenticatedPage }) => {
      const analyticsPage = new AnalyticsPage(authenticatedPage);
      const kpiRequests = await mockOverviewData(authenticatedPage);

      await authenticatedPage.goto(OVERVIEW_ROUTE);
      await analyticsPage.waitForPageLoad();
      await assertNoErrorBoundaryFallback(authenticatedPage, OVERVIEW_ROUTE);

      await expect(
        authenticatedPage.getByText(
          '18 of 18 destinations report view gains.',
          {
            exact: false,
          },
        ),
      ).toBeVisible();
      await expect(kpiCard(authenticatedPage, 'Posts published')).toContainText(
        '18',
      );
      const views = kpiCard(authenticatedPage, 'Measured views');
      await expect(views).toContainText('12450');
      await expect(views).toContainText('+21%');
      const engagement = kpiCard(authenticatedPage, 'Measured engagement');
      // 640 + 96 + 60 + 28 = 824; 824 / 12450 = 6.62%.
      await expect(engagement).toContainText('824');
      await expect(engagement).toContainText('+16%');
      await expect(
        kpiCard(authenticatedPage, 'Engagement / measured views'),
      ).toContainText('6.62%');
      await expect(kpiCard(authenticatedPage, 'Accounts')).toContainText('3');
      await expect(
        kpiCard(authenticatedPage, 'Active Platforms'),
      ).toContainText('2');
      await expect(
        authenticatedPage.getByText('Connect accounts to see analytics'),
      ).toHaveCount(0);
      expect(kpiRequests.length).toBeGreaterThan(0);
    });

    test('should display charts', async ({ authenticatedPage }) => {
      const analyticsPage = new AnalyticsPage(authenticatedPage);
      await mockOverviewData(authenticatedPage);

      await authenticatedPage.goto(OVERVIEW_ROUTE);
      await analyticsPage.waitForPageLoad();
      await assertNoErrorBoundaryFallback(authenticatedPage, OVERVIEW_ROUTE);

      const chartCard = authenticatedPage.getByTestId(
        'analytics-overview-timeseries',
      );
      await expect(chartCard).toBeVisible();
      await expect(chartCard).toContainText(
        'Posts views by platform over time',
      );
      await expect(
        chartCard.getByRole('button', { exact: true, name: 'Instagram' }),
      ).toBeVisible();
      await expect(
        chartCard.getByRole('button', { exact: true, name: 'TikTok' }),
      ).toBeVisible();
      await expect(chartCard.locator('svg.recharts-surface')).toBeVisible();
      await expect(
        authenticatedPage.getByText('No performance trends yet'),
      ).toHaveCount(0);
      await expect(
        authenticatedPage.getByText(
          'Trend lines will appear here once performance data lands',
        ),
      ).toHaveCount(0);
    });
  });

  test.describe('Navigation', () => {
    test('should navigate between analytics tabs', async ({
      authenticatedPage,
    }) => {
      const analyticsPage = new AnalyticsPage(authenticatedPage);
      await mockOverviewData(authenticatedPage);

      await analyticsPage.goto();
      await analyticsPage.waitForPageLoad();
      await assertNoErrorBoundaryFallback(authenticatedPage, analyticsPage.url);
      await expect(kpiCard(authenticatedPage, 'Posts published')).toContainText(
        '18',
      );

      await analyticsPage.navigateToHooks();
      await expect(authenticatedPage).toHaveURL(/analytics\/hooks/);
      await analyticsPage.waitForPageLoad();
      await expect(analyticsPage.breadcrumbLeaf('Hooks')).toBeVisible();
      await expect(
        analyticsPage.sectionHeading('Post hook breakdown'),
      ).toBeVisible();
      await assertNoErrorBoundaryFallback(
        authenticatedPage,
        brandPath('/analytics/hooks'),
      );

      await analyticsPage.navigateToInsights();
      await expect(authenticatedPage).toHaveURL(/analytics\/insights/);
      await analyticsPage.waitForPageLoad();
      await expect(analyticsPage.breadcrumbLeaf('Insights')).toBeVisible();
      await expect(analyticsPage.insightsListCard).toBeVisible();
      await assertNoErrorBoundaryFallback(
        authenticatedPage,
        brandPath('/analytics/insights'),
      );

      // Overview preserves the brand scope of the Hooks and Insights routes.
      await analyticsPage.navigateToOverview();
      await expect
        .poll(() => new URL(authenticatedPage.url()).pathname)
        .toBe(OVERVIEW_ROUTE);
      await analyticsPage.waitForPageLoad();
      await expect(kpiCard(authenticatedPage, 'Posts published')).toContainText(
        '18',
      );
      await expect(kpiCard(authenticatedPage, 'Measured views')).toContainText(
        '12450',
      );
      await expect(
        kpiCard(authenticatedPage, 'Measured engagement'),
      ).toContainText('824');
      await assertNoErrorBoundaryFallback(authenticatedPage, OVERVIEW_ROUTE);
      // A URL-pattern check alone would still pass on an "Organization
      // unavailable" fallback (its suggested link also contains "trends" in
      // the path), so also assert the real surface rendered and that no
      // ErrorBoundary fired. Each step waits for its own page to settle
      // (`waitForPageLoad`) before the next click, since these are
      // client-side transitions racing the analytics section's per-page
      // data fetches under parallel load.
      await analyticsPage.navigateToTrends();
      await expect(authenticatedPage).toHaveURL(/discovery\/trends/);
      await analyticsPage.waitForPageLoad();
      await expect(
        analyticsPage.sectionHeading('Social Media Trends'),
      ).toBeVisible();
      await assertNoErrorBoundaryFallback(
        authenticatedPage,
        brandPath(APP_ROUTES.DISCOVERY.TRENDS),
      );
    });

    test('should display the organization-wide overview', async ({
      authenticatedPage,
    }) => {
      const analyticsPage = new AnalyticsPage(authenticatedPage);
      const route = orgPath(APP_ROUTES.ANALYTICS.OVERVIEW);
      await mockOverviewData(authenticatedPage, ORGANIZATION_ANALYTICS);
      await mockOrganizationOverviewData(authenticatedPage);

      await authenticatedPage.goto(route);
      await expect
        .poll(() => new URL(authenticatedPage.url()).pathname)
        .toBe(route);
      await analyticsPage.waitForPageLoad();
      await expect(
        analyticsPage.sectionHeading('Organization Analytics'),
      ).toBeVisible();
      const orgMetrics = authenticatedPage.getByRole('region', {
        name: 'Organization metrics',
      });
      await expect(orgMetrics).toContainText('Total Posts');
      await expect(orgMetrics).toContainText('18');
      await expect(
        authenticatedPage
          .locator('main table tbody tr')
          .filter({ hasText: 'Brand 1' }),
      ).toHaveCount(1);
      await assertNoErrorBoundaryFallback(authenticatedPage, route);
    });

    test('should display trends page', async ({ authenticatedPage }) => {
      const analyticsPage = new AnalyticsPage(authenticatedPage);
      const route = brandPath(APP_ROUTES.DISCOVERY.TRENDS);

      await analyticsPage.gotoSection('trends');

      await expect(authenticatedPage).toHaveURL(/trends/);
      await expect(
        analyticsPage.sectionHeading('Social Media Trends'),
      ).toBeVisible();
      await assertNoErrorBoundaryFallback(authenticatedPage, route);
    });

    test('should display hooks page', async ({ authenticatedPage }) => {
      const analyticsPage = new AnalyticsPage(authenticatedPage);
      const route = brandPath('/analytics/hooks');

      await analyticsPage.gotoSection('hooks');

      await expect(authenticatedPage).toHaveURL(/hooks/);
      await expect(analyticsPage.breadcrumbLeaf('Hooks')).toBeVisible();
      await expect(
        analyticsPage.sectionHeading('Post hook breakdown'),
      ).toBeVisible();
      await assertNoErrorBoundaryFallback(authenticatedPage, route);
    });

    test('should display insights page', async ({ authenticatedPage }) => {
      const analyticsPage = new AnalyticsPage(authenticatedPage);
      const route = brandPath('/analytics/insights');

      await analyticsPage.gotoSection('insights');

      await expect(authenticatedPage).toHaveURL(/insights/);
      await expect(analyticsPage.breadcrumbLeaf('Insights')).toBeVisible();
      await expect(analyticsPage.insightsListCard).toBeVisible();
      await assertNoErrorBoundaryFallback(authenticatedPage, route);
    });
  });

  test.describe('Filters', () => {
    test('should filter by date range', async ({ authenticatedPage }) => {
      const analyticsPage = new AnalyticsPage(authenticatedPage);
      const kpiRequests = await mockOverviewData(authenticatedPage);

      await authenticatedPage.goto(OVERVIEW_ROUTE);
      await analyticsPage.waitForPageLoad();
      await assertNoErrorBoundaryFallback(authenticatedPage, OVERVIEW_ROUTE);

      // The layout's `FormDateRangePicker` defaults to the last 7 days and
      // mirrors the range into the URL.
      await expect(authenticatedPage).toHaveURL(/startDate=.+&endDate=/);
      const initialRange = dateParams(authenticatedPage.url());
      expect(daysBetween(initialRange.startDate, initialRange.endDate)).toBe(6);

      await analyticsPage.selectDateRangePreset(30);

      await expect
        .poll(() => dateParams(authenticatedPage.url()).startDate)
        .not.toBe(initialRange.startDate);
      const nextRange = dateParams(authenticatedPage.url());
      expect(nextRange.endDate).toBe(initialRange.endDate);
      expect(daysBetween(nextRange.startDate, nextRange.endDate)).toBe(29);

      // The KPIs are re-requested for the new range.
      await expect
        .poll(() =>
          kpiRequests.some(
            (url) => dateParams(url).startDate === nextRange.startDate,
          ),
        )
        .toBe(true);
      await assertNoErrorBoundaryFallback(authenticatedPage, OVERVIEW_ROUTE);
    });

    test('should highlight every day of a custom range and apply it on Apply', async ({
      authenticatedPage,
    }) => {
      const analyticsPage = new AnalyticsPage(authenticatedPage);
      await mockOverviewData(authenticatedPage);

      await authenticatedPage.goto(OVERVIEW_ROUTE);
      await analyticsPage.waitForPageLoad();
      // The picker mirrors its default range into the URL once it mounts.
      await expect(authenticatedPage).toHaveURL(/startDate=.+&endDate=/);
      const initialRange = dateParams(authenticatedPage.url());

      await analyticsPage.dateRangeSelector.click();
      // The first of the two months is always fully in the past, and its 10th
      // to 13th are never outside days.
      const month = authenticatedPage.getByRole('grid').first();
      await month.getByRole('button', { name: /10th,/ }).click();
      await month.getByRole('button', { name: /13th,/ }).click();

      const cellOf = (name: RegExp) =>
        month.getByRole('gridcell').filter({
          has: authenticatedPage.getByRole('button', { name }),
        });
      await expect(cellOf(/10th,/)).toHaveAttribute('aria-selected', 'true');
      await expect(cellOf(/11th,/)).toHaveAttribute('aria-selected', 'true');
      await expect(cellOf(/12th,/)).toHaveAttribute('aria-selected', 'true');
      await expect(cellOf(/13th,/)).toHaveAttribute('aria-selected', 'true');
      await expect(cellOf(/14th,/)).not.toHaveAttribute(
        'aria-selected',
        'true',
      );

      // Picking days alone changes nothing; Apply commits the range.
      expect(dateParams(authenticatedPage.url())).toEqual(initialRange);
      await authenticatedPage.getByRole('button', { name: 'Apply' }).click();

      // Wait for both endpoints together: on the 17th of any month the default
      // 7-day range already starts on the 10th, so polling startDate alone
      // resolves before Apply updates endDate.
      await expect
        .poll(() => dateParams(authenticatedPage.url()))
        .toEqual({
          endDate: expect.stringMatching(/-13$/),
          startDate: expect.stringMatching(/-10$/),
        });
      const range = dateParams(authenticatedPage.url());
      expect(daysBetween(range.startDate, range.endDate)).toBe(3);
    });
  });
});

// A sibling top-level describe, deliberately outside `Analytics Overview`:
// that describe's `beforeEach` requests the `authenticatedPage` fixture
// unconditionally, which sets the `__playwright_test` bypass cookie and a
// fabricated client-side session on the shared `context`/`page`. Nesting an
// `unauthenticatedPage` test inside it reuses that same contaminated
// `page`/`context` (Playwright fixtures are cached per test, not per
// fixture-name), so the request never actually reaches the app
// unauthenticated — proxy.ts's playwright-bypass check short-circuits before
// the session check. Compare `discovery/discovery.spec.ts`'s
// `Discovery — unauthenticated access` describe, which uses the same
// sibling-describe structure for this exact reason.
test.describe('Analytics Overview — Protected Routes', () => {
  test('should redirect unauthenticated user from trends page', async ({
    unauthenticatedPage,
  }) => {
    await unauthenticatedPage.goto(APP_ROUTES.DISCOVERY.TRENDS);

    await unauthenticatedPage.waitForURL(/\/sign-in|\/login/, {
      timeout: 15000,
    });
    expect(unauthenticatedPage.url()).toMatch(/\/sign-in|\/login/);
    await assertNoErrorBoundaryFallback(
      unauthenticatedPage,
      APP_ROUTES.DISCOVERY.TRENDS,
    );
  });
});
