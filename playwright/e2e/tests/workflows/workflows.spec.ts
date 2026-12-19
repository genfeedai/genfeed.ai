import { brandPath } from '@e2e/utils/app-chrome';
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
import {
  isPlaywrightAuthBypassed,
  PLAYWRIGHT_AUTH_BYPASS_SKIP,
} from '../../utils/playwright-auth-bypass';

/**
 * The editor toolbar back-link renders `href(APP_ROUTES.AUTOMATION.WORKFLOWS)`
 * — an org/brand-scoped href, so only the suffix is stable. Built from the route
 * constant so a route rename travels with it instead of leaving a literal that
 * silently matches nothing (as `a[href="/workflows"]` did before the migration).
 */
const workflowsBackLinkSelector = `a[href$="${APP_ROUTES.AUTOMATION.WORKFLOWS}"]`;

test.describe('Workflows', () => {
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

  test('workflow detail renders restored editor chrome for an existing workflow', async ({
    authenticatedPage,
  }) => {
    const workflow = testWorkflows[1];

    const workflowPath = brandPath(
      `${APP_ROUTES.AUTOMATION.WORKFLOWS}/${workflow.id}`,
    );

    await authenticatedPage.goto(workflowPath, {
      waitUntil: 'domcontentloaded',
    });

    await expect
      .poll(() => new URL(authenticatedPage.url()).pathname)
      .toBe(workflowPath);
    await expect(
      authenticatedPage.locator(workflowsBackLinkSelector).first(),
    ).toBeVisible();
    const pageHeader = authenticatedPage.getByTestId('page-header');
    await expect(pageHeader.getByTestId('workflow-editor-run')).toBeVisible();
    // The workflow's context opens in the right panel from the topbar icon,
    // beside the canvas, and the same icon closes it.
    const contextToggle = authenticatedPage.getByTestId(
      'topbar-context-toggle',
    );
    await expect(contextToggle).toBeVisible();
    const contextPanel = authenticatedPage.getByTestId('context-sidebar');
    await expect(contextToggle).toHaveAttribute('aria-expanded', 'false');
    await expect(contextPanel).not.toBeInViewport();
    await contextToggle.click();
    await expect(contextPanel).toBeInViewport();
    await expect(
      contextPanel.getByText(workflow.name, { exact: true }),
    ).toBeVisible();
    await expect(
      authenticatedPage.locator('.react-flow').first(),
    ).toBeVisible();
    await contextToggle.click();
    await expect(contextPanel).not.toBeInViewport();
    await expect(
      pageHeader.getByRole('button', { name: 'Publish' }),
    ).toBeVisible();
    // The "..." menu sits in the page header's icon actions, right of the
    // title.
    await authenticatedPage
      .getByTestId('page-header-icon-actions')
      .getByRole('button', { name: 'Workflow actions' })
      .focus();
    await authenticatedPage.keyboard.press('Enter');
    await expect(
      authenticatedPage.getByRole('menuitem', { name: 'Archive' }),
    ).toBeVisible();
  });

  test('workflow creation route renders restored navigation and draft actions', async ({
    authenticatedPage,
  }) => {
    await authenticatedPage.goto(
      brandPath(APP_ROUTES.AUTOMATION.WORKFLOWS_NEW),
      {
        waitUntil: 'domcontentloaded',
      },
    );

    await expect
      .poll(() => new URL(authenticatedPage.url()).pathname)
      .toBe(brandPath(APP_ROUTES.AUTOMATION.WORKFLOWS_NEW));
    await expect(
      authenticatedPage.locator(workflowsBackLinkSelector).first(),
    ).toBeVisible();
    await expect(
      authenticatedPage
        .getByTestId('page-header')
        .getByRole('heading', { name: 'Untitled Workflow' }),
    ).toBeVisible();
    await expect(
      authenticatedPage.getByRole('button', { name: 'Publish' }),
    ).toBeVisible();
    await authenticatedPage
      .getByRole('button', { name: 'Workflow actions' })
      .click();
    await expect(
      authenticatedPage.getByRole('menuitem', { name: 'Archive' }),
    ).toBeVisible();
  });

  test('automation runs route renders the run history shell', async ({
    authenticatedPage,
  }) => {
    const executionsPath = brandPath(APP_ROUTES.AUTOMATION.RUNS);

    await authenticatedPage.goto(`${executionsPath}?view=runs`, {
      waitUntil: 'domcontentloaded',
    });

    await expect
      .poll(() => new URL(authenticatedPage.url()).pathname)
      .toBe(executionsPath);
    await expect(
      executionsHistoryLocator(authenticatedPage).first(),
    ).toBeVisible();
  });
});

// Outside the authenticated describe: its beforeEach shares the page with
// `unauthenticatedPage`, so the authenticated shell's late requests tripped the
// network guard (nightly shard 8). The skip must run before any fixture sets up.
test.describe('Workflows (unauthenticated)', () => {
  test.skip(isPlaywrightAuthBypassed(), PLAYWRIGHT_AUTH_BYPASS_SKIP);

  test('unauthenticated user is redirected away from workflow editor routes', async ({
    unauthenticatedPage,
  }) => {
    await unauthenticatedPage.goto(APP_ROUTES.AUTOMATION.WORKFLOWS_NEW, {
      waitUntil: 'domcontentloaded',
    });

    await unauthenticatedPage.waitForURL(/\/sign-in|\/login/, {
      timeout: 15000,
    });
    expect(unauthenticatedPage.url()).toMatch(/\/sign-in|\/login/);
  });

  test('unauthenticated user is redirected away from automation runs', async ({
    unauthenticatedPage,
  }) => {
    await unauthenticatedPage.goto(APP_ROUTES.AUTOMATION.RUNS, {
      waitUntil: 'domcontentloaded',
    });

    await unauthenticatedPage.waitForURL(/\/sign-in|\/login/, {
      timeout: 15000,
    });
    expect(unauthenticatedPage.url()).toMatch(/\/sign-in|\/login/);
  });
});
