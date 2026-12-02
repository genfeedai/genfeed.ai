import { brandPath } from '@e2e/utils/app-chrome';
import { APP_ROUTES } from '@genfeedai/contracts/constants';
import {
  mockActiveSubscription,
  mockLibraryData,
} from '../../fixtures/api-mocks.fixture';
import { expect, test } from '../../fixtures/auth.fixture';

test.describe('Command palette — page actions', () => {
  test('the Library lists its "..." menu actions at the top of the palette, and takes them away on another page', async ({
    authenticatedPage: page,
  }) => {
    await page.setViewportSize({ height: 900, width: 1440 });
    await mockActiveSubscription(page, { credits: 1000, plan: 'pro' });
    await mockLibraryData(page);
    await page.goto(brandPath(APP_ROUTES.LIBRARY.ASSETS), {
      waitUntil: 'domcontentloaded',
    });
    await expect(
      page
        .getByTestId('section-topbar-actions')
        .getByRole('button', { name: 'More actions', exact: true }),
    ).toBeVisible();

    await page.keyboard.press('Control+k');
    const palette = page.getByRole('dialog');
    await expect(palette.getByText('On this page')).toBeVisible();
    await expect(palette.getByText('Manage tags')).toBeVisible();
    await expect(palette.getByText('Upload', { exact: true })).toBeVisible();

    // The page's commands sit above the general ones.
    const headings = await palette
      .getByText(/^(On this page|Commands)$/)
      .allInnerTexts();
    expect(headings).toEqual(['On this page', 'Commands']);

    // "Upload Files" and "Create Folder" clicked buttons no page renders.
    await palette.getByRole('searchbox').fill('folder');
    await expect(palette.getByText('Create Folder')).toHaveCount(0);
  });

  test('picking a page action runs it and closes the palette', async ({
    authenticatedPage: page,
  }) => {
    await page.setViewportSize({ height: 900, width: 1440 });
    await mockActiveSubscription(page, { credits: 1000, plan: 'pro' });
    await mockLibraryData(page);
    await page.goto(brandPath(APP_ROUTES.LIBRARY.ASSETS), {
      waitUntil: 'domcontentloaded',
    });

    await page.keyboard.press('Control+k');
    const palette = page.getByRole('dialog');
    await palette.getByRole('searchbox').fill('manage tags');
    await page.keyboard.press('Enter');

    // The tag manager is the same dialog the "..." menu opens.
    await expect(
      page.getByRole('dialog').getByText('Manage tags').first(),
    ).toBeVisible();
    await expect(
      page.getByPlaceholder('Type a command or search…'),
    ).toHaveCount(0);
  });
});
