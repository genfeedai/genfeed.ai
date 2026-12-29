import {
  APP_ROUTES,
  createBrandAppRoute,
} from '@genfeedai/contracts/constants';
import {
  mockActiveSubscription,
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
import { WorkflowPage } from '../../pages/workflow.page';
import { pageIdentity } from '../../utils/app-chrome';

const WORKFLOWS_ROUTE = createBrandAppRoute(
  'test-org',
  'brand-1',
  APP_ROUTES.AUTOMATION.WORKFLOWS,
);

test.describe('Core Automation Loop', () => {
  test.beforeEach(async ({ automationPage }) => {
    await mockActiveSubscription(automationPage, {
      credits: 1000,
      plan: 'pro',
    });
    await mockWorkflowCrud(automationPage, testWorkflows);
    await mockWorkflowExecutions(automationPage, testWorkflowExecutions);
    await mockWorkflowTemplates(automationPage, testWorkflowTemplates);
    await mockNodeTypes(automationPage, testNodeTypes);
  });

  test('workflow library stays available inside the Automation canvas', async ({
    automationPage,
  }) => {
    await automationPage.goto(WORKFLOWS_ROUTE);

    await expect(automationPage).toHaveURL(
      /\/test-org\/brand-1\/automation\/workflows$/,
    );
    await expect(
      automationPage.getByTestId('sidebar-shell').first(),
    ).toHaveAttribute('data-shell-section-label', 'Automation');
    await expect(
      automationPage.getByTestId('universal-workspace-shell'),
    ).toHaveAttribute('data-workspace-surface', 'automation');
    await expect(
      automationPage.getByTestId('workspace-canvas-layout'),
    ).toBeVisible();
    await expect(
      automationPage
        .getByRole('main')
        .getByRole('heading', { exact: true, level: 1, name: 'Workflows' }),
    ).toBeVisible();
    const library = automationPage.getByRole('region', {
      exact: true,
      name: 'All workflows',
    });
    await expect(library).toBeVisible();
    const workflow = testWorkflows[0];
    const openWorkflow = library.getByRole('link', {
      exact: true,
      name: `Open ${workflow.name}`,
    });
    await expect(openWorkflow).toBeVisible();
    await expect(openWorkflow).toHaveAttribute(
      'href',
      `${WORKFLOWS_ROUTE}/${workflow.id}`,
    );
    await automationPage
      .getByRole('button', { name: 'New Workflow' })
      .first()
      .click();
    const addWorkflow = automationPage.getByRole('dialog', {
      name: 'New workflow',
    });
    await expect(
      addWorkflow.getByRole('link', { name: 'Start from scratch' }),
    ).toHaveAttribute('href', /\/automation\/workflows\/new$/);
    await automationPage.keyboard.press('Escape');
    await expect(addWorkflow).toBeHidden();
    await expect(
      automationPage.getByRole('link', { name: 'Templates' }).first(),
    ).toBeVisible();
    await expect(
      automationPage.getByRole('link', { name: 'Agents' }).first(),
    ).toHaveAttribute('href', /\/automation\/agents$/);
  });

  test('template install flows into the editor bootstrap path', async ({
    automationPage,
  }) => {
    const workflowPage = new WorkflowPage(automationPage);

    await workflowPage.gotoTemplates();

    // Templates is a view of the Workflows page: the header names Workflows and
    // the Library / Templates switch beside the search shows the view.
    await expect(automationPage).toHaveURL(
      /\/automation\/workflows\/templates$/,
    );
    await expect(pageIdentity(automationPage, 'Workflows')).toBeVisible();
    await expect(
      automationPage
        .getByTestId('page-header')
        .getByRole('link', { exact: true, name: 'Templates' }),
    ).toBeVisible();
    // A template that is also in the system catalog is one installable row
    // (#7065), so "Use template" is a button that installs and opens it.
    // Like every media tile, it shows its actions while hovered.
    const tile = automationPage.getByTestId('workflow-template-card').first();
    await tile.hover();
    await tile
      .getByRole('button', { name: 'Use template', exact: true })
      .click();

    await expect(automationPage).toHaveURL(
      /\/automation\/workflows\/workflow-new$/,
    );
    await expect(automationPage.locator('.workflow-scope')).toBeVisible();
  });

  test('editor renders the canvas and stable workflow controls', async ({
    automationPage,
  }) => {
    const workflowPage = new WorkflowPage(automationPage);

    await workflowPage.gotoEditorById(testWorkflows[0].id);

    await expect(automationPage).toHaveURL(
      /\/automation\/workflows\/workflow-001/,
    );
    await expect(workflowPage.canvas.first()).toBeVisible();
    await expect(
      automationPage.getByText(/draft|published|archived/i).first(),
    ).toBeVisible();
    await expect(
      automationPage.getByRole('button', { name: 'Run' }).first(),
    ).toBeVisible();
    await expect(
      automationPage.getByRole('button', { name: 'Add node' }),
    ).toBeVisible();
    await automationPage
      .getByRole('button', { name: 'Workflow actions' })
      .click();
    await expect(
      automationPage.getByRole('menuitem', { name: 'Archive' }),
    ).toBeVisible();
  });

  test('run history and failed execution detail stay inspectable', async ({
    automationPage,
  }) => {
    const workflowPage = new WorkflowPage(automationPage);

    await workflowPage.gotoExecutions();

    await expect(automationPage).toHaveURL(/\/automation\/runs\?view=runs$/);
    await workflowPage.assertExecutionListVisible();
    await expect(automationPage.getByText('Completed').first()).toBeVisible();
    await expect(automationPage.getByText('Failed').first()).toBeVisible();

    await workflowPage.gotoExecutionById('exec-003');

    await expect(automationPage).toHaveURL(/\/automation\/runs\/exec-003/);
    await expect(
      automationPage.getByRole('button', { name: 'Resume run' }),
    ).toBeVisible();
    await expect(
      automationPage.getByRole('heading', { name: 'Steps' }),
    ).toBeVisible();
  });
});
