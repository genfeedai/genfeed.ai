import { APP_ROUTES } from '@genfeedai/contracts/constants';
import { expect, test } from '../../fixtures/auth.fixture';

/**
 * A signed-in visitor without admin access must land back in the app, not on a
 * 404 wrapped in the admin rails. `__playwright_admin_denied` makes the
 * isolated build treat the mocked session as a non-superadmin.
 */
test.describe('Admin access without superadmin', () => {
  test('redirects /admin pages to the workspace with no admin chrome', async ({
    authenticatedPage,
  }) => {
    await authenticatedPage.context().addCookies(
      ['127.0.0.1', 'localhost'].map((domain) => ({
        domain,
        name: '__playwright_admin_denied',
        path: '/',
        value: 'true',
      })),
    );

    await authenticatedPage.goto(APP_ROUTES.ADMIN.OVERVIEW.ROOT, {
      waitUntil: 'domcontentloaded',
    });

    await expect(authenticatedPage).not.toHaveURL(/\/admin(\/|$)/);
    await expect(
      authenticatedPage.getByTestId('app-content-shell'),
    ).toBeVisible();
    await expect(
      authenticatedPage.getByText('This page wandered off'),
    ).toHaveCount(0);
  });

  test('tells a super admin outside the allowed networks why admin is closed', async ({
    authenticatedPage,
  }) => {
    await authenticatedPage.context().addCookies(
      ['127.0.0.1', 'localhost'].map((domain) => ({
        domain,
        name: '__playwright_admin_ip_denied',
        path: '/',
        value: 'true',
      })),
    );

    await authenticatedPage.goto(APP_ROUTES.ADMIN.OVERVIEW.ROOT, {
      waitUntil: 'domcontentloaded',
    });

    await expect(authenticatedPage).toHaveURL(/\/admin\/overview/);
    await expect(
      authenticatedPage.getByText(
        'Admin access is limited to allowed networks',
      ),
    ).toBeVisible();
    await expect(authenticatedPage.getByText(/198\.51\.100\.9/)).toBeVisible();
  });
});
