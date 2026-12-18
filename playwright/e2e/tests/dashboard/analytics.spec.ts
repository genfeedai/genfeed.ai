import { waitRealTime } from '@e2e/utils/real-time';
import { createPublishingApprovalsRoute } from '@genfeedai/contracts/constants';
import type { Page, Route, TestInfo } from '@playwright/test';
import { createPlaywrightApiRoutePattern } from '../../config/environment';
import {
  mockActiveSubscription,
  mockAnalyticsData,
} from '../../fixtures/api-mocks.fixture';
import { expect, test } from '../../fixtures/auth.fixture';
import { DashboardPage } from '../../pages/dashboard.page';
import { brandPath } from '../../utils/app-chrome';
import { assertNoErrorBoundaryFallback } from '../../utils/route-assertions';

/** Workspace attention, activity, error isolation and cached reads. API calls are mocked. */

const BOOTSTRAP_OVERVIEW = createPlaywrightApiRoutePattern(
  'auth/bootstrap/overview',
);
const ACTIVITIES = createPlaywrightApiRoutePattern('activities\\?');

async function expectSeededAttention(
  dashboardPage: DashboardPage,
): Promise<void> {
  await expect(dashboardPage.attentionSection).toBeVisible();
  await expect(dashboardPage.attentionSection).toContainText(
    'Thumbnail direction generated',
  );
  // Workspace opens the decision page; it has no one-click approval.
  await expect(
    dashboardPage.attentionSection.getByRole('link', {
      name: 'Ready to review',
      exact: true,
    }),
  ).toHaveAttribute(
    'href',
    brandPath(createPublishingApprovalsRoute({ item: 'recent-output-2' })),
  );
  await expect(
    dashboardPage.attentionSection.getByRole('button', {
      name: 'Approve',
      exact: true,
    }),
  ).toHaveCount(0);
  await expect(dashboardPage.attentionSection).not.toContainText(
    'Launch caption approved',
  );
}

/** Registers `handler` for `pattern` and records every request it sees. */
async function interceptApi(
  page: Page,
  pattern: RegExp,
  handler: (route: Route) => Promise<void>,
): Promise<string[]> {
  const seen: string[] = [];
  await page.route(pattern, async (route) => {
    seen.push(route.request().url());
    await handler(route);
  });
  return seen;
}

async function captureEvidence(page: Page, testInfo: TestInfo, name: string) {
  const path = testInfo.outputPath(`${name}.png`);
  await page.screenshot({ path, fullPage: true });
  await testInfo.attach(name, { path, contentType: 'image/png' });
}

