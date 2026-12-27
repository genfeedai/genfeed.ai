import {
  mockAnalyticsData,
  mockBrandWithAccount,
} from '../../fixtures/api-mocks.fixture';
import { expect, test } from '../../fixtures/auth.fixture';
import { holdRequests } from '../../utils/block-skeleton-helpers';

const ROUTE = '/test-org/brand-1/workspace/overview';

test.describe('Workspace overview — block skeletons', () => {
  test.setTimeout(90_000);

  test('shows every title at once and fills each block independently', async ({
    authenticatedPage: page,
  }) => {
    await mockAnalyticsData(page);
    await mockBrandWithAccount(page);
    const held = await holdRequests(page, (url) =>
      url.pathname.endsWith('/analytics/accounts'),
    );

    await page.goto(ROUTE, { waitUntil: 'domcontentloaded' });
    await held.whenHeld;

    const accounts = page.getByTestId('operational-home-accounts');
    const published = page.getByTestId('operational-home-published');
    await expect(
      page
        .getByTestId('operational-home-needs-you')
        .getByRole('heading', { name: 'Attention queue' }),
    ).toBeVisible();
    await expect(
      accounts.getByRole('heading', { name: 'Accounts' }),
    ).toBeVisible();
    await expect(
      accounts.locator('[data-slot="skeleton"]').first(),
    ).toBeVisible();
    // The accounts still load; the posts do not wait for them.
    await expect(published.getByText('Launch day recap')).toBeVisible();

    held.release();
    await expect(accounts.getByText('Mock account')).toBeVisible();
    await expect(accounts.locator('[data-slot="skeleton"]')).toHaveCount(0);
  });
});
