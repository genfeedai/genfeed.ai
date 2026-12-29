import type { Page } from '@playwright/test';
import { createPlaywrightApiRoutePattern } from '../../config/environment';
import {
  mockActiveSubscription,
  mockAnalyticsData,
} from '../../fixtures/api-mocks.fixture';
import { expect, test } from '../../fixtures/auth.fixture';
import { DashboardPage } from '../../pages/dashboard.page';
import {
  BLOCK_SHIFT_BUDGET_PX,
  holdRequests,
} from '../../utils/block-skeleton-helpers';

const BOOT_RECORD_KEY = 'genfeed:boot:v2';
const MOCK_USER_ID = 'mock-user-id-e2e-test';
const MEMBERSHIP = createPlaywrightApiRoutePattern('organizations');

const isApiRead = (url: URL): boolean => url.pathname.startsWith('/v1/');

async function storedBootRecord(page: Page): Promise<string | null> {
  return await page.evaluate(
    (key) => window.localStorage.getItem(key),
    BOOT_RECORD_KEY,
  );
}

/** An earlier version of the app left this record on the device. */
async function storeBootRecord(page: Page, userId: string): Promise<void> {
  await page.evaluate(
    ([key, storedUserId]) => {
      window.localStorage.setItem(
        key,
        JSON.stringify({ userId: storedUserId }),
      );
    },
    [BOOT_RECORD_KEY, userId] as const,
  );
}

/**
 * The record of the last confirmed workspace is kept on the device (epic
 * #10926, #10931). It must never outlive the member's access, and a reload
 * shows none of it as navigation until the checks have answered.
 */
test.describe('Workspace frame — boot record', () => {
  test.setTimeout(90_000);

  test('a reload draws a neutral sidebar until the API has answered', async ({
    authenticatedPage: page,
  }) => {
    await mockActiveSubscription(page, { credits: 1000, plan: 'pro' });
    await mockAnalyticsData(page);
    const dashboardPage = new DashboardPage(page);

    await dashboardPage.goto();
    await expect(page.getByTestId('app-content-shell')).toBeVisible();
    await storeBootRecord(page, MOCK_USER_ID);

    const held = await holdRequests(page, isApiRead);
    await page.reload({ waitUntil: 'domcontentloaded' });
    await held.whenHeld;

    const placeholder = page.getByTestId('workspace-frame-skeleton-sidebar');
    await expect(placeholder).toBeVisible();
    await expect(placeholder.getByRole('link')).toHaveCount(0);
    await expect(page.getByTestId('app-content-shell')).toHaveCount(0);

    held.release();
    await expect(page.getByTestId('app-content-shell')).toBeVisible();
    await expect(page.getByTestId('app-sidebar')).toBeVisible();
    await expect(placeholder).toHaveCount(0);
  });

  test('wipes the record and fetches nothing for the organization once the membership is gone', async ({
    authenticatedPage: page,
  }) => {
    await mockActiveSubscription(page, { credits: 1000, plan: 'pro' });
    await mockAnalyticsData(page);
    const dashboardPage = new DashboardPage(page);

    await dashboardPage.goto();
    await expect(page.getByTestId('app-content-shell')).toBeVisible();
    await storeBootRecord(page, MOCK_USER_ID);

    // The member was removed since the last load: the list no longer has it.
    await page.route(MEMBERSHIP, async (route) => {
      if (route.request().url().includes('mine=true')) {
        await route.fulfill({
          body: JSON.stringify([]),
          contentType: 'application/json',
          status: 200,
        });
        return;
      }
      await route.fallback();
    });
    const scopedRequests: string[] = [];
    page.on('request', (request) => {
      const url = new URL(request.url());
      if (
        isApiRead(url) &&
        (url.pathname.includes('/organizations/mock-org-id-e2e-test') ||
          url.searchParams.has('organizationId'))
      ) {
        scopedRequests.push(`${request.method()} ${url.pathname}`);
      }
    });

    await page.reload({ waitUntil: 'domcontentloaded' });

    await expect(page.getByTestId('app-content-shell')).toHaveCount(0);
    await expect(page.getByTestId('app-sidebar')).toHaveCount(0);
    await expect.poll(() => storedBootRecord(page)).toBeNull();
    expect(scopedRequests).toEqual([]);
  });

  test("wipes another user's record and draws nothing from it", async ({
    authenticatedPage: page,
  }) => {
    const dashboardPage = new DashboardPage(page);
    await mockActiveSubscription(page, { credits: 1000, plan: 'pro' });
    await mockAnalyticsData(page);
    await dashboardPage.goto();
    await expect(page.getByTestId('app-content-shell')).toBeVisible();
    // Another member used this device before: the stored record is theirs.
    await storeBootRecord(page, 'someone-else');

    const held = await holdRequests(page, isApiRead);
    await page.reload({ waitUntil: 'domcontentloaded' });
    await held.whenHeld;

    await expect(page.getByTestId('workspace-frame-skeleton')).toBeVisible();
    await expect(
      page.getByTestId('workspace-frame-skeleton-sidebar').getByRole('link'),
    ).toHaveCount(0);
    await expect.poll(() => storedBootRecord(page)).toBeNull();
    held.release();
  });
});
