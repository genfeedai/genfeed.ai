import { getConnectorsLandingPath } from '@genfeedai/contracts/constants';
import {
  mockActiveSubscription,
  mockBrandWithMedia,
} from '../../fixtures/api-mocks.fixture';
import { expect, test } from '../../fixtures/auth.fixture';
import { brandPath } from '../../utils/app-chrome';
import { assertNoErrorBoundaryFallback } from '../../utils/route-assertions';

// Brand settings are plain pages. Profile is one list of settings rows; Links
// (website links) is its own Brand menu item. Socials (connected accounts) is a
// Connectors section. Both are tables with their main button in the page header.
test.describe('Brand profile, socials and links', () => {
  test.beforeEach(async ({ authenticatedPage }) => {
    await mockActiveSubscription(authenticatedPage, {
      credits: 1000,
      plan: 'pro',
    });
    await mockBrandWithMedia(authenticatedPage);
  });

  test('connects accounts from the Socials page header', async ({
    authenticatedPage,
  }) => {
    const route = brandPath(getConnectorsLandingPath('socials'));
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
        .getByTestId('connectors-modal')
        .getByRole('button', { name: 'Socials' }),
    ).toBeVisible();
  });

  test('opens Socials in a modal from Connectors in the account menu, and not from brand settings', async ({
    authenticatedPage,
  }) => {
    const route = brandPath('/settings/profile');
    await authenticatedPage.goto(route, {
      timeout: 60000,
      waitUntil: 'domcontentloaded',
    });
    await assertNoErrorBoundaryFallback(authenticatedPage, route);

    const account = authenticatedPage
      .getByTestId('app-rail-account')
      .getByRole('button', { name: /Open account menu/ });
    await expect(account).toBeVisible({ timeout: 30000 });
    await expect(
      authenticatedPage.getByRole('link', { name: 'Socials' }),
    ).toHaveCount(0);

    await account.click();
    await authenticatedPage
      .getByRole('menuitem', { name: 'Connectors' })
      .click();

    // The modal opens over brand settings: the page and its place stay.
    const modal = authenticatedPage.getByTestId('connectors-modal');
    await expect(modal).toBeVisible({ timeout: 30000 });
    await expect(authenticatedPage).toHaveURL(
      /\/settings\/profile\?connectors=socials$/,
    );
    await expect(
      modal.getByRole('button', { name: 'Socials' }),
    ).toHaveAttribute('aria-current', 'page');

    await authenticatedPage.keyboard.press('Escape');
    await expect(modal).toBeHidden();
    await expect(authenticatedPage).toHaveURL(/\/settings\/profile$/);
  });

  test('adds website links from the Links page header, in a table', async ({
    authenticatedPage,
  }) => {
    const route = brandPath('/settings/links');
    await authenticatedPage.goto(route, {
      timeout: 60000,
      waitUntil: 'domcontentloaded',
    });
    await assertNoErrorBoundaryFallback(authenticatedPage, route);

    await expect(
      authenticatedPage.getByRole('button', { name: 'Add link' }).first(),
    ).toBeVisible({ timeout: 30000 });
    // Search and refresh share the header bar with Add link, like the other
    // list pages.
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
    const route = brandPath('/settings/profile');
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

  test('turns Public analytics off from the profile', async ({
    authenticatedPage,
  }) => {
    const route = brandPath('/settings/profile');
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
