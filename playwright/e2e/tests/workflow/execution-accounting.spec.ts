import { formatCreditCost } from '@genfeedai/contracts/constants';
import {
  buildExecutionJsonApiResource,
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

test.describe('Workflow accounting display', () => {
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
  for (const actualCredits of [0.27, 0, null]) {
    test(`shows ${actualCredits === null ? 'the known cost while the total is unresolved' : `net cost ${actualCredits}`}`, async ({
      authenticatedPage,
    }, testInfo) => {
      const accounting = {
        estimate: null,
        estimatedCredits: 0.3,
        actualCredits,
        knownActualCredits: actualCredits === 0 ? 0 : 0.27,
        varianceCredits:
          actualCredits === null ? null : actualCredits === 0 ? -0.3 : -0.03,
        actualProviderCostMicros: actualCredits === null ? null : 125000,
        knownProviderCostMicros: 125000,
        nodes: [
          {
            nodeId: 'image',
            providerBreakdown: [
              {
                model: 'example-model',
                provider: 'replicate',
                actualProviderCostMicros:
                  actualCredits === null ? null : 125000,
                knownProviderCostMicros: 125000,
              },
            ],
            model: 'example-model',
            provider: 'replicate',
            estimatedCredits: 0.3,
            actualCredits,
            knownActualCredits: actualCredits === 0 ? 0 : 0.27,
            varianceCredits:
              actualCredits === null
                ? null
                : actualCredits === 0
                  ? -0.3
                  : -0.03,
            refundedCredits: 0.03,
            reservedCredits: 0,
            state: actualCredits === null ? 'indeterminate' : 'refunded',
            actualProviderCostMicros: actualCredits === null ? null : 125000,
            knownProviderCostMicros: 125000,
            unresolvedReasons: [],
          },
        ],
      };
      await authenticatedPage.route(
        '**/workflow-executions/exec-accounting',
        (route) =>
          route.fulfill({
            contentType: 'application/json',
            body: JSON.stringify({
              data: buildExecutionJsonApiResource('exec-accounting', {
                workflow: { id: testWorkflows[0].id, label: 'Image run' },
                workflowId: testWorkflows[0].id,
                status: 'COMPLETED',
                createdAt: '2026-09-05T09:00:00Z',
                startedAt: '2026-09-05T09:00:00Z',
                completedAt: '2026-09-05T09:00:10Z',
                accounting,
                nodeResults: [
                  {
                    nodeId: 'image',
                    nodeType: 'imageGen',
                    status: 'COMPLETED',
                    startedAt: '2026-09-05T09:00:00Z',
                  },
                ],
              }),
            }),
          }),
      );
      await new WorkflowPage(authenticatedPage).gotoExecutionById(
        'exec-accounting',
      );
      const runFacts = authenticatedPage
        .getByTestId('record-fact-line')
        .first();
      const knownCredits = formatCreditCost(accounting.knownActualCredits);
      // The estimate stands in only until a real cost is known.
      if (accounting.knownActualCredits > 0) {
        await expect(runFacts).toContainText(`Credits used${knownCredits}`);
        await expect(runFacts).not.toContainText('Estimated credits');
      } else {
        await expect(runFacts).toContainText(
          `Estimated credits${formatCreditCost(accounting.estimatedCredits)}`,
        );
        await expect(runFacts).not.toContainText('Credits used');
      }

      await authenticatedPage
        .getByRole('button', { name: 'Details: Image' })
        .click();
      const stepFacts = authenticatedPage
        .getByTestId('record-fact-line')
        .filter({ hasText: 'Provider' });
      await expect(stepFacts).toContainText('Modelexample-model');
      await expect(stepFacts).toContainText('Providerreplicate');
      // Missing figures are left out, never shown as a placeholder.
      await expect(
        authenticatedPage.getByRole('main').getByText(/unavailable|variance/i),
      ).toHaveCount(0);
      await authenticatedPage.screenshot({
        path: testInfo.outputPath('accounting-desktop.png'),
        fullPage: true,
      });
      await authenticatedPage.setViewportSize({ width: 390, height: 844 });
      await runFacts.scrollIntoViewIfNeeded();
      await expect(runFacts).toBeVisible();
      await expect(stepFacts).toBeVisible();
      await authenticatedPage.screenshot({
        path: testInfo.outputPath('accounting.png'),
        fullPage: true,
      });
    });
  }
});
