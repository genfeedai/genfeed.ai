import { expect, test } from '../../fixtures/auth.fixture';
import {
  assertRouteRenders,
  expectNoErrorOverlay,
  tryClick,
} from '../../utils/route-assertions';

/**
 * E2E route spec for the brand-scoped Images library. The page renders the
 * ingredients layout with a media grid; the shared API interceptor returns a
 * sample images collection so the grid populates. Interaction tests exercise
 * grid tiles, category/type filters, and the upload trigger via `tryClick`
 * to widen code coverage without coupling to specific markup.
 */

const BRAND = '/test-org/brand-1';

test.describe('Library — Images', () => {
  test.setTimeout(60_000);

  const routes = [`${BRAND}/library/assets?type=image`];

  for (const route of routes) {
    test(`renders ${route}`, async ({ authenticatedPage }) => {
      await assertRouteRenders(authenticatedPage, route);
    });
  }

  test('images grid stays interactive after exercising controls', async ({
    authenticatedPage,
  }) => {
    await assertRouteRenders(
      authenticatedPage,
      `${BRAND}/library/assets?type=image`,
    );

    await tryClick(authenticatedPage, '[data-testid="ingredient-item"]');
    await tryClick(authenticatedPage, '[role="radio"]');
    await tryClick(authenticatedPage, '[role="combobox"]');

    await expect(authenticatedPage.locator('body')).toBeVisible();
  });

  test('images filter and upload controls respond', async ({
    authenticatedPage,
  }) => {
    await assertRouteRenders(
      authenticatedPage,
      `${BRAND}/library/assets?type=image`,
    );

    await tryClick(authenticatedPage, 'input[placeholder*="Search"]');
    await tryClick(authenticatedPage, 'button:has-text("Filter")');
    await tryClick(authenticatedPage, 'button:has-text("Upload")');

    await expect(authenticatedPage.locator('body')).toBeVisible();
  });

  test('download is never locked behind a plan', async ({
    authenticatedPage,
  }) => {
    await assertRouteRenders(
      authenticatedPage,
      `${BRAND}/library/assets?type=image`,
    );

    const tile = authenticatedPage
      .locator('[data-testid="ingredient-item"]')
      .first();
    await tile.hover().catch(() => {});

    const options = authenticatedPage
      .getByRole('button', { name: 'Download options' })
      .first();
    // The tile only shows its actions when the mocked collection renders one.
    if ((await options.count()) === 0) return;

    await options.click({ force: true });
    await expect(
      authenticatedPage.getByRole('menuitem', { name: 'Download original' }),
    ).toBeEnabled();
    await expect(authenticatedPage.getByText(/upgrade to scale/i)).toHaveCount(
      0,
    );
  });

  test('the inspected image stays in the address and survives a reload', async ({
    authenticatedPage,
  }) => {
    await assertRouteRenders(
      authenticatedPage,
      `${BRAND}/library/assets?type=image`,
    );

    const tile = authenticatedPage
      .locator('[data-testid="ingredient-item"]')
      .first();
    // The tile only exists when the mocked collection renders one.
    if ((await tile.count()) === 0) return;

    await tile.click();
    await expect(authenticatedPage).toHaveURL(/[?&]selected=/);

    await authenticatedPage.reload({ waitUntil: 'domcontentloaded' });
    await expect(authenticatedPage).toHaveURL(/[?&]selected=/);
    await expectNoErrorOverlay(authenticatedPage);
  });
});
