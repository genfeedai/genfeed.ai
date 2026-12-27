import { expect, test } from '../../fixtures/auth.fixture';

const USAGE_ROUTES = [
  '/test-org/~/agent?settings=organization%2Fusage',
  '/test-org/brand-1/agent?settings=brand%2Fusage',
];

test.describe('Usage with the default API fixtures', () => {
  for (const path of USAGE_ROUTES) {
    test(`renders an empty cost summary at ${path}`, async ({
      authenticatedPage,
    }) => {
      const summaryResponse = authenticatedPage.waitForResponse((response) => {
        const url = new URL(response.url());
        return (
          url.pathname === '/v1/costs/summary' &&
          response.request().method() === 'GET'
        );
      });

      await authenticatedPage.goto(path, { waitUntil: 'domcontentloaded' });
      expect((await summaryResponse).ok()).toBe(true);

      await expect(
        authenticatedPage.getByTestId('settings-modal-title'),
      ).toHaveText('Usage');
      // Usage is a share of the period, never a credit total.
      await expect(authenticatedPage.getByText(/\bGEN\b/)).toHaveCount(0);
      await expect(
        authenticatedPage.getByRole('heading', {
          name: 'Daily usage (% of this period)',
          exact: true,
        }),
      ).toBeVisible();
      await expect(
        authenticatedPage.getByRole('heading', {
          name: 'Daily generations',
          exact: true,
        }),
      ).toBeVisible();
      await expect(
        authenticatedPage
          .getByText('No usage in this period', { exact: true })
          .first(),
      ).toBeVisible();
    });
  }
});
