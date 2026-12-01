import { APP_ROUTES } from '@genfeedai/contracts/constants';
import { createPlaywrightMockApiRoutePattern } from '../../config/environment';
import { expect, test } from '../../fixtures/auth.fixture';
import { openTopbarSearch } from '../../utils/app-chrome';
import { filtersTrigger } from '../../utils/filter-menu';
import { assertRouteRenders, tryClick } from '../../utils/route-assertions';

/**
 * E2E route-render coverage for the Admin Configuration section.
 *
 * Uses the adminPage fixture (admin routes are not tenant-scoped). All API and
 * Better Auth calls are mocked; unknown API routes auto-return empty collections so
 * each page renders without bespoke mocks.
 */
test.describe('Admin Configuration', () => {
  test.setTimeout(90_000);

  const routes = [
    APP_ROUTES.ADMIN.CONFIGURATION.ELEMENTS_BLACKLISTS,
    APP_ROUTES.ADMIN.CONFIGURATION.ELEMENTS_CAMERA_MOVEMENTS,
    APP_ROUTES.ADMIN.CONFIGURATION.ELEMENTS_CAMERAS,
    APP_ROUTES.ADMIN.CONFIGURATION.ELEMENTS_LENSES,
    APP_ROUTES.ADMIN.CONFIGURATION.ELEMENTS_LIGHTINGS,
    APP_ROUTES.ADMIN.CONFIGURATION.ELEMENTS_MOODS,
    APP_ROUTES.ADMIN.CONFIGURATION.ELEMENTS_SCENES,
    APP_ROUTES.ADMIN.CONFIGURATION.ELEMENTS_SOUNDS,
    APP_ROUTES.ADMIN.CONFIGURATION.ELEMENTS_STYLES,
    APP_ROUTES.ADMIN.CONFIGURATION.FONT_FAMILIES,
    APP_ROUTES.ADMIN.CONFIGURATION.PRESETS,
    APP_ROUTES.ADMIN.CONFIGURATION.TAGS,
    `${APP_ROUTES.ADMIN.CONFIGURATION.TAGS}/default`,
  ];

  for (const route of routes) {
    test(`renders ${route}`, async ({ adminPage }) => {
      await assertRouteRenders(adminPage, route);
    });
  }

  test('presets list stays interactive', async ({ adminPage }) => {
    await assertRouteRenders(adminPage, APP_ROUTES.ADMIN.CONFIGURATION.PRESETS);
    await tryClick(adminPage, 'button');
    await expect(adminPage.locator('body')).toBeVisible();
  });

  test('element list stays interactive', async ({ adminPage }) => {
    await assertRouteRenders(
      adminPage,
      APP_ROUTES.ADMIN.CONFIGURATION.ELEMENTS_CAMERAS,
    );
    await tryClick(adminPage, 'button');
    await expect(adminPage.locator('body')).toBeVisible();
  });

  test('element search carries the Filters menu inside its field', async ({
    adminPage,
  }) => {
    await assertRouteRenders(
      adminPage,
      APP_ROUTES.ADMIN.CONFIGURATION.ELEMENTS_SOUNDS,
    );
    await openTopbarSearch(adminPage);
    const search = adminPage.getByPlaceholder(/^Search/);
    await expect(search).toBeVisible();

    const field = search.locator('xpath=../..');
    await expect(filtersTrigger(field)).toBeVisible();
    await search.fill('wide');
    await expect(search).toHaveValue('wide');
  });

  test('font family is edited in the context panel without a modal', async ({
    adminPage,
  }) => {
    const patches: unknown[] = [];
    await adminPage.route(
      createPlaywrightMockApiRoutePattern(
        'font-families(?:/[^?]*)?(?:\\?.*)?$',
      ),
      async (route) => {
        const request = route.request();
        if (request.method() === 'PATCH') {
          patches.push(request.postDataJSON());
          await route.fulfill({
            json: {
              data: {
                attributes: { id: 'font-e2e-1' },
                id: 'font-e2e-1',
                type: 'font-families',
              },
            },
          });
          return;
        }
        await route.fulfill({
          json: {
            data: [
              {
                attributes: {
                  description: null,
                  isDeleted: false,
                  key: 'geist',
                  label: 'Geist',
                },
                id: 'font-e2e-1',
                type: 'font-families',
              },
            ],
          },
        });
      },
    );

    await assertRouteRenders(
      adminPage,
      APP_ROUTES.ADMIN.CONFIGURATION.FONT_FAMILIES,
    );
    await adminPage.getByRole('row', { name: /Geist/ }).click();

    await expect(adminPage.getByRole('button', { name: 'Edit' })).toHaveCount(
      0,
    );
    await adminPage.getByRole('button', { name: 'Description' }).click();
    await adminPage
      .getByRole('textbox', { name: 'Description' })
      .fill('Geometric sans');
    await adminPage
      .getByRole('textbox', { name: 'Description' })
      .press('Control+Enter');

    await expect
      .poll(() => patches)
      .toEqual([{ description: 'Geometric sans' }]);
    await expect(adminPage.getByRole('dialog')).toHaveCount(0);
  });
});