test.describe('Dashboard Analytics', () => {
  test.beforeEach(async ({ authenticatedPage }) => {
    await mockActiveSubscription(authenticatedPage, {
      credits: 1000,
      plan: 'pro',
    });
    await mockAnalyticsData(authenticatedPage);
  });

  test.describe('Attention queue', () => {
    test('should show actionable review items from the overview bootstrap', async ({
      authenticatedPage,
    }) => {
      const dashboardPage = new DashboardPage(authenticatedPage);

      await dashboardPage.goto();
      await assertNoErrorBoundaryFallback(authenticatedPage, dashboardPage.url);

      await expect(authenticatedPage).toHaveURL(/overview/);
      await expectSeededAttention(dashboardPage);
    });
  });

  test.describe('Activity Feed', () => {
    test('should display activity section', async ({ authenticatedPage }) => {
      const dashboardPage = new DashboardPage(authenticatedPage);

      await dashboardPage.goto();
      await assertNoErrorBoundaryFallback(authenticatedPage, dashboardPage.url);

      await expect(dashboardPage.activitySection).toBeVisible();
      await expect(dashboardPage.activitySection).toContainText(
        'Recent activity',
      );
    });

    test('should display activity items', async ({
      authenticatedPage,
    }, testInfo) => {
      const dashboardPage = new DashboardPage(authenticatedPage);

      await dashboardPage.goto();
      await assertNoErrorBoundaryFallback(authenticatedPage, dashboardPage.url);

      await expect(dashboardPage.activityItem).toHaveCount(3);
      await expect(dashboardPage.activityItem.nth(0)).toContainText(
        'Generated a video',
      );
      await expect(dashboardPage.activityItem.nth(1)).toContainText(
        'Generated an image',
      );
      await expect(dashboardPage.activityItem.nth(2)).toContainText(
        'Subscription credits',
      );
      await captureEvidence(authenticatedPage, testInfo, 'workspace-activity');
    });

    test('should show activity timestamps', async ({ authenticatedPage }) => {
      const dashboardPage = new DashboardPage(authenticatedPage);

      await dashboardPage.goto();
      await assertNoErrorBoundaryFallback(authenticatedPage, dashboardPage.url);

      // Every seeded activity has a fixed past `createdAt`, rendered by
      // `DateText` as the short date ("Nov 23, 8:27 AM", or "Nov 23, 2025"
      // for another year) — not its "Time unavailable" fallback.
      await expect(dashboardPage.activityItem).toHaveCount(3);
      for (const row of await dashboardPage.activityItem.all()) {
        await expect(row.locator('time')).toHaveText(
          /^[A-Z][a-z]{2} \d{1,2}, (\d{1,2}:\d{2} [AP]M|\d{4})$/,
        );
      }
      await expect(dashboardPage.activitySection).not.toContainText(
        'Time unavailable',
      );
    });

    test('should handle empty activity state', async ({
      authenticatedPage,
    }) => {
      const dashboardPage = new DashboardPage(authenticatedPage);

      const seen = await interceptApi(
        authenticatedPage,
        ACTIVITIES,
        async (route) => {
          await route.fulfill({
            body: JSON.stringify({
              data: [],
              meta: { page: 1, pageSize: 5, totalCount: 0 },
            }),
            contentType: 'application/json',
            status: 200,
          });
        },
      );

      await dashboardPage.goto();
      await assertNoErrorBoundaryFallback(authenticatedPage, dashboardPage.url);

      await expect(
        dashboardPage.activitySection.getByTestId('workspace-empty-state'),
      ).toHaveText('No recent activity yet.');
      await expect(dashboardPage.activityItem).toHaveCount(0);
      expect(seen.length).toBeGreaterThan(0);
    });
  });

  test.describe('Loading States', () => {
    test('should show loading state while fetching data', async ({
      authenticatedPage,
    }) => {
      const dashboardPage = new DashboardPage(authenticatedPage);

      // Hold the bootstrap request until the loading UI has been observed,
      // then hand it back to `mockAnalyticsData`'s handler.
      let release: () => void = () => {};
      const gate = new Promise<void>((resolve) => {
        release = resolve;
      });
      const seen = await interceptApi(
        authenticatedPage,
        BOOTSTRAP_OVERVIEW,
        async (route) => {
          await gate;
          await route.fallback();
        },
      );

      await authenticatedPage.goto(dashboardPage.url);

      await expect(
        dashboardPage.attentionSection.getByTestId('skeleton-card'),
      ).toBeVisible();
      await expect.poll(() => seen.length).toBeGreaterThan(0);

      release();

      await expectSeededAttention(dashboardPage);
      await assertNoErrorBoundaryFallback(authenticatedPage, dashboardPage.url);
    });

    test('should handle slow network gracefully', async ({
      authenticatedPage,
    }) => {
      const dashboardPage = new DashboardPage(authenticatedPage);

      // Delay every API call, then `route.fallback()` (not `.continue()`)
      // so the request still reaches the earlier-registered mocks —
      // `.continue()` would hit the real, non-existent backend.
      const seen = await interceptApi(
        authenticatedPage,
        createPlaywrightApiRoutePattern(),
        async (route) => {
          await waitRealTime(1500);
          await route.fallback();
        },
      );

      await dashboardPage.goto();
      await assertNoErrorBoundaryFallback(authenticatedPage, dashboardPage.url);

      await expectSeededAttention(dashboardPage);
      await expect(dashboardPage.activityItem).toHaveCount(3);
      expect(seen.some((url) => BOOTSTRAP_OVERVIEW.test(url))).toBe(true);
    });
  });

  test.describe('Error Handling', () => {
    test('should handle overview bootstrap API error', async ({
      authenticatedPage,
    }, testInfo) => {
      const dashboardPage = new DashboardPage(authenticatedPage);

      const seen = await interceptApi(
        authenticatedPage,
        BOOTSTRAP_OVERVIEW,
        async (route) => {
          await route.fulfill({
            body: JSON.stringify({
              errors: [{ title: 'Internal Server Error' }],
            }),
            contentType: 'application/json',
            status: 500,
          });
        },
      );

      await dashboardPage.goto();
      await assertNoErrorBoundaryFallback(authenticatedPage, dashboardPage.url);

      // The attention queue degrades to its inline error line instead of
      // crashing the page; the other surfaces stay available.
      const inlineError = authenticatedPage
        .getByTestId('operational-home-needs-you')
        .getByRole('alert', { includeHidden: true });
      await expect(inlineError).toContainText(
        'Approval state is temporarily unavailable.',
      );
      const debugDialog = authenticatedPage.getByRole('dialog', {
        name: 'Request failed',
      });
      if (await debugDialog.isVisible()) {
        await debugDialog
          .getByRole('button', { name: 'Close', exact: true })
          .click();
      }
      await expect(inlineError).toBeVisible();
      await expect(dashboardPage.activityItem).toHaveCount(3);
      expect(seen.length).toBeGreaterThan(0);
      await captureEvidence(
        authenticatedPage,
        testInfo,
        'workspace-review-error',
      );
    });

    test('should handle activities API error', async ({
      authenticatedPage,
    }, testInfo) => {
      const dashboardPage = new DashboardPage(authenticatedPage);

      const seen = await interceptApi(
        authenticatedPage,
        ACTIVITIES,
        async (route) => {
          await route.fulfill({
            body: JSON.stringify({
              errors: [{ title: 'Failed to fetch activities' }],
            }),
            contentType: 'application/json',
            status: 500,
          });
        },
      );

      await dashboardPage.goto();
      await assertNoErrorBoundaryFallback(authenticatedPage, dashboardPage.url);

      const inlineError = dashboardPage.activitySection.getByRole('alert', {
        includeHidden: true,
      });
      await expect(inlineError).toContainText(
        'Recent activity is temporarily unavailable.',
      );
      const debugDialog = authenticatedPage.getByRole('dialog', {
        name: 'Request failed',
      });
      if (await debugDialog.isVisible()) {
        await debugDialog
          .getByRole('button', { name: 'Close', exact: true })
          .click();
      }
      await expect(inlineError).toBeVisible();
      await expect(dashboardPage.activityItem).toHaveCount(0);
      await expectSeededAttention(dashboardPage);
      expect(seen.length).toBeGreaterThan(0);
      await captureEvidence(
        authenticatedPage,
        testInfo,
        'workspace-activity-error',
      );
    });
  });

  test.describe('Data Refresh', () => {
    test('should refresh data on page reload', async ({
      authenticatedPage,
    }) => {
      const dashboardPage = new DashboardPage(authenticatedPage);
      const seen = await interceptApi(
        authenticatedPage,
        BOOTSTRAP_OVERVIEW,
        async (route) => {
          await route.fallback();
        },
      );

      await dashboardPage.goto();
      await expectSeededAttention(dashboardPage);
      const requestsBeforeReload = seen.length;
      expect(requestsBeforeReload).toBeGreaterThan(0);

      await authenticatedPage.reload();
      await dashboardPage.waitForPageLoad();
      await assertNoErrorBoundaryFallback(authenticatedPage, dashboardPage.url);

      await expect
        .poll(() => seen.length)
        .toBeGreaterThan(requestsBeforeReload);
      await expectSeededAttention(dashboardPage);
    });
  });

  test.describe('Responsive Analytics', () => {
    test('should display analytics on mobile viewport', async ({
      authenticatedPage,
    }, testInfo) => {
      const dashboardPage = new DashboardPage(authenticatedPage);

      await authenticatedPage.setViewportSize({ height: 667, width: 375 });

      await dashboardPage.goto();
      await assertNoErrorBoundaryFallback(authenticatedPage, dashboardPage.url);

      await expectSeededAttention(dashboardPage);
      await expect(dashboardPage.activitySection).toBeVisible();
      await captureEvidence(authenticatedPage, testInfo, 'workspace-mobile');
    });

    test('should display analytics on tablet viewport', async ({
      authenticatedPage,
    }) => {
      const dashboardPage = new DashboardPage(authenticatedPage);

      await authenticatedPage.setViewportSize({ height: 1024, width: 768 });

      await dashboardPage.goto();
      await assertNoErrorBoundaryFallback(authenticatedPage, dashboardPage.url);

      await expectSeededAttention(dashboardPage);
      await expect(dashboardPage.activitySection).toBeVisible();
    });
  });
});
