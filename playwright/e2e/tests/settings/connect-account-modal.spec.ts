import { getSettingsLandingPath } from '@genfeedai/contracts/constants';
import type { Page, Route } from '@playwright/test';
import { createPlaywrightMockApiRoutePattern } from '../../config/environment';
import { mockActiveSubscription } from '../../fixtures/api-mocks.fixture';
import { expect, test } from '../../fixtures/auth.fixture';
import { generateMockBrand } from '../../utils/api-interceptor';
import { brandPath } from '../../utils/app-chrome';
import { assertNoErrorBoundaryFallback } from '../../utils/route-assertions';

/**
 * E2E tests for Connect account on the Accounts page of the Settings
 * modal. It opens as a page in place of the accounts table, never as a
 * dialog over the modal.
 *
 * CRITICAL: All tests use mocked API responses.
 * No real backend calls occur during tests.
 */
const CONNECTED_ACCOUNTS_ROUTE = brandPath(
  getSettingsLandingPath('brand/accounts'),
);

/** Brand with one live X account, so its tile shows the connected state. */
async function mockBrandWithXAccount(page: Page): Promise<void> {
  const brand = generateMockBrand({
    credentials: [
      {
        externalAvatar: null,
        externalHandle: 'genfeedai',
        externalId: 'x-user-1',
        externalName: 'Genfeed',
        id: 'credential-x-1',
        isConnected: true,
        isDeleted: false,
        label: 'Genfeed',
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
      body: JSON.stringify({
        data: { attributes: brand, id: brand.id, type: 'brand' },
      }),
      contentType: 'application/json',
      status: 200,
    });
  };

  await page.route(
    createPlaywrightMockApiRoutePattern('brands/slug'),
    fulfillBrand,
  );
  await page.route(
    createPlaywrightMockApiRoutePattern('brands/brand-1$'),
    fulfillBrand,
  );
}

/** The Connect account page inside the Settings modal. */
function connectAccountPage(page: Page) {
  return page.getByRole('region', { name: 'Connect account' });
}

test.describe('Connect account page', () => {
  test.beforeEach(async ({ authenticatedPage }) => {
    await mockActiveSubscription(authenticatedPage, {
      credits: 1000,
      plan: 'pro',
    });
    await mockBrandWithXAccount(authenticatedPage);
    await authenticatedPage.goto(CONNECTED_ACCOUNTS_ROUTE, {
      timeout: 60000,
      waitUntil: 'domcontentloaded',
    });
    await assertNoErrorBoundaryFallback(
      authenticatedPage,
      CONNECTED_ACCOUNTS_ROUTE,
    );
    await authenticatedPage
      .getByRole('button', { name: 'Connect account' })
      .first()
      .click();
  });

  test('replaces the accounts table inside the Settings modal, never a dialog on top', async ({
    authenticatedPage,
  }) => {
    await expect(connectAccountPage(authenticatedPage)).toBeVisible();
    await expect(authenticatedPage.getByRole('dialog')).toHaveCount(1);
    await expect(authenticatedPage.getByRole('table')).toBeHidden();

    await authenticatedPage.getByRole('button', { name: 'Back' }).click();
    await expect(connectAccountPage(authenticatedPage)).toHaveCount(0);
    await expect(
      authenticatedPage
        .getByRole('button', { name: 'Connect account' })
        .first(),
    ).toBeVisible();
  });

  test('lists platforms by category as tiles, with X instead of Twitter', async ({
    authenticatedPage,
  }) => {
    const dialog = connectAccountPage(authenticatedPage);

    await expect(dialog).toBeVisible();
    await expect(dialog.getByText('Social networks')).toBeVisible();
    await expect(dialog.getByText('Video')).toBeVisible();
    await expect(dialog.getByText('Instagram')).toBeVisible();
    await expect(dialog.getByText('Bluesky')).toBeVisible();
    await expect(dialog.getByText('Twitter')).toHaveCount(0);
  });

  test('marks a platform that already has an account as connected', async ({
    authenticatedPage,
  }) => {
    const dialog = connectAccountPage(authenticatedPage);

    await expect(dialog.getByText('1 connected')).toBeVisible();
    await expect(dialog.getByText('X', { exact: true })).toBeVisible();
  });

  test('narrows the tiles with search and explains an empty result', async ({
    authenticatedPage,
  }) => {
    const dialog = connectAccountPage(authenticatedPage);
    const search = dialog.getByRole('textbox', { name: 'Search platforms' });

    await search.fill('youtube');
    await expect(dialog.getByText('YouTube')).toBeVisible();
    await expect(dialog.getByText('Instagram')).toHaveCount(0);

    await search.fill('no-such-platform');
    await expect(dialog.getByText('No platforms found.')).toBeVisible();
  });

  test('offers post import inline after account verification', async ({
    authenticatedPage,
  }) => {
    const importRoute = createPlaywrightMockApiRoutePattern(
      'social-sources/history-import',
    );
    await authenticatedPage.route(importRoute, (route) =>
      route.fulfill({ json: { status: 'scheduled' }, status: 202 }),
    );
    await authenticatedPage.goto(
      `${CONNECTED_ACCOUNTS_ROUTE}&historyImportCredentialId=credential-x-1`,
    );

    await expect(
      authenticatedPage.getByText('Import existing posts?'),
    ).toBeVisible();
    // The Settings modal stays open on the accounts table; the Connect
    // account page is closed.
    await expect(connectAccountPage(authenticatedPage)).toHaveCount(0);
    await expect(
      authenticatedPage
        .getByRole('button', { name: 'Connect account' })
        .first(),
    ).toBeEnabled();

    const importRequest = authenticatedPage.waitForRequest(importRoute);
    await authenticatedPage
      .getByRole('button', { name: 'Import posts' })
      .click();

    expect((await importRequest).postDataJSON()).toEqual({
      credentialId: 'credential-x-1',
    });
    await expect(
      authenticatedPage.getByText(
        'Import queued. It will finish in the background.',
      ),
    ).toBeVisible();
    await expect(
      authenticatedPage.getByText('Import existing posts?'),
    ).toHaveCount(0);
    await expect(authenticatedPage).toHaveURL(
      (url) => !url.searchParams.has('historyImportCredentialId'),
    );
  });

  test('lists Discord and Slack under Messaging and starts the provider consent screen', async ({
    authenticatedPage,
  }) => {
    const connectRequests: string[] = [];
    for (const service of ['discord', 'slack']) {
      await authenticatedPage.route(
        createPlaywrightMockApiRoutePattern(`services/${service}/connect$`),
        async (route) => {
          connectRequests.push(service);
          await route.fulfill({
            body: JSON.stringify({
              data: {
                attributes: { url: 'about:blank' },
                id: `credential-${service}-1`,
                type: 'credential',
              },
            }),
            contentType: 'application/json',
            status: 200,
          });
        },
      );
    }
    const dialog = connectAccountPage(authenticatedPage);

    await expect(dialog.getByText('Messaging')).toBeVisible();
    await expect(dialog.getByRole('button', { name: /Discord/ })).toBeVisible();
    await expect(dialog.getByRole('button', { name: /Slack/ })).toBeVisible();

    await dialog.getByRole('button', { name: /Discord/ }).click();

    await expect.poll(() => connectRequests).toEqual(['discord']);
  });

  test('connects Telegram from an add-bot link, never a pasted token', async ({
    authenticatedPage,
  }) => {
    const connectRequests: string[] = [];
    await authenticatedPage.route(
      createPlaywrightMockApiRoutePattern('services/telegram/connect$'),
      async (route) => {
        connectRequests.push(route.request().url());
        await route.fulfill({
          body: JSON.stringify({
            data: {
              attributes: { url: 'about:blank' },
              id: 'credential-telegram-1',
              type: 'credential',
            },
          }),
          contentType: 'application/json',
          status: 200,
        });
      },
    );
    const dialog = connectAccountPage(authenticatedPage);

    await expect(
      dialog.getByRole('button', { name: /Telegram/ }),
    ).toBeVisible();
    await dialog.getByRole('button', { name: /Telegram/ }).click();

    await expect.poll(() => connectRequests).toHaveLength(1);
    await expect(
      authenticatedPage.getByRole('textbox', { name: /token/i }),
    ).toHaveCount(0);
  });

  test('lists Ghost under Publishing and connects it with a site URL and Admin API key', async ({
    authenticatedPage,
  }, testInfo) => {
    let connectBody: Record<string, string> | null = null;
    await authenticatedPage.route(
      createPlaywrightMockApiRoutePattern('services/ghost/connect$'),
      async (route) => {
        connectBody = route.request().postDataJSON();
        await route.fulfill({
          body: JSON.stringify({
            data: {
              attributes: {
                externalId: 'https://example-blog.com',
                externalName: 'Example Blog',
                isConnected: true,
                platform: 'ghost',
              },
              id: 'credential-ghost-1',
              type: 'credential',
            },
          }),
          contentType: 'application/json',
          status: 200,
        });
      },
    );
    const dialog = connectAccountPage(authenticatedPage);

    await expect(dialog.getByText('Publishing')).toBeVisible();
    await authenticatedPage.screenshot({
      path: testInfo.outputPath('connect-platforms.png'),
    });
    await dialog
      .getByRole('textbox', { name: 'Search platforms' })
      .fill('ghost');
    await dialog.getByRole('button', { name: /Ghost/ }).click();

    const form = authenticatedPage.getByRole('region', {
      name: 'Connect Ghost',
    });
    await expect(form).toBeVisible();
    await authenticatedPage.screenshot({
      path: testInfo.outputPath('connect-ghost.png'),
    });
    await expect(
      form.getByRole('button', { name: 'Connect Ghost' }),
    ).toBeDisabled();

    // Back returns to the list of platforms, not to the accounts.
    await form.getByRole('button', { name: 'Back' }).click();
    await expect(dialog).toBeVisible();
    await dialog.getByRole('button', { name: /Ghost/ }).click();

    await form.getByLabel(/Site URL/).fill('https://example-blog.com');
    await form.getByLabel(/Admin API key/).fill('abc123:def456');
    await form.getByRole('button', { name: 'Connect Ghost' }).click();

    await expect(form).toBeHidden();
    await expect(dialog).toBeHidden();
    expect(connectBody).toMatchObject({
      apiKey: 'abc123:def456',
      ghostUrl: 'https://example-blog.com',
    });
  });
});

test('keeps the import offer clear of the accounts table', async ({
  authenticatedPage,
}, testInfo) => {
  await mockActiveSubscription(authenticatedPage, {
    credits: 1000,
    plan: 'pro',
  });
  await mockBrandWithXAccount(authenticatedPage);
  const url = new URL(CONNECTED_ACCOUNTS_ROUTE, 'http://localhost');
  url.searchParams.set('historyImportCredentialId', 'credential-x-1');
  await authenticatedPage.goto(`${url.pathname}${url.search}`, {
    timeout: 60000,
    waitUntil: 'domcontentloaded',
  });

  const page = authenticatedPage.getByTestId('settings-modal-page');
  const offer = page.getByRole('status').filter({ hasText: 'Import' });
  const table = page.getByRole('table');
  await expect(offer).toBeVisible();
  await expect(table).toBeVisible();
  await authenticatedPage.screenshot({
    path: testInfo.outputPath('accounts-import-offer.png'),
  });

  const offerBox = await offer.boundingBox();
  const tableBox = await table.boundingBox();
  expect(
    (tableBox?.y ?? 0) - ((offerBox?.y ?? 0) + (offerBox?.height ?? 0)),
  ).toBeGreaterThanOrEqual(12);
});
