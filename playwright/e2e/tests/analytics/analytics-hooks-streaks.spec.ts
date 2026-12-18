import { expect, test } from '../../fixtures/auth.fixture';
import { assertRouteRenders, tryClick } from '../../utils/route-assertions';

/**
 * E2E route specs for the brand-scoped Hook Performance and Streaks analytics
 * surfaces. Both render under the analytics layout and rely on the shared
 * mocked analytics + organization streak endpoints. Check hook controls and the streak grid layout.
 */

const BRAND = '/test-org/brand-1';

test.describe('Analytics — Hooks & Streaks', () => {
  test.setTimeout(60_000);

  const routes = [`${BRAND}/analytics/hooks`, `${BRAND}/analytics/streaks`];

  for (const route of routes) {
    test(`renders ${route}`, async ({ authenticatedPage }) => {
      await assertRouteRenders(authenticatedPage, route);
    });
  }

  test('hooks page stays interactive after exercising controls', async ({
    authenticatedPage,
  }) => {
    await assertRouteRenders(authenticatedPage, `${BRAND}/analytics/hooks`);

    await tryClick(authenticatedPage, '[role="radio"]');
    await tryClick(authenticatedPage, '[role="combobox"]');
    await tryClick(authenticatedPage, '[data-testid="platform-filter"]');

    await expect(authenticatedPage.locator('body')).toBeVisible();
  });

  test('streaks uses the card width without a generation shortcut', async ({
    authenticatedPage,
  }) => {
    await assertRouteRenders(authenticatedPage, `${BRAND}/analytics/streaks`);
    const grid = authenticatedPage.getByTestId('streaks-heatmap');
    await expect(grid.getByRole('img')).toHaveCount(90);
    await expect(
      authenticatedPage.getByRole('link', { name: /create content now/i }),
    ).toHaveCount(0);
    await expect
      .poll(() =>
        grid.evaluate(
          (el) => el.clientWidth / (el.parentElement?.clientWidth || 1),
        ),
      )
      .toBeGreaterThan(0.95);
  });
});
