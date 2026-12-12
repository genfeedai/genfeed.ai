import { createPlaywrightMockApiRoutePattern } from '../../config/environment';
import { mockAnalyticsData } from '../../fixtures/api-mocks.fixture';
import { expect, test } from '../../fixtures/auth.fixture';
import {
  expectBlockWithinShiftBudget,
  holdRequests,
  measureBlock,
} from '../../utils/block-skeleton-helpers';

const ROUTE =
  '/test-org/brand-1/analytics/overview?startDate=2026-01-02&endDate=2026-01-04';

// Account choices load independently of the visible reporting scope.
function topAccountRows() {
  return ['instagram', 'tiktok', 'youtube'].map((platform) => ({
    coverage: 1,
    evaluation: null,
    freshnessHours: 2,
    identity: {
      brandId: 'brand-1',
      brandLabel: 'Brand 1',
      connectedAt: null,
      credentialId: `cred-${platform}`,
      externalAvatar: null,
      externalHandle: `@brand_${platform}`,
      externalId: null,
      externalName: null,
      firstPublishedAt: null,
      firstTrackedAt: null,
      isConnected: true,
      label: `Brand ${platform}`,
      manageHref: '/settings',
      platform,
    },
    metrics: [
      { availability: 'observed', change: 1200, metric: 'views', value: 5400 },
    ],
    publishedPosts: 12,
  }));
}

test.use({ navigateOnSetup: false });

test.describe('Analytics overview — block skeletons', () => {
  test.setTimeout(90_000);

  test('keeps reporting selection stable while account choices load independently', async ({
    authenticatedPage: page,
  }) => {
    await mockAnalyticsData(page);
    await page.route(
      createPlaywrightMockApiRoutePattern('analytics/overview(?:\\?.*)?$'),
      (route) =>
        route.fulfill({
          json: {
            data: {
              id: 'period',
              type: 'analytics',
              attributes: {
                totalViews: 1200,
                totalEngagement: 640,
                totalPosts: 12,
                avgEngagementRate: 3.2,
                viewDestinations: 3,
                eligibleDestinations: 3,
                coveredDestinations: 3,
                publishedDestinations: 3,
                totalImpressions: 2000,
                growth: { views: 0, posts: 0, engagement: 0 },
              },
            },
          },
        }),
    );
    await page.route(
      (url) => url.pathname.endsWith('/brands/brand-1/analytics'),
      (route) =>
        route.fulfill({
          body: JSON.stringify({
            data: {
              attributes: {
                activePlatforms: ['instagram', 'tiktok'],
                avgEngagementRate: 3.2,
                totalCredentialsConnected: 2,
                totalEngagement: 640,
                totalPosts: 12,
                totalViews: 1200,
              },
              id: 'brand-1',
              type: 'analytics',
            },
          }),
          contentType: 'application/json',
          status: 200,
        }),
    );
    await page.route(
      (url) => url.pathname.endsWith('/analytics/accounts'),
      (route) =>
        route.fulfill({
          body: JSON.stringify({
            data: {
              attributes: { accounts: topAccountRows() },
              id: 'top',
              type: 'accounts',
            },
          }),
          contentType: 'application/json',
          status: 200,
        }),
    );
    const held = await holdRequests(page, (url) =>
      url.pathname.endsWith('/analytics/accounts'),
    );

    await page.goto(ROUTE, { waitUntil: 'domcontentloaded' });
    await held.whenHeld;

    const reporting = page.getByRole('group', { name: 'Reporting filters' });
    await expect(
      reporting.getByRole('button', { name: /Filters/ }),
    ).toBeVisible();
    await expect(page.getByTestId('metric-card').first()).toBeVisible();
    await expect(
      page.getByTestId('metric-card').first().locator('[data-slot="skeleton"]'),
    ).toHaveCount(0);
    const whileLoading = await measureBlock(reporting);
    const choicesLoaded = page.waitForResponse((response) =>
      new URL(response.url()).pathname.endsWith('/analytics/accounts'),
    );
    held.release();
    await choicesLoaded;
    await reporting.getByRole('button', { name: /Filters/ }).click();
    await page.getByRole('menuitem', { name: /^Account/ }).hover();
    await expect(
      page.getByRole('menuitemradio', {
        name: 'Brand instagram · instagram',
        exact: true,
      }),
    ).toBeVisible();
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');
    await expectBlockWithinShiftBudget(
      whileLoading,
      await measureBlock(reporting),
    );
  });
});
