import { APP_ROUTES } from '@genfeedai/contracts/constants';
import { createPlaywrightMockApiRoutePattern } from '../../config/environment';
import { expect, test } from '../../fixtures/auth.fixture';
import { assertRouteRenders } from '../../utils/route-assertions';

/**
 * Admin → Flags reads and saves flags whose stored name has an underscore
 * (`seasonal_christmas`). The API answers with those names as written; the page
 * must show them as stored and send them back unchanged.
 */
test.describe('Admin Flags', () => {
  test.setTimeout(90_000);

  test('reads and toggles an underscore flag both ways', async ({
    adminPage,
  }) => {
    const stored: Record<string, boolean> = { seasonal_christmas: true };
    const patches: unknown[] = [];

    await adminPage.route(
      createPlaywrightMockApiRoutePattern('admin/platform-settings(?:\\?.*)?$'),
      async (route) => {
        const request = route.request();
        if (request.method() === 'PATCH') {
          const body = request.postDataJSON() as {
            flags: Record<string, boolean>;
          };
          patches.push(body);
          Object.assign(stored, body.flags);
        }
        await route.fulfill({
          json: {
            data: {
              attributes: { flags: stored },
              id: 'settings-e2e',
              type: 'platformSetting',
            },
          },
        });
      },
    );

    await assertRouteRenders(adminPage, APP_ROUTES.ADMIN.PLATFORM.FLAGS);

    const christmas = adminPage.getByRole('radiogroup', {
      name: 'Christmas presets',
    });
    await expect(
      christmas.getByRole('radio', { name: 'Released' }),
    ).toBeChecked();

    await christmas.getByRole('radio', { name: 'Off' }).click();
    await expect(christmas.getByRole('radio', { name: 'Off' })).toBeChecked();
    expect(patches).toEqual([{ flags: { seasonal_christmas: false } }]);

    await christmas.getByRole('radio', { name: 'Released' }).click();
    await expect(
      christmas.getByRole('radio', { name: 'Released' }),
    ).toBeChecked();
    expect(patches).toEqual([
      { flags: { seasonal_christmas: false } },
      { flags: { seasonal_christmas: true } },
    ]);
  });
});
