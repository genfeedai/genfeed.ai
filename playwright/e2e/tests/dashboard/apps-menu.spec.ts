import type { Route } from '@playwright/test';
import { createPlaywrightMockApiRoutePattern } from '../../config/environment';
import {
  mockActiveSubscription,
  mockAnalyticsData,
} from '../../fixtures/api-mocks.fixture';
import { expect, test } from '../../fixtures/auth.fixture';
import { DashboardPage } from '../../pages/dashboard.page';

/**
 * The topbar Apps menu (`TopbarAppsMenu`): Download for Mac beside a caret on
 * a Mac, "Get the CLI" elsewhere, both opening the CLI and the MCP connector.
 * It replaces the Connect card the Overview used to show until an agent had
 * verified a connection (#11279).
 */

const API_KEYS = createPlaywrightMockApiRoutePattern('api-keys(?:[/?]|$)');
// Settings opens as a modal over the current page, so the link keeps the page.
const CONNECT_HREF = /\?settings=organization%2Fagent-connections$/;

test.describe('Topbar Apps menu', () => {
  test.beforeEach(async ({ authenticatedPage }) => {
    await mockActiveSubscription(authenticatedPage, {
      credits: 1000,
      plan: 'pro',
    });
    await mockAnalyticsData(authenticatedPage);
    await authenticatedPage.route(API_KEYS, async (route: Route) => {
      if (route.request().method() !== 'GET') {
        await route.fallback();
        return;
      }

      await route.fulfill({
        body: JSON.stringify({ data: [], meta: { totalCount: 0 } }),
        contentType: 'application/json',
        status: 200,
      });
    });
  });

  test('offers Connect and the CLI install command', async ({
    authenticatedPage,
  }) => {
    const dashboardPage = new DashboardPage(authenticatedPage);

    await dashboardPage.goto();
    await expect(dashboardPage.attentionSection).toBeVisible();

    await authenticatedPage.getByTestId('topbar-apps-menu').click();
    const menu = authenticatedPage.getByTestId('apps-menu');

    await expect(menu.getByRole('link', { name: 'Connect' })).toHaveAttribute(
      'href',
      CONNECT_HREF,
    );

    // Off a Mac the CLI is the menu's lead item and opens with its command
    // showing; on a Mac it sits behind Install.
    const install = menu.getByRole('button', { name: 'Install' });
    if (await install.isVisible()) {
      await install.click();
    }
    await expect(menu.getByText('bun add -g @genfeedai/cli')).toBeVisible();
    await menu.getByRole('radio', { name: 'npm' }).click();
    await expect(menu.getByText('npm install -g @genfeedai/cli')).toBeVisible();
  });
});
