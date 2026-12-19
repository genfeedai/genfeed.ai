import { APP_ROUTES } from '@genfeedai/contracts/constants';
import { createPlaywrightMockApiRoutePattern } from '../../config/environment';
import {
  mockActiveSubscription,
  mockAutomationData,
  mockBrandsData,
} from '../../fixtures/api-mocks.fixture';
import { expect, test } from '../../fixtures/auth.fixture';
import {
  buildProtectedAppBootstrapPayload,
  generateMockOrganizationSettings,
} from '../../utils/api-interceptor';
import { brandPath, orgPath } from '../../utils/app-chrome';
import { assertRouteRenders } from '../../utils/route-assertions';

/**
 * Every list page keeps Refresh in the module chrome bar, next to its search
 * field. The controls are portaled into the page header, so they are looked
 * up on the whole page.
 *
 * CRITICAL: All tests use mocked API responses.
 */
const LIST_ROUTES = [
  { name: 'Agents', route: brandPath(APP_ROUTES.AUTOMATION.AGENTS) },
  {
    name: 'Scheduled',
    route: brandPath(`${APP_ROUTES.AUTOMATION.RUNS}?view=schedules`),
  },
  { name: 'Tasks', route: orgPath(APP_ROUTES.WORKSPACE.TASKS) },
  { name: 'Brands', route: orgPath(APP_ROUTES.SETTINGS.BRANDS) },
  { name: 'Scenes', route: orgPath(APP_ROUTES.SETTINGS.ELEMENTS_SCENES) },
  { name: 'Programs', route: brandPath(APP_ROUTES.AUTOMATION.CAMPAIGNS) },
  { name: 'Campaigns', route: brandPath(APP_ROUTES.PUBLISHING.CAMPAIGNS) },
  { name: 'Workflows', route: brandPath(APP_ROUTES.AUTOMATION.WORKFLOWS) },
  {
    name: 'Workflow templates',
    route: brandPath(APP_ROUTES.AUTOMATION.WORKFLOWS_TEMPLATES),
  },
] as const;

test.describe('List page header controls', () => {
  test.setTimeout(90_000);

  test.beforeEach(async ({ authenticatedPage }) => {
    await mockActiveSubscription(authenticatedPage, {
      credits: 1000,
      plan: 'pro',
    });
  });

  for (const { name, route } of LIST_ROUTES) {
    test(`${name} shows Refresh in the header`, async ({
      authenticatedPage,
    }) => {
      await mockAutomationData(authenticatedPage);
      if (name === 'Tasks') {
        // The Tasks list reads its own JSON:API collection.
        await authenticatedPage.route(
          createPlaywrightMockApiRoutePattern('tasks(?:\\?.*)?$'),
          (apiRoute) =>
            apiRoute.fulfill({
              json: {
                data: [],
                meta: { page: 1, pageSize: 20, totalCount: 0, totalPages: 1 },
              },
            }),
        );
      }
      await assertRouteRenders(authenticatedPage, route);

      await expect(
        authenticatedPage.getByRole('button', { name: 'Refresh' }),
      ).toBeVisible();
    });
  }

  test('Brands search is sent to the API', async ({ authenticatedPage }) => {
    await mockBrandsData(authenticatedPage, 3);
    await assertRouteRenders(
      authenticatedPage,
      orgPath(APP_ROUTES.SETTINGS.BRANDS),
    );
    const searchRequest = authenticatedPage.waitForRequest((request) => {
      const url = new URL(request.url());
      return (
        request.method() === 'GET' &&
        url.pathname.endsWith('/brands') &&
        url.searchParams.get('search') === 'brand'
      );
    });

    await authenticatedPage
      .getByRole('textbox', { name: 'Search brands' })
      .fill('brand');

    await searchRequest;
  });

  test('Programs search narrows the list and shows a no-match state', async ({
    authenticatedPage,
  }) => {
    await mockAutomationData(authenticatedPage);
    await assertRouteRenders(
      authenticatedPage,
      brandPath(APP_ROUTES.AUTOMATION.CAMPAIGNS),
    );
    const search = authenticatedPage.getByRole('textbox', {
      name: 'Search programs',
    });

    await search.fill('launch');
    await expect(
      authenticatedPage.getByText('Launch Sprint').first(),
    ).toBeVisible();

    await search.fill('nothing-here');
    await expect(
      authenticatedPage.getByText('No programs match your search.'),
    ).toBeVisible();
  });
});

test.describe('Members header controls', () => {
  test.setTimeout(90_000);

  test('Members shows Refresh on a seat-capable plan', async ({
    adminPage: page,
  }) => {
    await page.route(
      createPlaywrightMockApiRoutePattern('auth/bootstrap(?:\\?.*)?$'),
      (route) => {
        const bootstrap = buildProtectedAppBootstrapPayload();
        return route.fulfill({
          json: {
            ...bootstrap,
            access: { ...bootstrap.access, subscriptionTier: 'scale' },
            settings: { ...bootstrap.settings, subscriptionTier: 'scale' },
          },
        });
      },
    );
    await page.route(
      createPlaywrightMockApiRoutePattern(
        'organizations/[^/]+/settings(?:\\?.*)?$',
      ),
      (route) =>
        route.fulfill({
          json: {
            data: {
              id: 'org-settings-1',
              type: 'organization-settings',
              attributes: {
                ...generateMockOrganizationSettings(),
                subscriptionTier: 'scale',
              },
            },
          },
        }),
    );

    await assertRouteRenders(page, orgPath(APP_ROUTES.SETTINGS.MEMBERS));

    await expect(page.getByRole('button', { name: 'Refresh' })).toBeVisible();
  });
});
