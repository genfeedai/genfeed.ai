import {
  mockActiveSubscription,
  mockLibraryData,
} from '@e2e/fixtures/api-mocks.fixture';
import { expect, test } from '@e2e/fixtures/auth.fixture';
import {
  buildProtectedAppBootstrapPayload,
  generateMockBrand,
} from '@e2e/utils/api-interceptor';
import { filtersTrigger, openFilterFacet } from '@e2e/utils/filter-menu';
import {
  APP_ROUTES,
  createBrandAppRoute,
} from '@genfeedai/contracts/constants';
import type { Page } from '@playwright/test';

function trackPlaceholderRequests(page: Page): string[] {
  const requests: string[] = [];
  page.on('request', (request) => {
    if (/%%drp:|%25%25drp/i.test(request.url())) {
      requests.push(request.url());
    }
  });
  return requests;
}

async function expectResolvedLinks(page: Page) {
  await expect(
    page.locator('a[href*="%%drp:"], a[href*="%25%25drp"]'),
  ).toHaveCount(0);
}

// Library type and place URLs redirect to the asset list with query presets.
// Guard concrete URLs and requests while hosted prerendering is withdrawn.
test('library list navigation preserves resolved tenant parameters', async ({
  authenticatedPage,
}) => {
  const placeholderRequests = trackPlaceholderRequests(authenticatedPage);
  await mockActiveSubscription(authenticatedPage, {
    credits: 1000,
    plan: 'pro',
  });
  await mockLibraryData(authenticatedPage);
  await authenticatedPage.goto(
    createBrandAppRoute('test-org', 'brand-1', APP_ROUTES.LIBRARY.IMAGES),
  );
  const destination = createBrandAppRoute(
    'test-org',
    'brand-1',
    APP_ROUTES.LIBRARY.ASSETS,
  );
  // #5502: Recent is the asset browser's Show filter, not a nav link.
  // It is the Show facet of the shared Filters menu (#7567).
  await expect(filtersTrigger(authenticatedPage)).toBeVisible();
  await expectResolvedLinks(authenticatedPage);
  await test.step('navigate to the recent list', async () => {
    const show = await openFilterFacet(authenticatedPage, 'Show');
    await show
      .getByRole('menuitemradio', { name: 'Recent', exact: true })
      .click();
    // Recent is a sort on All assets and keeps the Images type filter.
    await authenticatedPage.waitForURL(
      (url) =>
        url.pathname === destination &&
        url.searchParams.get('sort') === 'recent' &&
        url.searchParams.get('type') === 'image',
    );
    const url = new URL(authenticatedPage.url());
    expect(url.pathname).toBe(destination);
    expect(url.searchParams.getAll('categories')).toEqual([]);
    // Choosing a radio row closes the menu; reopen it to read the choice back.
    await expect(
      (await openFilterFacet(authenticatedPage, 'Show')).getByRole(
        'menuitemradio',
        { name: 'Recent', exact: true },
      ),
    ).toBeChecked();
    await authenticatedPage.keyboard.press('Escape');
    // The Images type and Recent are both counted on the trigger.
    await expect(filtersTrigger(authenticatedPage)).toContainText(
      '2 filters applied',
    );
  });
  await expectResolvedLinks(authenticatedPage);
  expect(placeholderRequests).toEqual([]);
});

