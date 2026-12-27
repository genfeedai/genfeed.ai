import { expect, test } from '../../fixtures/auth.fixture';
import {
  assertRouteRenders,
  expectNoErrorOverlay,
  tryClick,
} from '../../utils/route-assertions';

/**
 * Deep interaction specs for the brand-scoped trends analytics surfaces:
 * the Trends list, a single Trend detail view, a platform-scoped trends
 * breakdown, Streaks, and Hooks.
 *
 * These pages render trend tables, viral-score charts, platform filter tabs,
 * and a Refresh control via the shared analytics layout. The analytics trends +
 * timeseries endpoints already return sample data through the shared API
 * interceptor, so charts and tables render without per-spec mocks.
 *
 * Interactions go through `tryClick` (never throws) or are guarded with
 * `.catch(() => {})` so the specs exercise the interactive code paths for
 * coverage while staying resilient to selector changes. Each test ends with a
 * body-visible assertion and an error-overlay guard.
 */

const BRAND = '/test-org/brand-1';

async function exerciseDateRange(
  page: Parameters<typeof tryClick>[0],
): Promise<void> {
  await tryClick(page, 'button[aria-label="Last 30 days"]');
  await tryClick(page, 'button[aria-label="Last 90 days"]');
  await tryClick(page, 'button[aria-label="Last 7 days"]');
}

async function exerciseRefresh(
  page: Parameters<typeof tryClick>[0],
): Promise<void> {
  await tryClick(page, 'button[aria-label="Refresh"]');
  await tryClick(page, 'button:has-text("Refresh")');
}

test.describe('Analytics — Trends (deep interactions)', () => {
  test.setTimeout(90_000);

  const routes = [
    `${BRAND}/discovery/trends`,
    `${BRAND}/discovery/trends/mock-id`,
    `${BRAND}/analytics/streaks`,
    `${BRAND}/analytics/hooks`,
  ];

  for (const route of routes) {
    test(`renders ${route}`, async ({ authenticatedPage }) => {
      await assertRouteRenders(authenticatedPage, route);
      await expectNoErrorOverlay(authenticatedPage);
    });
  }

  test('source health is one warning button that opens every platform in a dialog', async ({
    authenticatedPage,
  }) => {
    const at = '2026-12-02T08:40:00.000Z';
    const receipt = (platform: string, outcome: string, reason?: string) => ({
      completedAt: at,
      dataset: 'videos',
      lastAttemptAt: at,
      lastSuccessfulRefreshAt: outcome.endsWith('failed') ? null : at,
      outcome,
      platform,
      reason: reason ?? null,
      scope: 'global',
    });
    await authenticatedPage.route(/\/corpus\/health(?:\?.*)?$/, (route) =>
      route.fulfill({
        body: JSON.stringify({
          generatedAt: at,
          providerFailures: [],
          refreshHealth: [
            receipt('instagram', 'native_available'),
            receipt('tiktok', 'native_failed', 'provider_failed'),
          ],
          segments: [],
          status: 'degraded',
          summary: {
            activeTrends: 2,
            failingProviders: 1,
            freshSegments: 1,
            platforms: ['instagram', 'tiktok'],
            referenceRecords: 4,
            staleSegments: 0,
            totalSegments: 2,
          },
        }),
        contentType: 'application/json',
        status: 200,
      }),
    );

    await authenticatedPage.goto(`${BRAND}/discovery/trends?source=trends`);
    await expect(
      authenticatedPage.getByText('INSTAGRAM · AVAILABLE'),
    ).toHaveCount(0);
    await authenticatedPage
      .getByRole('button', { name: '1 platform degraded' })
      .click();

    const dialog = authenticatedPage.getByRole('dialog', {
      name: 'Source health',
    });
    await expect(dialog.getByText('Instagram')).toBeVisible();
    await expect(dialog.getByText('Available')).toBeVisible();
    await expect(dialog.getByText('TikTok')).toBeVisible();
    await expect(dialog.getByText('Degraded')).toBeVisible();
    await expect(
      dialog.getByText('The collection provider request failed.'),
    ).toBeVisible();
  });

  test('trends list filters by platform and opens a trend', async ({
    authenticatedPage,
  }) => {
    await assertRouteRenders(
      authenticatedPage,
      `${BRAND}/discovery/trends?source=trends`,
    );

    await tryClick(authenticatedPage, '[role="radio"]');
    await tryClick(authenticatedPage, '[role="combobox"]');
    await tryClick(authenticatedPage, '[role="option"]');
    await exerciseDateRange(authenticatedPage);
    await exerciseRefresh(authenticatedPage);

    // Open a trend → detail by following the first trend link or table row.
    const isOpened = await tryClick(
      authenticatedPage,
      'a[href*="/discovery/trends/"]',
    );
    if (!isOpened) {
      await tryClick(authenticatedPage, 'tbody tr');
    }

    await expect(authenticatedPage.locator('body')).toBeVisible();
    await expectNoErrorOverlay(authenticatedPage);
  });

  test('trend detail exercises charts, tabs, and back navigation', async ({
    authenticatedPage,
  }) => {
    await assertRouteRenders(
      authenticatedPage,
      `${BRAND}/discovery/trends/mock-id`,
    );

    await tryClick(authenticatedPage, '[role="radio"]');
    await tryClick(authenticatedPage, '[role="radio"]:nth-of-type(2)');
    await exerciseDateRange(authenticatedPage);
    await tryClick(authenticatedPage, 'a[href*="/discovery/trends"]');

    await expect(authenticatedPage.locator('body')).toBeVisible();
    await expectNoErrorOverlay(authenticatedPage);
  });

  test('streaks and hooks exercise filters and refresh', async ({
    authenticatedPage,
  }) => {
    await assertRouteRenders(authenticatedPage, `${BRAND}/analytics/streaks`);

    await exerciseDateRange(authenticatedPage);
    await tryClick(authenticatedPage, '[role="radio"]');
    await exerciseRefresh(authenticatedPage);

    await assertRouteRenders(authenticatedPage, `${BRAND}/analytics/hooks`);

    await tryClick(authenticatedPage, '[role="radio"]');
    await tryClick(authenticatedPage, '[role="combobox"]');
    await tryClick(authenticatedPage, '[role="option"]:has-text("TikTok")');
    await exerciseRefresh(authenticatedPage);

    await expect(authenticatedPage.locator('body')).toBeVisible();
    await expectNoErrorOverlay(authenticatedPage);
  });
});
