import { createPlaywrightMockApiRoutePattern } from '../../config/environment';
import { expect, test } from '../../fixtures/auth.fixture';
import {
  buildProtectedAppBootstrapPayload,
  generateMockOrganizationSettings,
} from '../../utils/api-interceptor';

/**
 * The credit caps on the agent policy page save by themselves while you type.
 * Each save refreshes the organization's settings, and that read used to
 * rewrite the field with the older stored number, dropping the digits typed
 * while the request ran.
 *
 * All API calls are mocked. The PATCH is held until the test releases it.
 */
test.describe('Agent policy credit cap auto-save', () => {
  test('keeps the digits typed while a save is in flight', async ({
    authenticatedPage: page,
  }) => {
    const policy = (cap: number) => ({
      agentPolicy: {
        creditGovernance: { agentDailyCreditCap: cap },
      },
    });
    let stored = policy(100);
    const gates: Array<() => void> = [];
    const settings = () => ({
      ...generateMockOrganizationSettings(),
      ...stored,
    });

    await page.route(
      createPlaywrightMockApiRoutePattern('auth/bootstrap(?:\\?.*)?$'),
      (route) => {
        const bootstrap = buildProtectedAppBootstrapPayload();
        return route.fulfill({
          json: {
            ...bootstrap,
            settings: { ...bootstrap.settings, ...settings() },
          },
        });
      },
    );
    await page.route(
      createPlaywrightMockApiRoutePattern(
        'organizations/[^/]+/settings(?:\\?.*)?$',
      ),
      async (route) => {
        if (route.request().method() === 'PATCH') {
          const body = route.request().postDataJSON() as {
            agentPolicy?: {
              creditGovernance?: { agentDailyCreditCap?: number };
            };
          };
          const cap = body.agentPolicy?.creditGovernance?.agentDailyCreditCap;
          await new Promise<void>((resolve) => gates.push(resolve));
          if (typeof cap === 'number') stored = policy(cap);
        }
        await route.fulfill({
          json: {
            data: {
              attributes: settings(),
              id: 'org-settings-1',
              type: 'organization-settings',
            },
          },
        });
      },
    );

    await page.goto('/test-org/~/agent?settings=organization%2Fagents');
    const field = page.getByLabel('Agent Daily Cap');
    await expect(field).toHaveValue('100');

    // First edit: the debounced save starts and is held by the mock.
    await field.fill('7');
    await expect.poll(() => gates.length, { timeout: 15_000 }).toBe(1);

    // More digits while that save is still in flight.
    await field.pressSequentially('51');
    await expect(field).toHaveValue('751');

    // The first save lands and the settings are read again with the number it
    // saved. What was typed since must stay.
    const refreshed = page.waitForResponse(
      (response) =>
        response.url().includes('/settings') &&
        response.request().method() === 'PATCH',
    );
    gates[0]?.();
    await refreshed;
    await page.evaluate(
      () =>
        new Promise<void>((resolve) => {
          requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
        }),
    );

    await expect(field).toHaveValue('751');
  });
});
