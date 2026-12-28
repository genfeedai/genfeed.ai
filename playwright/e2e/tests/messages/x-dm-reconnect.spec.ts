import {
  APP_ROUTES,
  getSettingsLandingPath,
} from '@genfeedai/contracts/constants';
import type { Page } from '@playwright/test';
import { createPlaywrightMockApiRoutePattern } from '../../config/environment';
import {
  mockActiveSubscription,
  mockSelectedBrand,
} from '../../fixtures/api-mocks.fixture';
import { expect, test } from '../../fixtures/auth.fixture';
import { generateMockBrand } from '../../utils/api-interceptor';
import { brandPath } from '../../utils/app-chrome';
import { assertNoErrorBoundaryFallback } from '../../utils/route-assertions';

/**
 * X accounts connected before Genfeed requested `dm.read` keep their old
 * grant, so their DM sync cannot run. The API reports that as
 * `directMessageCapability: 'reconnect'`, and the app must ask for a
 * reconnect in Messages and on the account card instead of staying silent.
 *
 * CRITICAL: All tests use mocked API responses.
 * No real backend calls occur during tests.
 */
const CONNECTED_ACCOUNTS_ROUTE = brandPath(
  getSettingsLandingPath('brand/accounts'),
);
const MESSAGES_ROUTE = brandPath(APP_ROUTES.MESSAGES.ROOT);

const OLD_GRANT_X_ACCOUNT = {
  brandId: 'brand-1',
  directMessageCapability: 'reconnect',
  externalAvatar: null,
  externalHandle: 'genfeedai',
  externalId: 'x-user-1',
  externalName: 'Genfeed',
  id: 'credential-x-old-grant',
  isConnected: true,
  isDeleted: false,
  label: 'Genfeed',
  platform: 'twitter',
};

const DM_GRANT_X_ACCOUNT = {
  ...OLD_GRANT_X_ACCOUNT,
  directMessageCapability: 'ok',
  externalHandle: 'shipshitdev',
  externalId: 'x-user-2',
  externalName: 'Ship',
  id: 'credential-x-dm-grant',
  label: 'Ship',
};

const brand = generateMockBrand({
  credentials: [OLD_GRANT_X_ACCOUNT, DM_GRANT_X_ACCOUNT],
});

async function mockBrandWithXAccounts(page: Page): Promise<void> {
  await mockSelectedBrand(page, brand);

  await page.route(
    createPlaywrightMockApiRoutePattern(
      'credentials/[^/]+/posting-times(?:\\?.*)?$',
    ),
    async (route) => {
      await route.fulfill({ json: { times: [] } });
    },
  );

  // The account page shows the warm-up plan under Health as soon as it opens.
  await page.route('**/social-warmup-enrollments**', (route) =>
    route.fulfill({
      json: {
        data: [
          {
            attributes: {
              blueprintId: 'social-warmup.twitter',
              blueprintVersion: 1,
              completedItemIds: [],
              credentialId: OLD_GRANT_X_ACCOUNT.id,
              currentPhaseId: 'profile-and-topic-consumption',
              events: [],
              hasPartialScopes: false,
              isCredentialConnected: true,
              signals: [],
              startedAt: '2026-08-08T10:00:00.000Z',
              state: 'IN_PROGRESS',
            },
            id: 'enrollment-1',
            type: 'social-warmup-enrollment',
          },
        ],
      },
    }),
  );

  await page.route(
    createPlaywrightMockApiRoutePattern('messages'),
    async (route) => {
      if (route.request().method() !== 'GET') {
        await route.fallback();
        return;
      }

      await route.fulfill({
        body: JSON.stringify({
          data: [],
          links: { pagination: { page: 1, pages: 0, total: 0 } },
        }),
        contentType: 'application/json',
        status: 200,
      });
    },
  );
}

test.describe('Reconnect X to enable DMs', () => {
  test.beforeEach(async ({ authenticatedPage }) => {
    await mockActiveSubscription(authenticatedPage, {
      credits: 1000,
      plan: 'pro',
    });
    await mockBrandWithXAccounts(authenticatedPage);
  });

  test('flags only the X account without DM access on Accounts', async ({
    authenticatedPage,
  }) => {
    await authenticatedPage.goto(CONNECTED_ACCOUNTS_ROUTE, {
      timeout: 60000,
      waitUntil: 'domcontentloaded',
    });
    await assertNoErrorBoundaryFallback(
      authenticatedPage,
      CONNECTED_ACCOUNTS_ROUTE,
    );

    const oldGrantRow = authenticatedPage
      .getByRole('row')
      .filter({ hasText: '@genfeedai' });
    const dmGrantRow = authenticatedPage
      .getByRole('row')
      .filter({ hasText: '@shipshitdev' });

    await expect(oldGrantRow.getByText('DMs need reconnect')).toBeVisible();
    await expect(dmGrantRow.getByText('DMs need reconnect')).toHaveCount(0);

    await oldGrantRow.getByText('@genfeedai').click();
    await authenticatedPage
      .getByRole('button', { name: 'Account settings' })
      .click();

    await expect(
      authenticatedPage.getByText('Reconnect X to enable DMs'),
    ).toBeVisible();
    await expect(
      authenticatedPage.getByRole('button', { name: 'Reconnect X' }),
    ).toBeEnabled();
  });

  test('asks for the reconnect in Messages', async ({ authenticatedPage }) => {
    await authenticatedPage.goto(MESSAGES_ROUTE, {
      timeout: 60000,
      waitUntil: 'domcontentloaded',
    });
    await assertNoErrorBoundaryFallback(authenticatedPage, MESSAGES_ROUTE);

    await expect(
      authenticatedPage.getByText('Reconnect X to enable DMs'),
    ).toBeVisible();
    await expect(
      authenticatedPage.getByText(
        'This X account was connected before Genfeed asked for DM access. Reconnect it to sync direct messages.',
      ),
    ).toBeVisible();
    await expect(
      authenticatedPage.getByRole('button', { name: 'Reconnect X' }),
    ).toBeVisible();
  });
});
