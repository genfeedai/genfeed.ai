import { APP_ROUTES } from '@genfeedai/contracts/constants';
import {
  mockActiveSubscription,
  mockBrandsData,
  mockNodeTypes,
  mockWorkflowCrud,
  mockWorkflowExecutions,
  mockWorkflowTemplates,
} from '../../fixtures/api-mocks.fixture';
import { expect, test } from '../../fixtures/auth.fixture';
import {
  testNodeTypes,
  testWorkflowExecutions,
  testWorkflows,
  testWorkflowTemplates,
} from '../../fixtures/test-data.fixture';
import { executionsHistoryLocator } from '../../pages/workflow.page';
import { brandPath, WORKFLOW_TEMPLATES_ROUTE } from '../../utils/app-chrome';
import { expectNoErrorOverlay, tryClick } from '../../utils/route-assertions';

/**
 * Deep interaction coverage for the workflow Templates gallery and the
 * Executions history list + execution detail surfaces.
 *
 * All API + Better Auth traffic is mocked. Execution navigation is asserted
 * against tenant-scoped run detail routes.
 *
 * @module workflows-templates-executions.spec
 */

test.describe('Workflow templates & executions interactions', () => {
  test.setTimeout(120_000);

  test.beforeEach(async ({ authenticatedPage }) => {
    await mockActiveSubscription(authenticatedPage, {
      credits: 1000,
      plan: 'pro',
    });
    await mockWorkflowCrud(authenticatedPage, testWorkflows);
    await mockWorkflowExecutions(authenticatedPage, testWorkflowExecutions);
    await mockWorkflowTemplates(authenticatedPage, testWorkflowTemplates);
    await mockNodeTypes(authenticatedPage, testNodeTypes);
    await mockBrandsData(authenticatedPage, 3);
  });

  test('templates gallery renders the template cards', async ({
    authenticatedPage,
  }) => {
    await authenticatedPage.goto(brandPath(WORKFLOW_TEMPLATES_ROUTE), {
      waitUntil: 'domcontentloaded',
    });

    await expect(authenticatedPage).toHaveURL(
      /\/automation\/workflows\/templates$/,
    );
    await expect(
      authenticatedPage.getByRole('link', { name: 'Templates' }).first(),
    ).toBeVisible();
    await expect(
      authenticatedPage.getByText(testWorkflowTemplates[0].name).first(),
    ).toBeVisible();

    await expect(authenticatedPage.locator('body')).toBeVisible();
    await expectNoErrorOverlay(authenticatedPage);
  });

  test('templates can be filtered by the category column', async ({
    authenticatedPage,
  }) => {
    await authenticatedPage.goto(brandPath(WORKFLOW_TEMPLATES_ROUTE), {
      waitUntil: 'domcontentloaded',
    });

    await expect(
      authenticatedPage.getByRole('link', { name: 'Templates' }).first(),
    ).toBeVisible();

    const column = authenticatedPage.getByTestId('templates-browse-section');
    const tiles = authenticatedPage.getByTestId('workflow-template-card');
    await expect(tiles.first()).toBeVisible();
    const total = await tiles.count();

    await column.getByRole('button', { name: /^Video/ }).click();
    await expect(tiles).toHaveCount(1);
    await expect(tiles.first()).toContainText(testWorkflowTemplates[1].name);

    await column.getByRole('button', { name: /^All categories/i }).click();
    await expect(tiles).toHaveCount(total);

    await expect(authenticatedPage.locator('body')).toBeVisible();
    await expectNoErrorOverlay(authenticatedPage);
  });

  test('using a template creates a workflow and opens its editor', async ({
    authenticatedPage,
  }) => {
    await authenticatedPage.goto(brandPath(WORKFLOW_TEMPLATES_ROUTE), {
      waitUntil: 'domcontentloaded',
    });

    await expect(
      authenticatedPage.getByText(testWorkflowTemplates[0].name).first(),
    ).toBeVisible();

    // A template that is also in the system catalog is one installable row
    // (#7065), so "Use template" is a button that installs and opens it.
    // Like every media tile, it shows its actions while hovered.
    const tile = authenticatedPage
      .getByTestId('workflow-template-card')
      .first();
    await tile.hover();
    await tile
      .getByRole('button', { name: 'Use template', exact: true })
      .click();
    await expect
      .poll(() => new URL(authenticatedPage.url()).pathname)
      .toBe(brandPath(`${APP_ROUTES.AUTOMATION.WORKFLOWS}/workflow-new`));
    await expect(
      authenticatedPage.getByTestId('workflow-editor-run'),
    ).toBeVisible();
    await expectNoErrorOverlay(authenticatedPage);
  });

  test('opening a template deep link creates a workflow and opens its editor', async ({
    authenticatedPage,
  }) => {
    const template = testWorkflowTemplates[0];

    await authenticatedPage.goto(
      brandPath(`${WORKFLOW_TEMPLATES_ROUTE}?template=${template.id}`),
      { waitUntil: 'domcontentloaded' },
    );

    await expect
      .poll(() => new URL(authenticatedPage.url()).pathname)
      .toBe(brandPath(`${APP_ROUTES.AUTOMATION.WORKFLOWS}/workflow-new`));
    await expect(
      authenticatedPage.getByTestId('workflow-editor-run'),
    ).toBeVisible();
    await expectNoErrorOverlay(authenticatedPage);
  });

  test('executions history renders the runs table', async ({
    authenticatedPage,
  }) => {
    await authenticatedPage.goto(
      brandPath(`${APP_ROUTES.AUTOMATION.RUNS}?view=runs`),
      {
        waitUntil: 'domcontentloaded',
      },
    );

    await expect(authenticatedPage).toHaveURL(/\/automation\/runs\?view=runs$/);
    await expect(
      executionsHistoryLocator(authenticatedPage).first(),
    ).toBeVisible();

    await expect(authenticatedPage.locator('body')).toBeVisible();
    await expectNoErrorOverlay(authenticatedPage);
  });

  test('execution rows link to the run page', async ({ authenticatedPage }) => {
    await authenticatedPage.goto(
      brandPath(`${APP_ROUTES.AUTOMATION.RUNS}?view=runs`),
      {
        waitUntil: 'domcontentloaded',
      },
    );

    await expect(
      executionsHistoryLocator(authenticatedPage).first(),
    ).toBeVisible();

    const detailsHref = brandPath(
      `${APP_ROUTES.AUTOMATION.RUNS}/${testWorkflowExecutions[0].id}`,
    );
    // The run name in the row links to the detail page.
    const nameLink = authenticatedPage
      .getByRole('table')
      .getByRole('link')
      .and(
        authenticatedPage.locator(`[href$="/${testWorkflowExecutions[0].id}"]`),
      );
    await expect(nameLink).toBeVisible({ timeout: 10_000 });
    await expect(nameLink).toHaveAttribute('href', detailsHref);

    // Clicking the rest of the row opens the right sidebar, which exposes the
    // "Open full page" link. Click the first cell's padding so the click
    // lands on the row, not on the name link.
    await authenticatedPage
      .getByRole('row')
      .filter({
        has: authenticatedPage.locator(
          `a[href$="/${testWorkflowExecutions[0].id}"]`,
        ),
      })
      .getByRole('cell')
      .first()
      .click({ position: { x: 4, y: 4 } });
    await authenticatedPage
      .getByRole('complementary', { name: 'Side panel' })
      .getByRole('button', { name: 'More actions' })
      .click();
    const detailsLink = authenticatedPage.getByRole('menuitem', {
      name: 'Open full page',
    });
    await expect(detailsLink).toBeVisible({ timeout: 10_000 });
    await expect(detailsLink).toHaveAttribute('href', detailsHref);

    await expect(authenticatedPage.locator('body')).toBeVisible();
    await expectNoErrorOverlay(authenticatedPage);
  });

  test('executions list pagination controls are interactive', async ({
    authenticatedPage,
  }) => {
    await authenticatedPage.goto(
      brandPath(`${APP_ROUTES.AUTOMATION.RUNS}?view=runs`),
      {
        waitUntil: 'domcontentloaded',
      },
    );

    await expect(
      executionsHistoryLocator(authenticatedPage).first(),
    ).toBeVisible();

    await tryClick(authenticatedPage, 'button:has-text("Next")');
    await tryClick(authenticatedPage, 'button:has-text("Previous")');

    await expect(authenticatedPage.locator('body')).toBeVisible();
    await expectNoErrorOverlay(authenticatedPage);
  });

  test('opening an execution from the list navigates to a detail view', async ({
    authenticatedPage,
  }) => {
    await authenticatedPage.goto(
      brandPath(`${APP_ROUTES.AUTOMATION.RUNS}?view=runs`),
      {
        waitUntil: 'domcontentloaded',
      },
    );

    await expect(
      executionsHistoryLocator(authenticatedPage).first(),
    ).toBeVisible();

    // The run name in the row is the link to the detail page.
    const nameLink = authenticatedPage
      .getByRole('table')
      .getByRole('link')
      .and(
        authenticatedPage.locator(`[href$="/${testWorkflowExecutions[0].id}"]`),
      );
    await expect(nameLink).toBeVisible();
    const destination = await nameLink.getAttribute('href');
    expect(destination).toMatch(/\/automation\/runs\/[^/]+$/);
    await nameLink.click();
    await expect
      .poll(() => new URL(authenticatedPage.url()).pathname)
      .toBe(destination);
    await expect(authenticatedPage.locator('body')).toBeVisible();
    await expectNoErrorOverlay(authenticatedPage);
  });

  test('execution detail route renders for a known execution id', async ({
    authenticatedPage,
  }) => {
    const execution = testWorkflowExecutions[0];

    await authenticatedPage.goto(
      brandPath(`/automation/runs/${execution.id}`),
      {
        waitUntil: 'domcontentloaded',
      },
    );

    await expect(authenticatedPage).toHaveURL(
      new RegExp(`/automation/runs/${execution.id}$`),
    );

    await expect(authenticatedPage.locator('body')).toBeVisible();
    await expectNoErrorOverlay(authenticatedPage);
  });

  test('execution detail route renders for the generic mock id', async ({
    authenticatedPage,
  }) => {
    await authenticatedPage.goto(
      brandPath(`${APP_ROUTES.AUTOMATION.RUNS}/mock-id`),
      {
        waitUntil: 'domcontentloaded',
      },
    );

    await expect(authenticatedPage).toHaveURL(/\/automation\/runs\/mock-id$/);

    await expect(authenticatedPage.locator('body')).toBeVisible();
    await expectNoErrorOverlay(authenticatedPage);
  });

  test('empty templates state renders without errors', async ({
    authenticatedPage,
  }) => {
    await mockWorkflowCrud(authenticatedPage, []);
    await mockWorkflowExecutions(authenticatedPage, []);
    await mockWorkflowTemplates(authenticatedPage, []);

    await authenticatedPage.goto(brandPath(WORKFLOW_TEMPLATES_ROUTE), {
      waitUntil: 'domcontentloaded',
    });

    await expect(authenticatedPage).toHaveURL(
      /\/automation\/workflows\/templates/,
    );
    await expect(authenticatedPage.locator('body')).toBeVisible();
    await expectNoErrorOverlay(authenticatedPage);
  });

  test('empty executions state renders without errors', async ({
    authenticatedPage,
  }) => {
    await mockWorkflowCrud(authenticatedPage, []);
    await mockWorkflowExecutions(authenticatedPage, []);
    await mockWorkflowTemplates(authenticatedPage, []);

    await authenticatedPage.goto(
      brandPath(`${APP_ROUTES.AUTOMATION.RUNS}?view=runs`),
      {
        waitUntil: 'domcontentloaded',
      },
    );

    await expect(authenticatedPage).toHaveURL(/\/automation\/runs\?view=runs$/);
    await expect(authenticatedPage.locator('body')).toBeVisible();
    await expectNoErrorOverlay(authenticatedPage);
  });
});
