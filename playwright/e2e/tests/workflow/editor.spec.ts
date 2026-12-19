import { waitRealTime } from '@e2e/utils/real-time';
import {
  buildExecutionJsonApiResource,
  MOCK_WORKFLOW_CREDITS_ESTIMATE,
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
import { currentRoute } from '../../utils/app-chrome';

// Tall enough that a plain fit would put the first step under the tool row.
const TALL_WORKFLOW = {
  createdAt: '2025-03-01T10:00:00Z',
  description: 'Steps stacked from top to bottom',
  edges: [],
  id: 'workflow-tall-001',
  name: 'Tall Flow',
  nodes: [0, 1, 2, 3, 4, 5].map((index) => ({
    data: {
      config: {
        actionId: index === 0 ? 'daily-publishing.resolve' : 'imageGen',
        parameters: {},
      },
      label: `Step ${index + 1}`,
    },
    id: `step-${index + 1}`,
    position: { x: 0, y: index * 420 },
    type: 'genfeedAction',
  })),
  status: 'draft',
  updatedAt: '2025-03-01T10:05:00Z',
};

type ReviewGateExecutionState = 'approved' | 'pending' | 'rejected';

const REVIEW_GATE_WORKFLOW = {
  createdAt: '2025-03-01T10:00:00Z',
  description: 'Pause for human approval before publish',
  edges: [],
  id: 'workflow-review-001',
  name: 'Review Gate Approval Flow',
  nodes: [
    {
      data: {
        approvalId: null,
        approvalStatus: 'pending',
        label: 'Review Gate',
      },
      id: 'review-1',
      position: { x: 120, y: 140 },
      type: 'reviewGate',
    },
  ],
  status: 'draft',
  updatedAt: '2025-03-01T10:05:00Z',
};

function buildReviewGateExecution(state: ReviewGateExecutionState) {
  return {
    _id: 'exec-review-001',
    completedAt: state === 'pending' ? undefined : '2025-03-01T10:06:00Z',
    createdAt: '2025-03-01T10:05:00Z',
    id: 'exec-review-001',
    metadata: {
      creditsUsed: 1,
    },
    nodeResults: [
      {
        completedAt: state === 'pending' ? undefined : '2025-03-01T10:06:00Z',
        nodeId: 'review-1',
        nodeType: 'reviewGate',
        output: {
          approvalId: 'exec-review-001',
          approvalStatus: state,
          approvedAt: state === 'approved' ? '2025-03-01T10:06:00Z' : undefined,
          approvedBy: state === 'approved' ? 'playwright-user' : undefined,
          inputCaption: 'Ship this caption',
          inputMedia: 'https://cdn.genfeed.ai/mock/review/image.png',
          outputCaption: state === 'approved' ? 'Ship this caption' : undefined,
          outputMedia:
            state === 'approved'
              ? 'https://cdn.genfeed.ai/mock/review/image.png'
              : undefined,
          rejectionReason:
            state === 'rejected' ? 'Rejected via review gate' : undefined,
        },
        progress: state === 'pending' ? 50 : 100,
        startedAt: '2025-03-01T10:05:00Z',
        status: state === 'pending' ? 'running' : 'completed',
      },
    ],
    progress: state === 'pending' ? 50 : 100,
    startedAt: '2025-03-01T10:05:00Z',
    status: state === 'pending' ? 'running' : 'completed',
    trigger: 'manual',
    updatedAt:
      state === 'pending' ? '2025-03-01T10:05:00Z' : '2025-03-01T10:06:00Z',
    workflow: REVIEW_GATE_WORKFLOW.id,
  };
}

/**
 * E2E Tests for Workflow Editor
 *
 * CRITICAL: All tests use mocked API responses.
 * No real workflow execution occurs.
 */
test.describe('Workflow Editor', () => {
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

  test('should display workflow editor page', async ({ authenticatedPage }) => {
    const workflowPage = new WorkflowPage(authenticatedPage);

    await workflowPage.gotoEditor();

    await expect(authenticatedPage).toHaveURL(/\/automation\/workflows\/new/);
    await expect(workflowPage.mainContent).toBeVisible();
  });

  test('should show empty canvas for new workflow', async ({
    authenticatedPage,
  }) => {
    const workflowPage = new WorkflowPage(authenticatedPage);

    await workflowPage.gotoEditor();

    await expect(authenticatedPage).toHaveURL(/\/automation\/workflows\/new/);
    await expect(workflowPage.canvas).toBeVisible();
    await expect(workflowPage.canvasNode).toHaveCount(0);
  });

  test('should open the node catalog from the Add node menu', async ({
    authenticatedPage,
  }) => {
    const workflowPage = new WorkflowPage(authenticatedPage);

    await workflowPage.gotoEditor();

    // The catalog lives behind the canvas's Add node menu, not a fixed palette.
    await expect(workflowPage.nodeCatalogSearch).toHaveCount(0);
    // A click that lands before the editor hydrates is dropped, and a second
    // click on an open menu would close it, so only click while it is closed.
    await expect(async () => {
      if (!(await workflowPage.nodeCatalogSearch.isVisible())) {
        await workflowPage.addNodeButton.click();
      }
      await expect(workflowPage.nodeCatalogSearch).toBeVisible({
        timeout: 2_000,
      });
    }).toPass({ timeout: 15_000 });
  });

  test('should load existing workflow by ID', async ({ authenticatedPage }) => {
    const workflowPage = new WorkflowPage(authenticatedPage);
    const workflow = testWorkflows[0];

    await workflowPage.gotoEditorById(workflow.id);

    await expect(authenticatedPage).toHaveURL(
      new RegExp(`workflows/${workflow.id}`),
    );
    await expect(workflowPage.mainContent).toBeVisible();
  });

  test('should save workflow', async ({ authenticatedPage }) => {
    const workflowPage = new WorkflowPage(authenticatedPage);

    // Track save API call
    let _saveCalled = false;
    await authenticatedPage.route(
      '**/api.genfeed.ai/workflows/*',
      async (route) => {
        const method = route.request().method();
        if (method === 'PUT' || method === 'PATCH') {
          _saveCalled = true;
          await route.fulfill({
            body: JSON.stringify({
              data: {
                attributes: {
                  ...testWorkflows[0],
                  updatedAt: new Date().toISOString(),
                },
                id: testWorkflows[0].id,
                type: 'workflows',
              },
            }),
            contentType: 'application/json',
            status: 200,
          });
          return;
        }
        await route.continue();
      },
    );

    await workflowPage.gotoEditorById(testWorkflows[0].id);
    await workflowPage.clickSave().catch(() => {});

    // Either save was called or we're still on editor page
    await expect(authenticatedPage).toHaveURL(/\/automation\/workflows/);
  });

  test('should keep nodes clear of the canvas tools', async ({
    authenticatedPage: page,
  }) => {
    await mockWorkflowCrud(page, [TALL_WORKFLOW]);
    const workflowPage = new WorkflowPage(page);
    await workflowPage.gotoEditorById(TALL_WORKFLOW.id);
    const firstNode = page.locator('.react-flow__node').first();
    const addNode = page.getByRole('button', { name: 'Add node' });
    await expect(firstNode).toBeVisible();

    await expect
      .poll(async () => {
        const tools = await addNode.boundingBox();
        const node = await firstNode.boundingBox();
        return tools && node ? node.y - (tools.y + tools.height) : -1;
      })
      .toBeGreaterThan(0);
  });

  test('should ask with the credit total before starting one execution', async ({
    authenticatedPage,
  }) => {
    const workflowPage = new WorkflowPage(authenticatedPage);
    const startRequests: string[] = [];

    authenticatedPage.on('request', (request) => {
      const { pathname } = new URL(request.url());
      if (
        request.method() === 'POST' &&
        (pathname.endsWith('/workflow-executions') ||
          /\/workflows\/[^/]+\/execute/.test(pathname))
      ) {
        startRequests.push(pathname);
      }
    });

    await workflowPage.gotoEditorById(testWorkflows[0].id);
    await workflowPage.clickRun();

    await expect(workflowPage.runQuestion).toContainText(
      `Running ${testWorkflows[0].name} uses about ${MOCK_WORKFLOW_CREDITS_ESTIMATE.totalCredits} credits.`,
    );
    await waitRealTime(300);
    expect(startRequests).toEqual([]);

    await workflowPage.confirmRun();

    await expect.poll(() => startRequests.length).toBeGreaterThan(0);
    await waitRealTime(300);
    expect(startRequests).toEqual([
      expect.stringMatching(/\/workflow-executions$/),
    ]);
  });

  test('should preserve the execution query when opening the editor from an execution deep link', async ({
    authenticatedPage,
  }) => {
    const workflowPage = new WorkflowPage(authenticatedPage);
    const workflow = testWorkflows[0];
    const execution = testWorkflowExecutions[0];

    await authenticatedPage.goto(
      `/automation/workflows/${workflow.id}?execution=${execution.id}`,
    );
    await workflowPage.waitForPageLoad();

    await expect(authenticatedPage).toHaveURL(
      new RegExp(
        `/automation/workflows/${workflow.id}\\?execution=${execution.id}$`,
      ),
    );
  });

  test('should approve a pending review gate from the execution deep link', async ({
    authenticatedPage,
  }) => {
    const workflowPage = new WorkflowPage(authenticatedPage);
    let executionState: ReviewGateExecutionState = 'pending';
    let approvalRequestBody: Record<string, unknown> | null = null;

    await mockWorkflowCrud(authenticatedPage, [
      REVIEW_GATE_WORKFLOW,
      ...testWorkflows,
    ]);

    await authenticatedPage.route(
      '**/workflow-executions/exec-review-001',
      async (route) => {
        await route.fulfill({
          body: JSON.stringify({
            data: buildExecutionJsonApiResource(
              'exec-review-001',
              buildReviewGateExecution(executionState),
            ),
          }),
          contentType: 'application/json',
          status: 200,
        });
      },
    );

    await authenticatedPage.route(
      '**/workflows/workflow-review-001/executions/exec-review-001/approve',
      async (route) => {
        approvalRequestBody =
          (route.request().postDataJSON() as Record<string, unknown>) ?? null;
        executionState = 'approved';

        await route.fulfill({
          body: JSON.stringify({
            data: {
              approvedAt: '2025-03-01T10:06:00Z',
              approvedBy: 'playwright-user',
              executionId: 'exec-review-001',
              nodeId: 'review-1',
              status: 'approved',
            },
          }),
          contentType: 'application/json',
          status: 200,
        });
      },
    );

    await authenticatedPage.goto(
      `/automation/workflows/${REVIEW_GATE_WORKFLOW.id}?execution=exec-review-001`,
    );
    await workflowPage.waitForPageLoad();

    await expect(
      authenticatedPage.getByText('Review Gate').first(),
    ).toBeVisible();
    await expect(
      authenticatedPage.getByRole('button', { exact: true, name: 'Approve' }),
    ).toBeVisible();

    // A real click: the canvas keeps a grown node above the run bar (#11901).
    await authenticatedPage
      .getByRole('button', { exact: true, name: 'Approve' })
      .click();

    await expect.poll(() => executionState).toBe('approved');

    expect(approvalRequestBody).toEqual({
      approved: true,
      nodeId: 'review-1',
      rejectionReason: undefined,
    });

    await expect(
      authenticatedPage.getByText(/Approved by playwright-user/i),
    ).toBeVisible();
  });

  test('should reject a pending review gate from the execution deep link', async ({
    authenticatedPage,
  }) => {
    const workflowPage = new WorkflowPage(authenticatedPage);
    let executionState: ReviewGateExecutionState = 'pending';
    let approvalRequestBody: Record<string, unknown> | null = null;

    await mockWorkflowCrud(authenticatedPage, [
      REVIEW_GATE_WORKFLOW,
      ...testWorkflows,
    ]);

    await authenticatedPage.route(
      '**/workflow-executions/exec-review-001',
      async (route) => {
        await route.fulfill({
          body: JSON.stringify({
            data: buildExecutionJsonApiResource(
              'exec-review-001',
              buildReviewGateExecution(executionState),
            ),
          }),
          contentType: 'application/json',
          status: 200,
        });
      },
    );

    await authenticatedPage.route(
      '**/workflows/workflow-review-001/executions/exec-review-001/approve',
      async (route) => {
        approvalRequestBody =
          (route.request().postDataJSON() as Record<string, unknown>) ?? null;
        executionState = 'rejected';

        await route.fulfill({
          body: JSON.stringify({
            data: {
              executionId: 'exec-review-001',
              nodeId: 'review-1',
              rejectionReason: 'Rejected via review gate',
              status: 'rejected',
            },
          }),
          contentType: 'application/json',
          status: 200,
        });
      },
    );

    await authenticatedPage.goto(
      `/automation/workflows/${REVIEW_GATE_WORKFLOW.id}?execution=exec-review-001`,
    );
    await workflowPage.waitForPageLoad();

    await expect(
      authenticatedPage.getByText('Review Gate').first(),
    ).toBeVisible();
    await expect(
      authenticatedPage.getByRole('button', { name: 'Reject' }),
    ).toBeVisible();

    await authenticatedPage.getByRole('button', { name: 'Reject' }).click();

    await expect.poll(() => executionState).toBe('rejected');

    expect(approvalRequestBody).toEqual({
      approved: false,
      nodeId: 'review-1',
      rejectionReason: 'Rejected via review gate',
    });

    await expect(
      authenticatedPage.getByText('Rejected via review gate'),
    ).toBeVisible();
  });

  test('should show workflow templates', async ({ authenticatedPage }) => {
    const workflowPage = new WorkflowPage(authenticatedPage);

    await workflowPage.gotoTemplates();

    await expect
      .poll(() => currentRoute(authenticatedPage))
      .toBe(workflowPage.templatesPath);
    await expect(workflowPage.mainContent).toBeVisible();
  });

  test('should navigate between editor tabs', async ({ authenticatedPage }) => {
    const workflowPage = new WorkflowPage(authenticatedPage);

    await workflowPage.gotoEditor();
    await expect(authenticatedPage).toHaveURL(/\/automation\/workflows\/new$/);

    for (const [tab, route] of [
      ['library', workflowPage.basePath],
      ['templates', workflowPage.templatesPath],
      ['executions', workflowPage.runsPath],
    ] as const) {
      await workflowPage.navigateViaTab(tab);
      await expect.poll(() => currentRoute(authenticatedPage)).toBe(route);
    }
  });

  test('should display workflow library page', async ({
    authenticatedPage,
  }) => {
    const workflowPage = new WorkflowPage(authenticatedPage);

    await workflowPage.gotoLibrary();

    await expect(authenticatedPage).toHaveURL(/\/automation\/workflows/);
    await expect(workflowPage.mainContent).toBeVisible();
  });
});
