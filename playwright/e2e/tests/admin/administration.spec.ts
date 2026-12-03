import { APP_ROUTES } from '@genfeedai/contracts/constants';
import { expect, test } from '../../fixtures/auth.fixture';
import { assertRouteRenders, tryClick } from '../../utils/route-assertions';

/**
 * E2E route + interaction coverage for the Admin Administration section.
 *
 * Uses the adminPage fixture (admin role). Auth, Better Auth, and all API calls are
 * mocked; unknown local API routes auto-return empty collections, so each page
 * renders without per-route mocks. Interactions are best-effort via tryClick.
 */
test.describe('Admin Administration', () => {
  test.setTimeout(60_000);

  const routes = [
    APP_ROUTES.ADMIN.PLATFORM.ANNOUNCEMENTS,
    APP_ROUTES.ADMIN.CUSTOMERS.AFFILIATE_REWARDS,
    APP_ROUTES.ADMIN.CUSTOMERS.USERS,
    APP_ROUTES.ADMIN.PLATFORM.ROLES,
    APP_ROUTES.ADMIN.CUSTOMERS.SUBSCRIPTIONS,
    APP_ROUTES.ADMIN.PLATFORM.SYSTEM_EMAILS,
  ];

  for (const route of routes) {
    test(`renders ${route}`, async ({ adminPage }) => {
      await assertRouteRenders(adminPage, route);
    });
  }

  test('user detail shows the onboarding status as a badge', async ({
    adminPage,
  }) => {
    // The pattern also matches the page URL itself, so only API calls are
    // answered here; the document navigation goes on to the app.
    await adminPage.route('**/users/user-e2e-1', (route) =>
      route.request().resourceType() === 'document'
        ? route.fallback()
        : route.fulfill({
            json: {
              data: {
                attributes: {
                  email: 'ada@example.com',
                  handle: 'ada',
                  isOnboardingCompleted: false,
                  name: 'Ada Lovelace',
                },
                id: 'user-e2e-1',
                type: 'user',
              },
            },
          }),
    );

    await assertRouteRenders(
      adminPage,
      `${APP_ROUTES.ADMIN.CUSTOMERS.USERS}/user-e2e-1`,
    );

    const status = adminPage.getByRole('main').getByText('In progress');
    await expect(status).toBeVisible();
    await expect(status).toHaveAttribute('data-slot', 'badge');
  });

  test('user detail lets an admin unban a banned user', async ({
    adminPage,
  }) => {
    const userPath = '**/users/user-e2e-2';
    const userBody = (isBanned: boolean) => ({
      data: {
        attributes: {
          banReason: isBanned ? 'Prompt abuse' : null,
          banned: isBanned,
          email: 'grace@example.com',
          handle: 'grace',
          isOnboardingCompleted: true,
          name: 'Grace Hopper',
        },
        id: 'user-e2e-2',
        type: 'user',
      },
    });

    await adminPage.route(userPath, (route) =>
      route.request().resourceType() === 'document'
        ? route.fallback()
        : route.fulfill({ json: userBody(true) }),
    );
    await adminPage.route('**/users/user-e2e-2/unban', (route) =>
      route.fulfill({ json: userBody(false) }),
    );

    await assertRouteRenders(
      adminPage,
      `${APP_ROUTES.ADMIN.CUSTOMERS.USERS}/user-e2e-2`,
    );

    const main = adminPage.getByRole('main');
    await expect(main.getByText('Banned').first()).toBeVisible();
    await expect(main.getByText('Prompt abuse')).toBeVisible();

    await main.getByRole('button', { name: 'Unban user' }).click();

    await expect(main.getByRole('button', { name: 'Ban user' })).toBeVisible();
  });

  test('users list sends the standing filter to the API', async ({
    adminPage,
  }) => {
    const requestedUrls: string[] = [];
    adminPage.on('request', (request) => requestedUrls.push(request.url()));

    await assertRouteRenders(
      adminPage,
      `${APP_ROUTES.ADMIN.CUSTOMERS.USERS}?standing=banned`,
    );

    expect(
      requestedUrls.some(
        (url) => url.includes('/users?') && url.includes('standing=banned'),
      ),
    ).toBe(true);
  });

  test('announcements view stays interactive', async ({ adminPage }) => {
    await assertRouteRenders(
      adminPage,
      APP_ROUTES.ADMIN.PLATFORM.ANNOUNCEMENTS,
    );
    await tryClick(adminPage, 'button');
    await expect(adminPage.locator('body')).toBeVisible();
  });

  test('roles view stays interactive', async ({ adminPage }) => {
    await assertRouteRenders(adminPage, APP_ROUTES.ADMIN.PLATFORM.ROLES);
    await tryClick(adminPage, '[role="radio"]');
    await tryClick(adminPage, 'button');
    await expect(adminPage.locator('body')).toBeVisible();
  });
});
