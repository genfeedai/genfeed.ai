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
import { assertNoErrorBoundaryFallback } from '../../utils/route-assertions';

/**
 * E2E Tests for Workflow Execution
 *
 * CRITICAL: All tests use mocked API responses.
 * No real workflow execution occurs.
 */
test.describe('Workflow Execution', () => {
  test.beforeEach(async ({ authenticatedPage }) => {
    await mockActiveSubscription(authenticatedPage, {
      credits: 1000,
      plan: 'pro',
    });
    await mockWorkflowCrud(authenticatedPage, testWorkflows);
    await mockWorkflowExecutions(authenticatedPage, testWorkflowExecutions);
    await mockWorkflowTemplates(authenticatedPage, testWorkflowTemplates);
    await mockNodeTypes(authenticatedPage, testNodeTypes);
  });

  test('should display execution list', async ({ authenticatedPage }) => {
    const workflowPage = new WorkflowPage(authenticatedPage);

    await workflowPage.gotoExecutions();

    await expect(authenticatedPage).toHaveURL(/automation\/runs/);
    await assertNoErrorBoundaryFallback(authenticatedPage, 'automation/runs');
    // `executionsHistoryLocator().first()` alone can match the "Recent runs"
    // heading even while the table is still loading or came back empty — it
    // is a health check for the surface, not proof the seeded rows rendered.
    // Assert an actual detail link per seeded execution ID instead.
    for (const execution of testWorkflowExecutions) {
      await expect(
        authenticatedPage
          .locator(`a[href$="/automation/runs/${execution.id}"]`)
          .first(),
      ).toBeVisible();
    }
  });

  test('should show execution details by ID', async ({ authenticatedPage }) => {
    const workflowPage = new WorkflowPage(authenticatedPage);
    const execution = testWorkflowExecutions[0];

    await workflowPage.gotoExecutionById(execution.id);

    await expect(authenticatedPage).toHaveURL(
      new RegExp(`automation/runs/${execution.id}`),
    );
    await assertNoErrorBoundaryFallback(
      authenticatedPage,
      `automation/runs/${execution.id}`,
    );
    // "Steps" only renders once `ExecutionDetailPage` has
    // loaded and mapped the execution successfully (not the loading,
    // error, or not-found branches) — a real signal, unlike the generic
    // app-shell `<main>`.
    await expect(
      authenticatedPage.getByRole('heading', { name: 'Steps' }),
    ).toBeVisible();
  });

  test('should display execution status (completed)', async ({
    authenticatedPage,
  }) => {
    const workflowPage = new WorkflowPage(authenticatedPage);
    const completedExec = testWorkflowExecutions.find(
      (e) => e.status === 'COMPLETED',
    );
    if (!completedExec) {
      throw new Error(
        'testWorkflowExecutions fixture is missing a COMPLETED execution',
      );
    }

    await workflowPage.gotoExecutionById(completedExec.id);

    await expect(authenticatedPage).toHaveURL(
      new RegExp(`automation/runs/${completedExec.id}`),
    );
    await assertNoErrorBoundaryFallback(
      authenticatedPage,
      `automation/runs/${completedExec.id}`,
    );

    // Assert the real displayed status, not just the "Steps" section title,
    // which renders identically regardless of which execution loaded. Every
    // finished step carries a same-named badge, so the first match is the
    // run's own badge in the page header.
    await expect(
      authenticatedPage.getByText('Completed', { exact: true }).first(),
    ).toBeVisible();

    // Open the details of the last ("publish") step and assert its real output —
    // `testWorkflowExecutions[0].results` (`nodesCompleted`, `outputUrl`) —
    // rendered, not just the section being present with no content.
    await authenticatedPage
      .getByRole('button', { name: 'Details: Publish' })
      .click();
    await expect(
      authenticatedPage.getByText(String(completedExec.results.outputUrl)),
    ).toBeVisible();
  });

  test('should display execution status (running)', async ({
    authenticatedPage,
  }) => {
    const workflowPage = new WorkflowPage(authenticatedPage);
    const runningExec = testWorkflowExecutions.find(
      (e) => e.status === 'RUNNING',
    );
    if (!runningExec) {
      throw new Error(
        'testWorkflowExecutions fixture is missing a RUNNING execution',
      );
    }

    await workflowPage.gotoExecutionById(runningExec.id);

    await expect(authenticatedPage).toHaveURL(
      new RegExp(`automation/runs/${runningExec.id}`),
    );
    await assertNoErrorBoundaryFallback(
      authenticatedPage,
      `automation/runs/${runningExec.id}`,
    );
    await expect(
      authenticatedPage.getByText('Running', { exact: true }).first(),
    ).toBeVisible();
  });

  test('should display execution status (failed)', async ({
    authenticatedPage,
  }) => {
    const workflowPage = new WorkflowPage(authenticatedPage);
    const failedExec = testWorkflowExecutions.find(
      (e) => e.status === 'FAILED',
    );
    if (!failedExec) {
      throw new Error(
        'testWorkflowExecutions fixture is missing a FAILED execution',
      );
    }

    await workflowPage.gotoExecutionById(failedExec.id);

    await expect(authenticatedPage).toHaveURL(
      new RegExp(`automation/runs/${failedExec.id}`),
    );
    await assertNoErrorBoundaryFallback(
      authenticatedPage,
      `automation/runs/${failedExec.id}`,
    );
    await expect(
      authenticatedPage.getByText('Failed', { exact: true }).first(),
    ).toBeVisible();

    // The failure notice is always visible for a failed run — not gated
    // behind opening a step — and names the step and the reason in plain words.
    const errorAlert = authenticatedPage
      .getByRole('alert')
      .filter({ hasText: 'This run stopped at Publish' });
    await expect(errorAlert).toBeVisible();
    await expect(
      errorAlert.getByText('The provider did not respond in time.'),
    ).toBeVisible();
    await expect(
      errorAlert.getByText(String(failedExec.results.error)),
    ).toHaveCount(0);
  });

  test('should show execution logs/results', async ({ authenticatedPage }) => {
    const workflowPage = new WorkflowPage(authenticatedPage);
    const execution = testWorkflowExecutions[0];

    // `mockWorkflowExecutions` (registered in `beforeEach`) already serves
    // this execution by ID with its logs/results normalized against the
    // real `ExecutionResult` contract (`nodeResults`, `progress`, `trigger`,
    // etc). A previous per-test override here posted a hand-built,
    // non-normalized payload (missing `nodeResults`, using fields the real
    // contract doesn't have) at an endpoint the app doesn't even call
    // (`/executions/:id` instead of `/workflow-executions/:id`), so it was
    // silently inert. There is nothing left for this test to add on top of
    // the shared mock.
    await workflowPage.gotoExecutionById(execution.id);

    await expect(authenticatedPage).toHaveURL(
      new RegExp(`automation/runs/${execution.id}`),
    );
    await assertNoErrorBoundaryFallback(
      authenticatedPage,
      `automation/runs/${execution.id}`,
    );

    // "Steps" renders whether or not there are any step results — assert the
    // fixture's 5 logs actually produced 5 rendered steps (4 "generate" and a
    // final "publish"), not the empty state.
    await expect(
      authenticatedPage.getByText('No steps recorded yet'),
    ).toHaveCount(0);
    const main = authenticatedPage.getByRole('main');
    await expect(main.getByText('Generate', { exact: true })).toHaveCount(
      execution.logs.length - 1,
    );
    await expect(main.getByText('Publish', { exact: true })).toHaveCount(1);

    // Open the details of the last ("publish") step and assert its real output —
    // `testWorkflowExecutions[0].results` — rendered.
    await authenticatedPage
      .getByRole('button', { name: 'Details: Publish' })
      .click();
    await expect(
      authenticatedPage.getByText(String(execution.results.outputUrl)),
    ).toBeVisible();
  });
});
