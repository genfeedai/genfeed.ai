import { APP_ROUTES } from '@genfeedai/contracts/constants';
import {
  mockAdminStats,
  mockOrganizationIdentityDefaults,
} from '../../fixtures/api-mocks.fixture';
import { expect, test } from '../../fixtures/auth.fixture';
import { AdminPage } from '../../pages/admin.page';
import { filtersTrigger, revealSearchFilters } from '../../utils/filter-menu';

/**
 * E2E Tests for Admin Content Management
 *
 * Covers analytics and Library sections. Ghost CRM admin routes were removed
 * (no /admin/content/{leads,companies,tasks,analytics} pages).
 * All tests use adminPage fixture. All API calls are mocked.
 */
test.describe('Admin Content Management', () => {
  test.beforeEach(async ({ adminPage }) => {
    await mockAdminStats(adminPage);
  });

  test.describe('Platform analytics', () => {
    test('should open overview analytics all under /admin', async ({
      adminPage,
    }) => {
      const admin = new AdminPage(adminPage);
      await admin.gotoAnalyticsAll();

      await admin.assertPageVisible();
      await expect(adminPage).toHaveURL(/\/admin\/overview\/analytics(?:\?|$)/);
    });
  });

  test.describe('Catalog', () => {
    test('should display admin voices library surfaces', async ({
      adminPage,
    }) => {
      await mockOrganizationIdentityDefaults(adminPage);

      await adminPage.goto(APP_ROUTES.ADMIN.CONTENT.VOICE_LIBRARY);
      const admin = new AdminPage(adminPage);

      await admin.assertPageVisible();
      await expect(adminPage).toHaveURL(
        /admin\/content\/voice-library(?:\?|$)/,
      );
      // Catalog controls sit in the top bar (Search with the Filters menu and
      // its provider facet, sync actions), not a titled surface.
      await revealSearchFilters(adminPage);
      await filtersTrigger(adminPage).filter({ visible: true }).click();
      await expect(
        adminPage.getByRole('menuitem', { name: /^Provider/ }),
      ).toBeVisible();
      await adminPage.keyboard.press('Escape');
      await expect(
        adminPage.getByRole('button', { name: 'Sync All' }),
      ).toBeVisible();
      // Results are the catalog table inside the voices list, or its empty
      // state when the catalog has no voices.
      const voicesList = adminPage.getByTestId('voices-list');
      await expect(voicesList).toBeVisible();
      await expect(
        voicesList.getByRole('table').or(voicesList.getByTestId('table-empty')),
      ).toBeVisible();
      // Column headers are uppercase app-wide (shared TableHead).
      // The row-actions header has no visible label, so it is left out.
      const headerTransforms = await voicesList
        .getByRole('columnheader')
        .filter({ hasText: /\S/ })
        .evaluateAll((headers) =>
          headers.map((header) => getComputedStyle(header).textTransform),
        );
      expect(headerTransforms.length).toBeGreaterThan(0);
      expect(headerTransforms.every((value) => value === 'uppercase')).toBe(
        true,
      );
    });
  });
});
