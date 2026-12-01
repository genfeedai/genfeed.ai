import { APP_ROUTES } from '@genfeedai/contracts/constants';
import type { Page } from '@playwright/test';
import { expect, test } from '../../fixtures/auth.fixture';
import { openTopbarSearch } from '../../utils/app-chrome';
import { assertRouteRenders } from '../../utils/route-assertions';

/**
 * The page header contract on admin pages: the organization and brand are
 * facets of the one Filters menu, never dropdowns of their own, and the date
 * range sits right before the primary action.
 *
 * Uses the adminPage fixture; unknown API routes auto-return empty
 * collections, so each page renders without bespoke mocks.
 */

// In the top bar a preset range reads "Last 30 days"; a custom one its dates.
const DATE_RANGE_NAME =
  /^(Last \d+ days|[A-Z][a-z]{2} \d{1,2}(, \d{4})? - [A-Z][a-z]{2} \d{1,2}, \d{4})$/;

/** The Filters menu sits inside the page's search field. */
function filtersButton(page: Page) {
  return page
    .getByTestId('section-topbar-search-field')
    .getByRole('button', { name: /^Filters/ });
}

async function openFiltersMenu(page: Page): Promise<void> {
  await openTopbarSearch(page);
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

    await openTopbarSearch(adminPage);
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

  test('the organizations list puts the date range right before the primary action', async ({
    adminPage,
  }) => {
    await assertRouteRenders(
      adminPage,
      APP_ROUTES.ADMIN.CUSTOMERS.ORGANIZATIONS,
    );

    const actions = adminPage.getByTestId('section-topbar-actions');
    const dateRange = actions.getByRole('button', { name: DATE_RANGE_NAME });
    const primaryAction = actions.getByRole('button', {
      name: 'Provision concierge account',
    });
    await expect(dateRange).toBeVisible();
    await expect(primaryAction).toBeVisible();

    const dateRangeBox = await dateRange.boundingBox();
    const primaryActionBox = await primaryAction.boundingBox();
    expect(dateRangeBox).not.toBeNull();
    expect(primaryActionBox).not.toBeNull();
    expect(dateRangeBox?.x ?? Number.POSITIVE_INFINITY).toBeLessThan(
      primaryActionBox?.x ?? Number.NEGATIVE_INFINITY,
    );
  });
});
