import { getSettingsLandingPath } from '@genfeedai/contracts/constants';
import type { Locator, Page, Route } from '@playwright/test';
import { createPlaywrightMockApiRoutePattern } from '../../config/environment';
import { mockActiveSubscription } from '../../fixtures/api-mocks.fixture';
import { expect, test } from '../../fixtures/auth.fixture';
import { generateMockBrand } from '../../utils/api-interceptor';
import { brandPath, orgPath } from '../../utils/app-chrome';

/**
 * One way to manage a brand's accounts: Settings > Accounts, and the same
 * table and account page inside a brand's details on Settings > Brands.
 */
const CREDENTIAL_ID = 'credential-x-1';
const PROFILE_URL = 'https://x.com/samplestudio';

const HEALTH = {
  credentialId: CREDENTIAL_ID,
  label: 'Sample Studio',
  platform: 'twitter',
  riskLevel: 'medium',
  score: 56,
  signals: {
    connectedDays: 6,
    profileSignals: 2,
    publishedPosts: 3,
    recentFailures: 0,
  },
  state: 'warming',
  thresholds: {
    maxRecentFailures: 0,
    minConnectedDays: 10,
    minProfileSignals: 2,
    minPublishedPosts: 4,
  },
};

const ENROLLMENT = {
  blueprintId: 'social-warmup.twitter',
  blueprintVersion: 1,
  completedItemIds: [],
  credentialId: CREDENTIAL_ID,
  currentPhaseId: 'profile-and-topic-consumption',
  events: [],
  hasPartialScopes: false,
  isCredentialConnected: true,
  signals: [],
  startedAt: '2026-08-08T10:00:00.000Z',
  state: 'IN_PROGRESS',
};

async function mockBrandWithXAccount(page: Page): Promise<void> {
  const brand = generateMockBrand({
    credentials: [
      {
        externalAvatar: null,
        externalHandle: 'samplestudio',
        externalId: 'x-user-1',
        externalName: 'Sample Studio',
        externalUrl: PROFILE_URL,
        id: CREDENTIAL_ID,
        isConnected: true,
        isDeleted: false,
        label: 'Sample Studio',
        platform: 'twitter',
      },
    ],
  });
  const fulfillBrand = async (route: Route): Promise<void> => {
    if (route.request().method() !== 'GET') {
      await route.fallback();
      return;
    }
    await route.fulfill({
      json: { data: { attributes: brand, id: brand.id, type: 'brand' } },
    });
  };

  await page.route(
    createPlaywrightMockApiRoutePattern('brands/slug'),
    fulfillBrand,
  );
  await page.route(
    createPlaywrightMockApiRoutePattern('brands/brand-1(?:\\?|$)'),
    fulfillBrand,
  );
  await page.route(createPlaywrightMockApiRoutePattern('brands\\?'), (route) =>
    route.fulfill({
      json: {
        data: [{ attributes: brand, id: brand.id, type: 'brand' }],
        links: { pagination: { limit: 20, page: 1, pages: 1, total: 1 } },
      },
    }),
  );
  await page.route('**/posting-times', (route) =>
    route.fulfill({
      json: {
        times: [
          { hour: 9, minute: 0 },
          { hour: 17, minute: 30 },
        ],
      },
    }),
  );
  await page.route('**/account-health**', (route) =>
    route.fulfill({ json: [HEALTH] }),
  );
  await page.route('**/social-warmup-enrollments**', (route) =>
    route.fulfill({
      json: {
        data: [
          {
            attributes: ENROLLMENT,
            id: 'enrollment-1',
            type: 'social-warmup-enrollment',
          },
        ],
      },
    }),
  );
}

async function openAccount(scope: Locator): Promise<Locator> {
  await scope
    .getByRole('button', { name: 'Details for Sample Studio' })
    .click();
  await expect(
    scope.getByRole('link', { name: 'Open profile' }),
  ).toHaveAttribute('href', PROFILE_URL);
  await scope.getByRole('button', { name: 'Account settings' }).click();
  const account = scope.getByTestId('account-settings-page');
  await expect(account).toBeVisible();
  return account;
}

