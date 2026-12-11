import { APP_ROUTES } from '@genfeedai/contracts/constants';
import {
  mockAdminBotsScope,
  mockAdminModelsList,
  mockWorkflowCrud,
} from '../../fixtures/api-mocks.fixture';
import { expect, test } from '../../fixtures/auth.fixture';
import { chooseFilterOption, openFilterFacet } from '../../utils/filter-menu';
import { assertRouteRenders, tryClick } from '../../utils/route-assertions';

/**
 * E2E route-render coverage for the Admin Automation section.
 *
 * Uses the adminPage fixture (admin routes are not tenant-scoped). All API and
 * Better Auth calls are mocked; unknown API routes auto-return empty collections so
 * each page renders without bespoke mocks.
 */
test.describe('Admin Automation', () => {
  test.setTimeout(90_000);

  const routes = [
    APP_ROUTES.ADMIN.AUTOMATION.BOTS,
    `${APP_ROUTES.ADMIN.AUTOMATION.MODELS}/image`,
    APP_ROUTES.ADMIN.AUTOMATION.TRAININGS,
    `${APP_ROUTES.ADMIN.AUTOMATION.TRAININGS}/mock-id`,
    `${APP_ROUTES.ADMIN.AUTOMATION.TRAININGS}/mock-id/sources`,
    APP_ROUTES.ADMIN.AUTOMATION.WORKFLOWS,
  ];

  for (const route of routes) {
    test(`renders ${route}`, async ({ adminPage }) => {
      await assertRouteRenders(adminPage, route);
    });
  }

  test('bots list is the shared table with the shared empty state', async ({
    adminPage,
  }) => {
    await assertRouteRenders(adminPage, APP_ROUTES.ADMIN.AUTOMATION.BOTS);
    await expect(adminPage.getByText('No bots found')).toBeVisible();
    await expect(adminPage.getByText('No bots yet')).toHaveCount(0);
    await tryClick(adminPage, 'button');
    await expect(adminPage.locator('body')).toBeVisible();
  });

  // #9454: the URL-to-request mapping has a unit test; this walks the Filters
  // menu itself and observes the bot list request it sends.
  test('Filters scopes the bot list to the picked organization, then brand', async ({
    adminPage,
  }) => {
    const botListReads = await mockAdminBotsScope(adminPage);
    await assertRouteRenders(adminPage, APP_ROUTES.ADMIN.AUTOMATION.BOTS);
    const main = adminPage.getByRole('main');
    const table = main.getByRole('table');
    await expect(table.getByText('Bot of the operator')).toBeVisible();

    // Filters sit in the page header, outside the table.
    await chooseFilterOption(adminPage, 'Organization', /Beta Media$/);

    await expect(adminPage).toHaveURL(/[?&]organization=org-e2e-beta(&|$)/);
    await expect(table.getByText('Bot of org-e2e-beta')).toBeVisible();
    expect(botListReads).toContainEqual({
      brandId: null,
      organizationId: 'org-e2e-beta',
    });

    await chooseFilterOption(adminPage, 'Brand', /Beta Outdoors$/);

    await expect(adminPage).toHaveURL(/[?&]brand=brand-e2e-beta-2(&|$)/);
    await expect(table.getByText('Bot of brand-e2e-beta-2')).toBeVisible();
    await expect(table.getByText('Bot of org-e2e-beta')).toHaveCount(0);
    expect(botListReads.at(-1)).toEqual({
      brandId: 'brand-e2e-beta-2',
      organizationId: 'org-e2e-beta',
    });
  });

  test('Model editor flags provider inputs the prompt bar cannot set', async ({
    adminPage,
  }) => {
    await mockAdminModelsList(adminPage);
    await adminPage.route(
      '**/models/model-e2e-unpinned/provider-contracts**',
      async (route) => {
        await route.fulfill({
          body: JSON.stringify({
            endpoint: 'e2e/unpinned',
            pending: {
              conditionalDimensions: {},
              discoveredAt: '2026-12-11T09:00:00.000Z',
              inputSchema: {
                properties: {
                  aspect_ratio: { default: '1:1', type: 'string' },
                  grounding: { default: true, type: 'boolean' },
                  style_preset: { type: 'string' },
                },
                required: ['style_preset'],
              },
              lastSeenAt: '2026-12-11T09:00:00.000Z',
              mappingStatus: 'supported',
              outputSchema: { type: 'object' },
              reviewStatus: 'pending',
              version: 'sha256:e2e-pending',
            },
            provider: 'replicate',
          }),
          contentType: 'application/json',
          status: 200,
        });
      },
    );
    await assertRouteRenders(adminPage, APP_ROUTES.ADMIN.AUTOMATION.MODELS);
    const table = adminPage.getByRole('main').getByRole('table');

    // The Runs and Vendor cost columns (#12832) make the table wider than the
    // page, and a click on the last column lands on a neighbouring cell. This
    // test is about the editor, so it opens the link the row carries.
    const editLink = table
      .getByRole('row', { name: /Unpinned One/ })
      .getByLabel('Edit model');
    await expect(editLink).toHaveAttribute(
      'href',
      '/admin/automation/models/model-e2e-unpinned',
    );
    await adminPage.goto('/admin/automation/models/model-e2e-unpinned', {
      waitUntil: 'domcontentloaded',
    });

    await expect(
      adminPage.getByTestId('provider-contract-unmapped-inputs'),
    ).toHaveText(/cannot set 2 of these inputs \(1 required\)/);
    await expect(adminPage.getByText('In prompt bar')).toHaveCount(1);
    await expect(adminPage.getByText('Not in prompt bar')).toHaveCount(2);
  });

  test('Models list shows system use, hides legacy by default and filters by system use', async ({
    adminPage,
  }) => {
    const reads = await mockAdminModelsList(adminPage);
    await assertRouteRenders(adminPage, APP_ROUTES.ADMIN.AUTOMATION.MODELS);
    const table = adminPage.getByRole('main').getByRole('table');

    // Legacy and retired models stay hidden until asked for.
    await expect(table.getByText('Imagen 4')).toBeVisible();
    // The page also reads the whole catalog for its overview cards, so the
    // last read is not always the list's: look for the list's own read.
    await expect
      .poll(() =>
        reads.some((read) =>
          read.includes('lifecycles=RECOMMENDED%2CAVAILABLE'),
        ),
      )
      .toBe(true);
    // A model the system pins shows what it is pinned to; one it does not shows a dash.
    const pinned = table.getByRole('row', { name: /Imagen 4/ });
    await expect(pinned.getByText('Upgrade')).toBeVisible();
    const unpinned = table.getByRole('row', { name: /Unpinned One/ });
    await expect(unpinned.getByText('Upgrade')).toHaveCount(0);

    // A row click opens the side panel with each operation that pins the model.
    await pinned.click();
    await expect(adminPage.getByTestId('model-system-use')).toContainText(
      'Image skill fallback',
    );
    await adminPage.keyboard.press('Escape');

    const submenu = await openFilterFacet(adminPage, 'System use');
    await submenu.getByRole('menuitemcheckbox', { name: 'Upgrade' }).click();
    await expect(adminPage).toHaveURL(/[?&]system=upgrade(&|$)/);
    await expect
      .poll(() => reads.some((read) => read.includes('systemUse=upgrade')))
      .toBe(true);
  });

  test('workflows list stays interactive', async ({ adminPage }) => {
    await assertRouteRenders(adminPage, APP_ROUTES.ADMIN.AUTOMATION.WORKFLOWS);
    await tryClick(adminPage, 'button');
    await expect(adminPage.locator('body')).toBeVisible();
  });

  test('workflows are one table, filtered by type', async ({ adminPage }) => {
    await mockWorkflowCrud(adminPage, [
      {
        createdAt: '2026-09-01T00:00:00.000Z',
        description: '',
        edges: [],
        id: 'wf-e2e-launch',
        name: 'E2E launch thread',
        nodes: [],
        status: 'active',
        updatedAt: '2026-09-01T00:00:00.000Z',
      },
    ]);

    await adminPage.goto(
      `${APP_ROUTES.ADMIN.AUTOMATION.WORKFLOWS}?type=organization`,
    );
    const table = adminPage.getByRole('table', { name: 'Workflows' });
    await expect(table.getByText('E2E launch thread')).toBeVisible();
    await expect(table.getByText('Organization')).toBeVisible();
    await expect(
      adminPage.getByText('Workflows in this organization'),
    ).toHaveCount(0);

    await adminPage.goto(
      `${APP_ROUTES.ADMIN.AUTOMATION.WORKFLOWS}?type=system`,
    );
    await expect(adminPage.getByText('No workflows found')).toBeVisible();
    await expect(adminPage.getByText('E2E launch thread')).toHaveCount(0);
  });
});
