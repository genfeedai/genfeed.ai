import { APP_ROUTES } from '@genfeedai/contracts/constants';
import {
  mockActiveSubscription,
  mockBrandsData,
  mockNodeTypes,
  mockWorkflowCrud,
  mockWorkflowExecutions,
} from '../../fixtures/api-mocks.fixture';
import { expect, test } from '../../fixtures/auth.fixture';
import {
  testNodeTypes,
  testWorkflowExecutions,
} from '../../fixtures/test-data.fixture';
import { WorkflowPage } from '../../pages/workflow.page';
import { brandPath } from '../../utils/app-chrome';

const PIXEL =
  'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';

const MOTION_WORKFLOW = {
  createdAt: '2026-12-01T00:00:00.000Z',
  description: 'Moves a still like a reference clip',
  edges: [
    {
      id: 'edge-image',
      source: 'still',
      sourceHandle: 'image',
      target: 'motion',
      targetHandle: 'image',
    },
    {
      id: 'edge-video',
      source: 'reference',
      sourceHandle: 'video',
      target: 'motion',
      targetHandle: 'video',
    },
  ],
  id: 'workflow-motion-price',
  name: 'Motion price',
  nodes: [
    {
      data: { image: PIXEL, label: 'Still', status: 'idle' },
      id: 'still',
      position: { x: 0, y: 0 },
      type: 'input-image',
    },
    {
      data: {
        label: 'Reference clip',
        status: 'idle',
        video: 'https://cdn.example.com/reference.mp4',
      },
      id: 'reference',
      position: { x: 0, y: 340 },
      type: 'input-video',
    },
    {
      data: {
        config: { actionId: 'motionControl', parameters: {} },
        label: 'Motion',
      },
      id: 'motion',
      position: { x: 420, y: 60 },
      type: 'genfeedAction',
    },
  ],
  status: 'active',
  updatedAt: '2026-12-01T00:00:00.000Z',
};

test.describe('Workflow step price', () => {
  test.setTimeout(120_000);

  test("shows a step's price and starts it with one click", async ({
    authenticatedPage: page,
  }) => {
    const starts: unknown[] = [];
    await mockActiveSubscription(page, { credits: 1000, plan: 'pro' });
    await mockWorkflowCrud(page, [MOTION_WORKFLOW]);
    await mockWorkflowExecutions(page, testWorkflowExecutions);
    await mockNodeTypes(page, testNodeTypes);
    await mockBrandsData(page, 3);
    await page.route('**/workflows/*/credits-estimate', async (route) => {
      const isOneStep = (route.request().postData() ?? '').includes('"motion"');
      await route.fulfill({
        json: {
          data: {
            availableCredits: 1000,
            hasInsufficientCredits: false,
            totalCredits: isOneStep ? 12 : 90,
          },
        },
      });
    });
    await page.route('**/workflows/*/execute', async (route) => {
      starts.push(route.request().postDataJSON());
      await route.fulfill({
        json: { data: { id: 'execution-motion', type: 'workflow-executions' } },
      });
    });
    await page.route('**/executions/*/stream', (route) =>
      route.fulfill({ body: '', contentType: 'text/event-stream' }),
    );

    await page.goto(
      brandPath(`${APP_ROUTES.AUTOMATION.WORKFLOWS}/${MOTION_WORKFLOW.id}`),
      { waitUntil: 'domcontentloaded' },
    );

    const step = page.locator('.react-flow__node[data-id="motion"]');
    await expect(step.getByText('12 credits')).toBeVisible();

    await step.getByRole('button', { name: 'Generate' }).click();

    await expect.poll(() => starts.length).toBe(1);
    expect(JSON.stringify(starts[0])).toContain('"motion"');
    await expect(new WorkflowPage(page).runQuestion).toBeHidden();
  });
});