test('list to detail navigation preserves resolved record parameters', async ({
  adminPage,
}) => {
  const placeholderRequests = trackPlaceholderRequests(adminPage);
  await adminPage.route(
    (url) => url.pathname === '/v1/analytics/brands',
    async (route) => {
      await route.fulfill({
        json: {
          data: {
            id: 'mock-brand-stats',
            type: 'analytics-brand-stats',
            attributes: {
              data: [
                {
                  id: 'brand-1',
                  name: 'Brand 1',
                  organizationName: 'Test Organization',
                  activePlatforms: [],
                  totalPosts: 0,
                  totalViews: 0,
                  totalEngagement: 0,
                  avgEngagementRate: 0,
                  growth: 0,
                },
              ],
              pagination: { limit: 64, page: 1, total: 1, totalPages: 1 },
              totals: {
                growth: 0,
                totalEngagement: 0,
                totalPosts: 0,
                totalViews: 0,
              },
            },
          },
        },
      });
    },
  );
  await adminPage.goto(APP_ROUTES.ADMIN.CUSTOMERS.BRANDS);
  // The period totals sit above the table.
  await expect(adminPage.getByTestId('metric-card-grid')).toBeVisible();
  const destination = `${APP_ROUTES.ADMIN.CUSTOMERS.BRANDS}/brand-1`;
  const link = adminPage.getByRole('link', {
    name: 'Open Brand 1 analytics',
    exact: true,
  });
  await expect(link).toBeVisible();
  await expectResolvedLinks(adminPage);
  await test.step('navigate to the brand analytics detail', async () => {
    await link.click();
    await adminPage.waitForURL((url) => url.pathname === destination);
    await expect(adminPage.getByTestId('page-header-title')).toHaveText(
      'Brand Analytics',
    );
    // Named after the record that was opened, not a placeholder.
    await expect(
      adminPage.getByRole('heading', {
        exact: true,
        name: 'Brand 1 Analytics',
      }),
    ).toBeAttached();
  });
  await expectResolvedLinks(adminPage);
  expect(placeholderRequests).toEqual([]);
});

test('brand switch navigation preserves the destination brand parameters', async ({
  authenticatedPage,
}) => {
  const placeholderRequests = trackPlaceholderRequests(authenticatedPage);
  await mockActiveSubscription(authenticatedPage, {
    credits: 1000,
    plan: 'pro',
  });
  await mockLibraryData(authenticatedPage);
  const bootstrap = buildProtectedAppBootstrapPayload();
  bootstrap.brands.push(
    generateMockBrand({
      id: 'brand-2',
      label: 'Brand 2',
      name: 'Brand 2',
      slug: 'brand-2',
    }),
  );
  const brands = bootstrap.brands.map((brand) => ({
    attributes: brand,
    id: brand.id,
    type: 'brands',
  }));
  await authenticatedPage.route(
    (url) =>
      url.pathname.endsWith('/auth/bootstrap') ||
      url.pathname.endsWith('/users/me/brands') ||
      /\/brands\/(?:brand-[12]|slug)$/.test(url.pathname),
    async (route) => {
      if (route.request().method() !== 'GET') {
        await route.fallback();
        return;
      }
      const url = new URL(route.request().url());
      if (url.pathname.endsWith('/auth/bootstrap')) {
        await route.fulfill({ json: bootstrap });
      } else if (url.pathname.endsWith('/users/me/brands')) {
        await route.fulfill({ json: { data: brands } });
      } else {
        const isSecondBrand =
          url.pathname.endsWith('/brand-2') ||
          url.searchParams.get('slug') === 'brand-2';
        await route.fulfill({ json: { data: brands[isSecondBrand ? 1 : 0] } });
      }
    },
  );
  await authenticatedPage.goto(
    createBrandAppRoute('test-org', 'brand-1', APP_ROUTES.LIBRARY.ASSETS),
  );
  const destination = createBrandAppRoute(
    'test-org',
    'brand-2',
    APP_ROUTES.LIBRARY.ASSETS,
  );
  const trigger = authenticatedPage
    .getByTestId('scope-switcher-trigger')
    .first();
  await expect(trigger).toBeVisible();
  await trigger.click();
  const choice = authenticatedPage.getByRole('option', {
    name: /\bBrand 2$/,
  });
  await expect(choice).toBeVisible();
  await expectResolvedLinks(authenticatedPage);
  await test.step('navigate to the selected brand', async () => {
    await choice.click();
    await authenticatedPage.waitForURL(
      (url) => `${url.pathname}${url.search}` === destination,
    );
    await expect(trigger).toHaveText(/Brand 2/);
    await expect(
      authenticatedPage.getByRole('heading', {
        name: 'All assets',
        exact: true,
      }),
    ).toBeVisible();
  });
  await expectResolvedLinks(authenticatedPage);
  expect(placeholderRequests).toEqual([]);
});
