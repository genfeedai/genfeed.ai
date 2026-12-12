import { APP_ROUTES } from '@genfeedai/contracts/constants';
import { createPlaywrightMockApiRoutePattern } from '../../config/environment';
import { expect, test } from '../../fixtures/auth.fixture';

/**
 * The link in the stuck-hold email opens the holds of one organization, with
 * the Release and Charge actions, without a click on the row first.
 */
test.describe('Admin credit holds', () => {
  test.setTimeout(90_000);

  test('opens the held credits of the linked organization with Release and Charge', async ({
    adminPage: page,
  }) => {
    await page.route(
      createPlaywrightMockApiRoutePattern(
        'subscriptions/admin/billing(?:\\?.*)?$',
      ),
      async (route) => {
        await route.fulfill({
          json: {
            data: [
              {
                balance: 1000,
                currentPeriodEnd: null,
                hasPaygPurchase: false,
                hasSubscription: false,
                isMaxedOut: false,
                isUnderUsing: false,
                organizationId: 'org-hold-1',
                organizationName: 'Held Credits Co',
                ownerEmail: 'owner@example.com',
                plan: null,
                planLimit: 0,
                remainingPercent: 100,
                status: null,
                stripeCustomerId: null,
                stripeSubscriptionId: null,
                tier: 'free',
                usedCredits: 0,
                usedPercent: 0,
              },
            ],
            limit: 15,
            page: 1,
            success: true,
            totalDocs: 1,
            totalPages: 1,
          },
        });
      },
    );
    await page.route(
      createPlaywrightMockApiRoutePattern(
        'admin/organizations/org-hold-1/credit-holds(?:\\?.*)?$',
      ),
      async (route) => {
        await route.fulfill({
          json: {
            data: {
              attributes: {
                nextCursor: null,
                organizationId: 'org-hold-1',
                retrievedAt: '2026-12-11T21:00:00.000Z',
                rows: [
                  {
                    amount: 216,
                    blockedReason: null,
                    canCharge: true,
                    canRelease: true,
                    expiresAt: '2026-12-11T20:11:29.263Z',
                    id: 'hold-e2e-1',
                    ingredientId: null,
                    provider: 'heygen',
                    status: 'RESERVED',
                  },
                ],
              },
              id: 'credit-holds-report',
              type: 'credit-holds',
            },
          },
        });
      },
    );

    await page.goto(
      `${APP_ROUTES.ADMIN.CUSTOMERS.SUBSCRIPTIONS}?creditHolds=org-hold-1&q=Held+Credits+Co`,
      { waitUntil: 'domcontentloaded' },
    );

    const panel = page.getByRole('region', {
      name: 'Credit holds for Held Credits Co',
    });
    await expect(panel).toContainText('hold-e2e-1', { timeout: 60_000 });
    await expect(
      panel.getByRole('button', { name: 'Release hold' }),
    ).toBeEnabled();
    await expect(
      panel.getByRole('button', { name: 'Charge quoted amount' }),
    ).toBeEnabled();
  });
});
