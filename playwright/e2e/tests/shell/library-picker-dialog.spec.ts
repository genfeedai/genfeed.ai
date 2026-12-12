import { brandPath } from '@e2e/utils/app-chrome';
import { APP_ROUTES } from '@genfeedai/contracts/constants';
import {
  mockActiveSubscription,
  mockLibraryData,
} from '../../fixtures/api-mocks.fixture';
import { expect, test } from '../../fixtures/auth.fixture';
import { expectNoErrorOverlay } from '../../utils/route-assertions';

/**
 * The right side of the screen is the docked panel only, so the Library picker
 * (a shell overlay) opens as a centered dialog, never as a side sheet, and holds
 * no prompt bar. A modal is for doing one thing and coming back: Escape
 * returns to the page.
 *
 * @module library-picker-dialog.spec
 */

test.describe('Library picker overlay', () => {
  test.setTimeout(90_000);

  test.beforeEach(async ({ authenticatedPage }) => {
    await mockActiveSubscription(authenticatedPage, {
      credits: 1000,
      plan: 'pro',
    });
    await mockLibraryData(authenticatedPage);
  });

  test('opens centered over the page and closes on Escape', async ({
    authenticatedPage: page,
  }) => {
    await page.setViewportSize({ height: 900, width: 1440 });
    await page.goto(
      `${brandPath(APP_ROUTES.WORKSPACE.ROOT)}?overlay=library-picker`,
      { waitUntil: 'domcontentloaded' },
    );

    const dialog = page.getByRole('dialog', { name: 'Choose from Library' });
    await expect(dialog).toBeVisible();

    const box = await dialog.boundingBox();
    const leftGap = box?.x ?? 0;
    const rightGap = 1440 - ((box?.x ?? 0) + (box?.width ?? 0));
    // Centered: the same clear space on both sides, and not docked to an edge.
    expect(leftGap).toBeGreaterThan(100);
    expect(Math.abs(leftGap - rightGap)).toBeLessThanOrEqual(2);
    // No prompt bar inside the dialog: it belongs to the dock behind it.
    await expect(dialog.getByRole('textbox')).toHaveCount(0);

    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    await expect(page).not.toHaveURL(/overlay=library-picker/);
    await expectNoErrorOverlay(page);
  });
});
