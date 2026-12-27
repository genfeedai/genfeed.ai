import {
  APP_ROUTES,
  SETTINGS_MODAL_PARAM,
} from '@genfeedai/contracts/constants';
import { mockActiveSubscription } from '../../fixtures/api-mocks.fixture';
import { expect, test } from '../../fixtures/auth.fixture';
import { SettingsPage } from '../../pages/settings.page';
import { brandPath, orgPath } from '../../utils/app-chrome';

/**
 * Settings opens as a modal over the page, like Connectors: a titled bar, a
 * menu with the scope's name, a search field and its pages, and the open page
 * named in the page title. One gear opens one scope: the organization's gear
 * its organization pages, the avatar menu the account pages. The modal never
 * switches scope, so the app behind it never changes.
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

  test('opens on a page from the URL with the scope menu and a page title', async ({
    authenticatedPage,
  }) => {
    const settingsPage = new SettingsPage(authenticatedPage);
    await settingsPage.open(SETTINGS_ROUTE);

    const modal = authenticatedPage.getByTestId('settings-modal');
    await expect(modal).toBeVisible();
    await expect(authenticatedPage.getByRole('dialog')).toHaveCount(1);

    const menu = authenticatedPage.getByTestId('settings-modal-menu');
    await expect(menu.getByRole('button', { name: 'General' })).toBeVisible();
    // Account pages belong to the account scope, not to the organization's.
    await expect(menu.getByRole('button', { name: 'Help' })).toHaveCount(0);
    // The window and the current page share one header.
    await expect(
      authenticatedPage
        .getByTestId('settings-modal-header')
        .getByRole('heading', { name: 'Settings' }),
    ).toBeVisible();
    await expect(
      authenticatedPage.getByTestId('settings-modal-title'),
    ).toHaveText('General');
  });

  test('keeps the Usage controls in the page toolbar, not the window header', async ({
    authenticatedPage,
  }) => {
    await authenticatedPage.setViewportSize({ width: 1716, height: 1100 });
    await new SettingsPage(authenticatedPage).open(SETTINGS_ROUTE);
    await authenticatedPage
      .getByTestId('settings-modal-menu')
      .getByRole('button', { name: 'Usage' })
      .click();
    const header = authenticatedPage.getByTestId('settings-modal-header');
    const title = header.getByTestId('settings-modal-title');
    await expect(title).toHaveText('Usage');
    const close = header.getByRole('button', { name: 'Close', exact: true });
    await expect(close).toBeVisible();

    const page = authenticatedPage.getByTestId('settings-modal-page');
    await expect(page.getByTestId('metric-card-grid')).toBeVisible();
    const toolbar = page.getByTestId('page-toolbar');
    await expect(
      toolbar.getByRole('button', { name: /export credits/i }),
    ).toBeVisible();
    await expect(
      toolbar.getByRole('radiogroup', { name: 'Sections' }),
    ).toBeVisible();
    // The header holds the window's title and close, nothing else.
    await expect(header.getByRole('button')).toHaveCount(1);
    await expect(header.getByRole('radiogroup')).toHaveCount(0);

    await close.click();
    await expect(authenticatedPage.getByTestId('settings-modal')).toHaveCount(
      0,
    );
  });

  test('switches page from the menu without leaving the page underneath', async ({
    authenticatedPage,
  }) => {
    const settingsPage = new SettingsPage(authenticatedPage);
    await settingsPage.open(SETTINGS_ROUTE);

    await authenticatedPage
      .getByTestId('settings-modal-menu')
      .getByRole('button', { name: 'Members' })
      .click();

    await expect(authenticatedPage).toHaveURL(
      /settings=organization%2Fmembers/,
    );
    await expect(authenticatedPage).toHaveURL(/workspace\/overview/);
    await expect(
      authenticatedPage.getByTestId('settings-modal-title'),
    ).toHaveText('Members');
  });

  test('searches the menu of the open scope', async ({ authenticatedPage }) => {
    const settingsPage = new SettingsPage(authenticatedPage);
    await settingsPage.open(SETTINGS_ROUTE);

    const menu = authenticatedPage.getByTestId('settings-modal-menu');
    await menu.getByRole('textbox', { name: 'Search settings' }).fill('mem');
    await expect(menu.getByRole('button', { name: 'Members' })).toBeVisible();
    await expect(menu.getByRole('button', { name: 'General' })).toHaveCount(0);
  });

  test('the sidebar Settings button opens it and closing returns to the page', async ({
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

  test('names its scope in the menu and has no brand and organization switcher', async ({
    authenticatedPage,
  }) => {
    const settingsPage = new SettingsPage(authenticatedPage);
    await settingsPage.open(SETTINGS_ROUTE);

    await expect(
      authenticatedPage
        .getByTestId('settings-modal-menu')
        .getByTestId('modal-context'),
    ).toBeVisible();
    await expect(
      authenticatedPage
        .getByTestId('settings-modal')
        .getByTestId('scope-switcher-trigger'),
    ).toHaveCount(0);
  });

  test('keeps the brand Agent settings sections inside the window', async ({
    authenticatedPage,
  }) => {
    await new SettingsPage(authenticatedPage).open(
      `${brandPath(APP_ROUTES.WORKSPACE.OVERVIEW)}?${SETTINGS_MODAL_PARAM}=brand%2Fagent`,
    );
    const page = authenticatedPage.getByTestId('settings-modal-page');
    await page.getByRole('link', { name: 'Context', exact: true }).click();

    await expect(authenticatedPage).toHaveURL(
      /workspace\/overview\?.*settings=brand%2Fagent%2Fcontext/,
    );
    await expect(authenticatedPage.getByTestId('settings-modal')).toBeVisible();

    await authenticatedPage.goBack();
    await expect(authenticatedPage).toHaveURL(/settings=brand%2Fagent$/);
    await expect(authenticatedPage.getByTestId('settings-modal')).toBeVisible();
  });
});
