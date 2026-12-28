import {
  APP_ROUTES,
  getSettingsLandingPath,
} from '@genfeedai/contracts/constants';
import {
  mockActiveSubscription,
  mockBrandWithMedia,
} from '../../fixtures/api-mocks.fixture';
import { expect, test } from '../../fixtures/auth.fixture';
import { brandPath, orgPath } from '../../utils/app-chrome';
import { assertNoErrorBoundaryFallback } from '../../utils/route-assertions';

// Brand settings are plain pages. Profile is one list of settings rows; Links
// (website links) is its own Brand menu item. Accounts (connected
// channels) is a page of the Settings modal. Both are tables with their main button in the page header.
test.describe('Brand profile, accounts and links', () => {
  test.beforeEach(async ({ authenticatedPage }) => {
    await mockActiveSubscription(authenticatedPage, {
      credits: 1000,
      plan: 'pro',
    });
    await mockBrandWithMedia(authenticatedPage);
  });

  test('connects accounts from the Accounts page header', async ({
    authenticatedPage,
  }) => {
    const route = brandPath(getSettingsLandingPath('brand/accounts'));
    await authenticatedPage.goto(route, {
      timeout: 60000,
      waitUntil: 'domcontentloaded',
    });
    await assertNoErrorBoundaryFallback(authenticatedPage, route);

    await expect(
      authenticatedPage
        .getByRole('button', { name: 'Connect account' })
        .first(),
    ).toBeVisible({ timeout: 30000 });
    await expect(
      authenticatedPage
        .getByTestId('settings-modal')
        .getByRole('button', { name: 'Accounts' }),
    ).toBeVisible();
  });

  test('reaches the accounts from the open settings window, with no Connectors door', async ({
    authenticatedPage,
  }) => {
    const route = brandPath(APP_ROUTES.SETTINGS.PROFILE);
    await authenticatedPage.goto(route, {
      timeout: 60000,
      waitUntil: 'domcontentloaded',
    });
    await assertNoErrorBoundaryFallback(authenticatedPage, route);

    const modal = authenticatedPage.getByTestId('settings-modal');
    await expect(modal).toBeVisible({ timeout: 30000 });
    await modal.getByRole('button', { exact: true, name: 'Accounts' }).click();

    await expect(authenticatedPage).toHaveURL(/\?settings=brand%2Faccounts$/);
    await expect(
      modal.getByRole('button', { name: 'Connect account' }).first(),
    ).toBeVisible();

    await authenticatedPage.keyboard.press('Escape');
    await expect(modal).toBeHidden();
    await expect(authenticatedPage).not.toHaveURL(/settings=/);
    await expect(
      authenticatedPage.getByRole('button', { name: 'Connectors' }),
    ).toHaveCount(0);
  });

  test('adds website links from the Links page header, in a table', async ({
    authenticatedPage,
  }) => {
    const route = brandPath(APP_ROUTES.SETTINGS.LINKS);
    await authenticatedPage.goto(route, {
      timeout: 60000,
      waitUntil: 'domcontentloaded',
    });
    await assertNoErrorBoundaryFallback(authenticatedPage, route);

    await expect(
      authenticatedPage.getByRole('button', { name: 'Add link' }).first(),
    ).toBeVisible({ timeout: 30000 });
    await expect(
      authenticatedPage.getByRole('textbox', { name: 'Search links' }),
    ).toBeVisible();
    await expect(
      authenticatedPage.getByRole('button', { name: 'Refresh' }),
    ).toBeVisible();
    // With no links the table's empty state repeats the same action.
    await expect(
      authenticatedPage.getByText('No website links yet.'),
    ).toBeVisible();
  });

  test('shows the profile as one settings page with no tabs', async ({
    authenticatedPage,
  }) => {
    const route = brandPath(APP_ROUTES.SETTINGS.PROFILE);
    await authenticatedPage.goto(route, {
      timeout: 60000,
      waitUntil: 'domcontentloaded',
    });
    await assertNoErrorBoundaryFallback(authenticatedPage, route);

    await expect(authenticatedPage.getByLabel('Name')).toBeVisible({
      timeout: 30000,
    });
    await expect(authenticatedPage.getByLabel('Handle')).toBeVisible();
    await expect(authenticatedPage.getByLabel('Description')).toBeVisible();
    await expect(
      authenticatedPage.getByLabel('Primary color hex code'),
    ).toBeVisible();
    await expect(authenticatedPage.getByRole('tablist')).toHaveCount(0);
    await expect(
      authenticatedPage.getByRole('button', { name: 'Connect account' }),
    ).toHaveCount(0);

    // Copy link and View public profile sit in the same group as the switch,
    // and stay off while the profile is private.
    const visibility = authenticatedPage.getByRole('group', {
      name: 'Profile visibility',
    });
    await expect(
      visibility.getByRole('switch', { name: 'Public Profile' }),
    ).not.toBeChecked();
    await expect(
      visibility.getByRole('button', { name: 'Copy public profile link' }),
    ).toBeDisabled();
    await expect(
      visibility.getByRole('button', { name: 'View public profile' }),
    ).toBeDisabled();
  });

  for (const [size, viewport] of [
    ['a desktop', { height: 1000, width: 1440 }],
    ['a phone', { height: 844, width: 390 }],
  ] as const) {
    test(`keeps the visibility control inside a brand's details on ${size}`, async ({
      authenticatedPage,
    }) => {
      await authenticatedPage.setViewportSize(viewport);
      await authenticatedPage.goto(
        orgPath(getSettingsLandingPath('organization/brands')),
        { timeout: 60000, waitUntil: 'domcontentloaded' },
      );
      // The edge of the cell: its middle is a link to the brand's settings.
      await authenticatedPage
        .getByTestId('settings-modal')
        .getByRole('cell')
        .filter({ hasText: '@brand-1' })
        .click({ position: { x: 4, y: 4 } });

      const visibility = authenticatedPage.getByRole('group', {
        name: 'Profile visibility',
      });
      await expect(visibility).toBeVisible();
      await expect
        .poll(() =>
          visibility.evaluate((node) => {
            const header = node.closest('header');
            return (
              header !== null &&
              node.getBoundingClientRect().right <=
                header.getBoundingClientRect().right
            );
          }),
        )
        .toBe(true);
    });
  }

  test('turns Public analytics off from the profile', async ({
    authenticatedPage,
  }) => {
    const route = brandPath(APP_ROUTES.SETTINGS.PROFILE);
    await authenticatedPage.goto(route, {
      timeout: 60000,
      waitUntil: 'domcontentloaded',
    });
    await assertNoErrorBoundaryFallback(authenticatedPage, route);

    const toggle = authenticatedPage.getByRole('switch', {
      name: 'Public analytics',
    });
    await expect(toggle).toBeChecked({ timeout: 30000 });

    await toggle.click();

    await expect(toggle).not.toBeChecked();
    await expect(toggle).toBeEnabled();
  });
});
