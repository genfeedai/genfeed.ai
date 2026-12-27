import {
  APP_ROUTES,
  getSettingsLandingPath,
} from '@genfeedai/contracts/constants';
import type { Locator } from '@playwright/test';
import { expect, test } from '../../fixtures/auth.fixture';
import { SettingsPage } from '../../pages/settings.page';
import { brandPath } from '../../utils/app-chrome';

/**
 * The Settings window: the open page is a crumb in the window bar and its
 * buttons are in the toolbar at the top of the page.
 */

async function top(locator: Locator): Promise<number> {
  const box = await locator.boundingBox();
  expect(box).not.toBeNull();
  return box?.y ?? 0;
}

async function right(locator: Locator): Promise<number> {
  const box = await locator.boundingBox();
  expect(box).not.toBeNull();
  return (box?.x ?? 0) + (box?.width ?? 0);
}

test.describe('Settings page header', () => {
  test.setTimeout(90_000);

  test('Accounts is a crumb in the modal bar, with Connect account in its page', async ({
    authenticatedPage,
  }, testInfo) => {
    const settingsPage = new SettingsPage(authenticatedPage);
    await settingsPage.open(
      brandPath(getSettingsLandingPath('brand/accounts')),
    );

    // The modal bar is the breadcrumb; the section's main button sits at the
    // right of the toolbar inside the page.
    const modal = authenticatedPage.getByTestId('settings-modal');
    const bar = modal.getByTestId('settings-modal-header');
    // The bar's visible name; its screen-reader description repeats it.
    await expect(bar.getByRole('heading', { name: 'Settings' })).toBeVisible();
    await expect(
      bar.getByRole('button', { name: /^Connect account/i }),
    ).toHaveCount(0);

    await expect(bar.getByTestId('settings-modal-title')).toHaveText(
      'Accounts',
    );
    await expect(
      modal
        .getByTestId('settings-modal-page')
        .getByRole('heading', { exact: true, name: 'Accounts' }),
    ).toHaveCount(0);
    const row = modal.getByTestId('page-toolbar');
    const button = row
      .getByTestId('page-header-primary')
      .getByRole('button', { name: /^Connect account/i });
    await expect(button).toBeVisible();
    expect(await top(button)).toBeGreaterThan(await top(bar));
    expect(await right(button)).toBeGreaterThan((await right(row)) - 64);
    await authenticatedPage.setViewportSize({ width: 1024, height: 800 });
    await expect(button).toBeVisible();
    await expect
      .poll(async () => (await right(row)) - (await right(button)))
      .toBeLessThan(64);
    await authenticatedPage.screenshot({
      path: testInfo.outputPath('accounts-controls.png'),
    });
  });

  test('Knowledge keeps its buttons in the page toolbar and gives its search the width', async ({
    authenticatedPage,
  }) => {
    const settingsPage = new SettingsPage(authenticatedPage);
    await settingsPage.open(brandPath(APP_ROUTES.SETTINGS.KNOWLEDGE));

    await expect(settingsPage.title).toHaveText('Knowledge');
    const page = settingsPage.modalPage;
    await expect(
      page
        .getByTestId('page-header-primary')
        .getByRole('button', { name: /^Add source/i }),
    ).toBeVisible();
    await expect(page.getByRole('button', { name: /refresh/i })).toBeVisible();
    const search = page.getByRole('textbox', { name: /^Search/i });
    await expect(search).toBeVisible();
    expect((await search.boundingBox())?.width ?? 0).toBeGreaterThan(
      ((await page.boundingBox())?.width ?? 0) * 0.5,
    );
  });

  test('Credits is named in the window bar on every screen', async ({
    authenticatedPage,
  }) => {
    const settingsPage = new SettingsPage(authenticatedPage);
    await settingsPage.goToBilling();
    await expect(settingsPage.title).toHaveText('Credits');

    await authenticatedPage.setViewportSize({ height: 667, width: 375 });
    await expect(settingsPage.title).toBeInViewport();
  });

  test('Publishing is a titled page like the rest of settings', async ({
    authenticatedPage,
  }) => {
    const settingsPage = new SettingsPage(authenticatedPage);
    await settingsPage.open(brandPath(APP_ROUTES.SETTINGS.PUBLISHING));

    await expect(settingsPage.title).toHaveText('Publishing');
    await expect(
      settingsPage.modalPage.getByLabel('Recurring schedule'),
    ).toBeVisible();
  });

  test('Profile shows the banner with the logo centered on it, as the public profile does', async ({
    authenticatedPage,
  }) => {
    const settingsPage = new SettingsPage(authenticatedPage);
    await settingsPage.open(brandPath(APP_ROUTES.SETTINGS.PROFILE));

    const picture = authenticatedPage.getByTestId('brand-profile-header');
    await expect(picture).toBeVisible();
    const banner = picture.locator('[data-ratio]');
    const logo = picture.getByTestId('brand-profile-logo');
    await expect(banner).toBeVisible();
    await expect(logo).toBeVisible();

    const bannerBox = await banner.boundingBox();
    const logoBox = await logo.boundingBox();
    // The logo is centered and sits on the banner's lower edge.
    const bannerCenter = (bannerBox?.x ?? 0) + (bannerBox?.width ?? 0) / 2;
    const logoCenter = (logoBox?.x ?? 0) + (logoBox?.width ?? 0) / 2;
    expect(Math.abs(bannerCenter - logoCenter)).toBeLessThan(40);
    expect(logoBox?.y ?? 0).toBeLessThan(
      (bannerBox?.y ?? 0) + (bannerBox?.height ?? 0),
    );
  });

  test('Profile on a phone keeps the banner readable and its corner actions clear of the fade', async ({
    authenticatedPage,
  }) => {
    await authenticatedPage.setViewportSize({ height: 800, width: 375 });
    const settingsPage = new SettingsPage(authenticatedPage);
    await settingsPage.open(brandPath(APP_ROUTES.SETTINGS.PROFILE));

    const picture = authenticatedPage.getByTestId('brand-profile-header');
    await expect(picture).toBeVisible();
    const bannerBox = await picture.locator('[data-ratio]').boundingBox();
    const logoBox = await picture
      .getByTestId('brand-profile-logo')
      .boundingBox();
    const fadeBox = await picture
      .getByTestId('brand-profile-banner-fade')
      .boundingBox();

    const bannerTop = bannerBox?.y ?? 0;
    const bannerHeight = bannerBox?.height ?? 0;
    // The logo covers at most the lower half of the short phone banner.
    expect((logoBox?.y ?? 0) + 1).toBeGreaterThanOrEqual(
      bannerTop + bannerHeight / 2 - 1,
    );
    // The fade starts in the lower half, below the banner's corner actions.
    expect((fadeBox?.y ?? 0) + 1).toBeGreaterThanOrEqual(
      bannerTop + bannerHeight / 2,
    );
  });
});