async function expectAllSections(account: Locator): Promise<void> {
  for (const name of ['Posting times', 'Import', 'Health']) {
    await expect(
      account.getByRole('region', { exact: true, name }),
    ).toBeVisible();
  }
  await expect(account.getByRole('radio')).toHaveCount(0);
  await expect(account.getByRole('tab')).toHaveCount(0);
}

async function expectNoSidewaysScroll(panel: Locator): Promise<void> {
  await expect
    .poll(() =>
      panel.evaluate((root) =>
        [root, ...root.querySelectorAll('.overflow-x-auto')].every(
          (node) => node.scrollWidth <= node.clientWidth,
        ),
      ),
    )
    .toBe(true);
}

test.describe('Accounts in settings', () => {
  test.beforeEach(async ({ authenticatedPage: page }) => {
    await mockActiveSubscription(page, { credits: 1000, plan: 'pro' });
    await mockBrandWithXAccount(page);
  });

  test('shows an account on one page, with the blueprint in a view menu', async ({
    authenticatedPage: page,
  }) => {
    await page.goto(brandPath(getSettingsLandingPath('brand/accounts')), {
      waitUntil: 'domcontentloaded',
    });
    const account = await openAccount(page.getByTestId('settings-modal'));
    await expectAllSections(account);

    await account.getByRole('button', { name: 'View: Today' }).click();
    await page.getByRole('menuitemradio', { name: 'Full blueprint' }).click();
    await expect(
      account.getByRole('button', { name: 'View: Full blueprint' }),
    ).toBeVisible();
  });

  test('starts a warm-up plan only when the person asks for one', async ({
    authenticatedPage: page,
  }) => {
    const plan = {
      attributes: ENROLLMENT,
      id: 'enrollment-1',
      type: 'social-warmup-enrollment',
    };
    let starts = 0;
    await page.route('**/social-warmup-enrollments**', async (route) => {
      if (route.request().method() === 'POST') {
        starts += 1;
        await route.fulfill({ json: { data: plan } });
        return;
      }
      await route.fulfill({ json: { data: starts > 0 ? [plan] : [] } });
    });
    await page.goto(brandPath(getSettingsLandingPath('brand/accounts')), {
      waitUntil: 'domcontentloaded',
    });
    const account = await openAccount(page.getByTestId('settings-modal'));
    const health = account.getByRole('region', { exact: true, name: 'Health' });
    const start = health.getByRole('button', { name: 'Start warm-up plan' });

    await expect(health.getByText('Score 56')).toBeVisible();
    await expect(start).toBeVisible();
    expect(starts).toBe(0);

    await start.click();
    await expect(
      health.getByRole('button', { name: 'View: Today' }),
    ).toBeVisible();
    expect(starts).toBe(1);
  });

  for (const [size, viewport] of [
    ['a desktop', { height: 1000, width: 1440 }],
    ['a phone', { height: 844, width: 390 }],
  ] as const) {
    test(`manages the same accounts from a brand's details on ${size}`, async ({
      authenticatedPage: page,
    }) => {
      await page.setViewportSize(viewport);
      await page.goto(orgPath(getSettingsLandingPath('organization/brands')), {
        waitUntil: 'domcontentloaded',
      });
      const window = page.getByTestId('settings-modal');
      // The edge of the cell: its middle, like the platforms badge, is a link.
      await window
        .getByRole('cell')
        .filter({ hasText: '@brand-1' })
        .click({ position: { x: 4, y: 4 } });

      const accounts = page.getByTestId('brand-accounts-panel');
      await expect(
        accounts.getByRole('button', { name: 'Details for Sample Studio' }),
      ).toBeVisible();
      await expectNoSidewaysScroll(accounts);
      const account = await openAccount(accounts);
      await expectAllSections(account);
      await expectNoSidewaysScroll(accounts);

      await accounts.getByRole('button', { name: 'Accounts' }).click();
      await expect(account).toHaveCount(0);
      await expect(
        accounts.getByRole('button', { name: 'Details for Sample Studio' }),
      ).toBeVisible();
    });
  }
});
