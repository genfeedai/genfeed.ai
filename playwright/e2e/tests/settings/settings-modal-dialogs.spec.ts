import { getSettingsLandingPath } from '@genfeedai/contracts/constants';
import type { Page, TestInfo } from '@playwright/test';
import { mockActiveSubscription } from '../../fixtures/api-mocks.fixture';
import { expect, test } from '../../fixtures/auth.fixture';
import { brandPath, orgPath } from '../../utils/app-chrome';

/**
 * A dialog opened from Settings takes the page's place, with Back: never a
 * second modal over the window, never a form under the page's table.
 *
 * CRITICAL: All tests use mocked API responses.
 */
async function expectTakeover(
  page: Page,
  testInfo: TestInfo,
  name: string,
): Promise<void> {
  const dialog = page.getByRole('region', { name });
  const pageArea = page.getByTestId('dialog-window-page');

  await expect(dialog).toBeInViewport();
  await expect(page.getByRole('dialog')).toHaveCount(1);
  await expect(pageArea).toBeHidden();
  await page.screenshot({
    path: testInfo.outputPath(`${name.toLowerCase().replace(/\W+/g, '-')}.png`),
  });

  // A click on the dialog's own text is not a click outside the window.
  await dialog.getByRole('heading', { name }).click();
  await expect(dialog).toBeVisible();

  await dialog.getByRole('button', { exact: true, name: 'Back' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(pageArea).toBeVisible();
}

test.describe('Dialogs of the Settings window', () => {
  test.beforeEach(async ({ authenticatedPage }) => {
    await mockActiveSubscription(authenticatedPage, {
      credits: 1000,
      plan: 'pro',
    });
  });

  test('a dialog of the page itself takes its place', async ({
    authenticatedPage: page,
  }, testInfo) => {
    await page.goto(brandPath(getSettingsLandingPath('brand/links')), {
      waitUntil: 'domcontentloaded',
    });
    await page.getByRole('button', { name: 'Add link' }).first().click();
    await expectTakeover(page, testInfo, 'Add Link');
  });

  test('a shared dialog of the app takes its place', async ({
    authenticatedPage: page,
  }, testInfo) => {
    await page.goto(orgPath(getSettingsLandingPath('organization/brands')), {
      waitUntil: 'domcontentloaded',
    });
    await page.getByRole('button', { name: 'Add Brand' }).first().click();
    await expectTakeover(page, testInfo, 'Create brand');

    // Escape goes back first; the window closes only from its own page.
    await page.getByRole('button', { name: 'Add Brand' }).first().click();
    await expect(
      page.getByRole('region', { name: 'Create brand' }),
    ).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(
      page.getByRole('region', { name: 'Create brand' }),
    ).toHaveCount(0);
    await expect(page.getByTestId('settings-modal')).toBeVisible();
  });
});
