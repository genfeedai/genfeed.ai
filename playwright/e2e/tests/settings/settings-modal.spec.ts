import {
  APP_ROUTES,
  SETTINGS_MODAL_PARAM,
} from '@genfeedai/contracts/constants';
import { mockActiveSubscription } from '../../fixtures/api-mocks.fixture';
import { expect, test } from '../../fixtures/auth.fixture';
import { SettingsPage } from '../../pages/settings.page';
import { orgPath } from '../../utils/app-chrome';

/**
 * Settings opens as a modal over the page, like Connectors: a menu of the
 * organization, billing, brand and account pages, and the open page named in
 * the breadcrumb. The rail's Settings button opens it and Help lives in it.
 *
 * CRITICAL: All tests use mocked API responses.
 */
const SETTINGS_ROUTE = `${orgPath(APP_ROUTES.WORKSPACE.OVERVIEW)}?${SETTINGS_MODAL_PARAM}=organization%2Fgeneral`;

test.describe('Settings modal', () => {
  test.beforeEach(async ({ authenticatedPage }) => {
    await mockActiveSubscription(authenticatedPage, {
      credits: 1000,
      plan: 'pro',
    });
  });

  test('opens on a page from the URL with the menu and a breadcrumb', async ({
    authenticatedPage,
  }) => {
    const settingsPage = new SettingsPage(authenticatedPage);
    await settingsPage.open(SETTINGS_ROUTE);

    const modal = authenticatedPage.getByTestId('settings-modal');
    await expect(modal).toBeVisible();
    await expect(authenticatedPage.getByRole('dialog')).toHaveCount(1);

    const menu = authenticatedPage.getByTestId('settings-modal-menu');
    await expect(menu.getByRole('button', { name: 'General' })).toBeVisible();
    await expect(menu.getByRole('button', { name: 'Help' })).toBeVisible();
    await expect(
      authenticatedPage.getByTestId('settings-modal-header'),
    ).toContainText('General');
  });

  test('switches page from the menu without leaving the page underneath', async ({
    authenticatedPage,
  }) => {
    const settingsPage = new SettingsPage(authenticatedPage);
    await settingsPage.open(SETTINGS_ROUTE);

    await authenticatedPage
      .getByTestId('settings-modal-menu')
      .getByRole('button', { name: 'Help' })
      .click();

    await expect(authenticatedPage).toHaveURL(/settings=personal%2Fhelp/);
    await expect(authenticatedPage).toHaveURL(/workspace\/overview/);
    await expect(
      authenticatedPage.getByTestId('settings-modal-header'),
    ).toContainText('Help');
  });

  test('the rail Settings button opens it and closing returns to the page', async ({
    authenticatedPage,
  }) => {
    const settingsPage = new SettingsPage(authenticatedPage);
    await settingsPage.open(orgPath(APP_ROUTES.WORKSPACE.OVERVIEW));

    await authenticatedPage.getByTestId('app-rail-settings').click();
    await expect(authenticatedPage.getByTestId('settings-modal')).toBeVisible();
    await expect(authenticatedPage).toHaveURL(
      /settings=organization%2Fgeneral/,
    );

    await authenticatedPage.keyboard.press('Escape');
    await expect(authenticatedPage.getByTestId('settings-modal')).toHaveCount(
      0,
    );
    await expect(authenticatedPage).not.toHaveURL(/settings=/);
  });

  test('the organization and brand dropdowns sit left of the controls', async ({
    authenticatedPage,
  }) => {
    const settingsPage = new SettingsPage(authenticatedPage);
    await settingsPage.open(SETTINGS_ROUTE);

    await expect(
      authenticatedPage
        .getByTestId('settings-modal-controls')
        .getByTestId('modal-scope-switchers'),
    ).toBeVisible();
  });
});
