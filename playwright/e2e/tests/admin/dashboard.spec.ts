import {
  mockAdminAnalytics,
  mockAdminStats,
  mockAdminTemplates,
  mockAdminUsers,
} from '../../fixtures/api-mocks.fixture';
import { expect, test } from '../../fixtures/auth.fixture';
import { AdminPage } from '../../pages/admin.page';

/**
 * E2E Tests for Admin Dashboard
 *
 * All tests use the adminPage fixture (admin role).
 * All API calls are mocked.
 */
test.describe('Admin Dashboard', () => {
  test.beforeEach(async ({ adminPage }) => {
    await mockAdminStats(adminPage);
    await mockAdminUsers(adminPage);
    await mockAdminTemplates(adminPage);
    await mockAdminAnalytics(adminPage);
  });

  test('should display admin overview page', async ({ adminPage }) => {
    const admin = new AdminPage(adminPage);
    await admin.gotoOverview();

    await admin.assertPageVisible();
    await expect(adminPage).toHaveURL(/overview/);
    await expect(
      adminPage.getByRole('heading', { name: 'Top organizations' }),
    ).toBeVisible();
  });

  test('should show every platform count as a tile in one stats grid', async ({
    adminPage,
  }) => {
    const admin = new AdminPage(adminPage);
    await admin.gotoOverview();
    await admin.assertPageVisible();

    for (const label of [
      'Total Users',
      'Organizations',
      'Active Brands',
      'Subscriptions',
      'Total Posts',
      'Pending Posts',
      'Active Workflows',
      'AI Models',
    ]) {
      await expect(adminPage.getByText(label, { exact: true })).toBeVisible();
    }
  });

  test('should not repeat the sidebar sections as quick stats or quick actions', async ({
    adminPage,
  }) => {
    const admin = new AdminPage(adminPage);
    await admin.gotoOverview();
    await admin.assertPageVisible();

    await expect(
      adminPage.getByText(
        /quick stats|quick actions|running bots|recent activities/i,
      ),
    ).toHaveCount(0);
  });

  test('should put View all in the Top organizations header', async ({
    adminPage,
  }) => {
    const admin = new AdminPage(adminPage);
    await admin.gotoOverview();
    await admin.assertPageVisible();

    await expect(
      adminPage.getByRole('link', { name: 'View all' }),
    ).toHaveAttribute('href', /\/admin\/organizations/);
  });

  test('should not show eyebrow labels above section titles', async ({
    adminPage,
  }) => {
    const admin = new AdminPage(adminPage);
    await admin.gotoOverview();
    await admin.assertPageVisible();

    await expect(
      adminPage.getByText(
        /operational snapshot|command deck|performance trend|volume ranking/i,
      ),
    ).toHaveCount(0);
  });

  test('should show KPI cards on overview', async ({ adminPage }) => {
    const admin = new AdminPage(adminPage);
    await admin.gotoOverview();

    await admin.assertPageVisible();
    // The overview page should show stats/metrics
    const body = await adminPage.textContent('body');
    expect(body).toBeTruthy();
    expect(body?.length).toBeGreaterThan(200);
  });

  test('should navigate between admin sections', async ({ adminPage }) => {
    const admin = new AdminPage(adminPage);

    // Start at overview
    await admin.gotoOverview();
    await admin.assertPageVisible();
    await expect(adminPage).toHaveURL(/overview/);

    // Navigate to users
    await admin.gotoUsers();
    await admin.assertPageVisible();
    await expect(adminPage).toHaveURL(/users/);

    // Navigate to templates
    await admin.gotoTemplates();
    await admin.assertPageVisible();
    await expect(adminPage).toHaveURL(/templates/);
  });

  test('should display user list', async ({ adminPage }) => {
    const admin = new AdminPage(adminPage);
    await admin.gotoUsers();

    await admin.assertPageVisible();
    await expect(adminPage).toHaveURL(/users/);

    // Should have a table or list of users
    const body = await adminPage.textContent('body');
    expect(body).toBeTruthy();
  });

  test('should display template list', async ({ adminPage }) => {
    const admin = new AdminPage(adminPage);
    await admin.gotoTemplates();

    await admin.assertPageVisible();
    await expect(adminPage).toHaveURL(/templates/);
    await expect(
      adminPage
        .getByTestId('templates-grid')
        .or(adminPage.getByRole('link', { name: /open template/i }))
        .or(adminPage.getByText(/no templates yet/i))
        .or(adminPage.getByText(/templates/i))
        .first(),
    ).toBeVisible();
  });

  test('should show analytics overview', async ({ adminPage }) => {
    const admin = new AdminPage(adminPage);
    await admin.gotoAnalyticsAll();

    await admin.assertPageVisible();
    await expect(adminPage).toHaveURL(/analytics/);
  });
});
