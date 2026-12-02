import { APP_ROUTES } from '@genfeedai/contracts/constants';
import type { Page } from '@playwright/test';
import { expect, test } from '../../fixtures/auth.fixture';
import { assertRouteRenders } from '../../utils/route-assertions';

/**
 * The page header contract on admin pages: the organization and brand are
 * facets of the one Filters menu, never dropdowns of their own, and the date
 * range sits right before the primary action.
 *
 * Uses the adminPage fixture; unknown API routes auto-return empty
 * collections, so each page renders without bespoke mocks.
 */

// A preset range reads "Last 30 days"; a custom one its dates.
const DATE_RANGE_NAME =
  /^(Last \d+ days|[A-Z][a-z]{2} \d{1,2}(, \d{4})? - [A-Z][a-z]{2} \d{1,2}, \d{4})$/;

/** The Filters menu sits inside the search field in the page header's controls row. */
function filtersButton(page: Page) {
  return page
    .getByTestId('page-header-tools')
    .getByRole('button', { name: /^Filters/ });
}

async function openFiltersMenu(page: Page): Promise<void> {
  await filtersButton(page).click();
}

test.describe('Admin page header', () => {
  test.setTimeout(90_000);

  for (const route of [
    APP_ROUTES.ADMIN.AUTOMATION.TRAININGS,
    APP_ROUTES.ADMIN.CONTENT.PRESETS,
  ]) {
    test(`${route} offers the organization as a Filters facet`, async ({
      adminPage,
    }) => {
      await assertRouteRenders(adminPage, route);

      await expect(
        adminPage.getByRole('button', { name: /^Filter by organization/i }),
      ).toHaveCount(0);

      await openFiltersMenu(adminPage);
      await expect(
        adminPage.getByRole('menuitem', { name: /^Organization/ }),
      ).toBeVisible();
      // No organization picked yet, so no brand facet either.
      await expect(
        adminPage.getByRole('menuitem', { name: /^Brand/ }),
      ).toHaveCount(0);
    });
  }

  test('the organization in the URL is a counted Filters facet with a brand facet next to it', async ({
    adminPage,
  }) => {
    await assertRouteRenders(
      adminPage,
      `${APP_ROUTES.ADMIN.AUTOMATION.TRAININGS}?organization=org-e2e-1`,
    );

    await expect(filtersButton(adminPage)).toContainText('1');

    await openFiltersMenu(adminPage);
    await expect(
      adminPage.getByRole('menuitem', { name: /^Organization/ }),
    ).toBeVisible();
    await expect(
      adminPage.getByRole('menuitem', { name: /^Brand/ }),
    ).toBeVisible();

    await adminPage.getByRole('menuitem', { name: 'Clear filters' }).click();
    await expect(adminPage).not.toHaveURL(/organization=/);
  });

  test('the organizations list puts the primary action right of the title and the date range in the controls row', async ({
    adminPage,
  }) => {
    await assertRouteRenders(
      adminPage,
      APP_ROUTES.ADMIN.CUSTOMERS.ORGANIZATIONS,
    );

    const header = adminPage.getByTestId('page-header');
    const title = header.getByTestId('page-header-title');
    const primaryAction = header
      .getByTestId('page-header-primary')
      .getByRole('button', { name: 'Provision concierge account' });
    const dateRange = header
      .getByTestId('page-header-tools')
      .getByRole('button', { name: DATE_RANGE_NAME });
    await expect(title).toBeVisible();
    await expect(primaryAction).toBeVisible();
    await expect(dateRange).toBeVisible();

    const titleBox = await title.boundingBox();
    const primaryActionBox = await primaryAction.boundingBox();
    const dateRangeBox = await dateRange.boundingBox();
    expect(titleBox).not.toBeNull();
    expect(primaryActionBox).not.toBeNull();
    expect(dateRangeBox).not.toBeNull();
    // The main button shares the title's row, to its right.
    expect(primaryActionBox?.x ?? 0).toBeGreaterThan(
      (titleBox?.x ?? 0) + (titleBox?.width ?? 0) - 1,
    );
    expect(
      Math.abs((primaryActionBox?.y ?? 0) - (titleBox?.y ?? 0)),
    ).toBeLessThan(24);
    // The date range sits in the controls row under the title.
    expect(dateRangeBox?.y ?? 0).toBeGreaterThan(
      (titleBox?.y ?? 0) + (titleBox?.height ?? 0) - 1,
    );
  });
});
