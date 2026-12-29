import type { Page, Route } from '@playwright/test';
import {
  mockActiveSubscription,
  mockNodeTypes,
  mockWorkflowCrud,
  mockWorkflowExecutions,
} from '../../fixtures/api-mocks.fixture';
import { expect, test } from '../../fixtures/auth.fixture';
import { testNodeTypes, testWorkflows } from '../../fixtures/test-data.fixture';
import { mockAgentSocketHandshake } from '../../utils/agent-socket';

const BRAND_ID = 'brand-canvas-e2e';
const THREAD_ID = 'thread-canvas-e2e';
const CONVERSATION = `/test-org/brand-1/agent/${THREAD_ID}`;
const now = '2026-12-19T12:00:00.000Z';
const WORKFLOW = testWorkflows[0];

const canvasModal = (page: Page) => page.getByTestId('workflow-canvas-modal');
const composer = (page: Page) =>
  page.locator('main [contenteditable="true"]').first();

async function fulfillJson(route: Route, body: unknown): Promise<void> {
  await route.fulfill({
    body: JSON.stringify(body),
    contentType: 'application/json',
    status: 200,
  });
}

/** One conversation of one brand: the picker lists that brand's workflows. */
async function mockConversation(page: Page): Promise<void> {
  const thread = {
    attributes: {
      attentionState: null,
      brandId: BRAND_ID,
      contextVersion: 1,
      createdAt: now,
      kind: 'thread',
      mode: 'plan',
      parentThreadId: null,
      runStatus: null,
      source: 'agent',
      status: 'active',
      title: 'Launch week',
      updatedAt: now,
    },
    id: THREAD_ID,
    type: 'threads',
  };
  const message = {
    attributes: {
      content: 'Build me a launch workflow',
      createdAt: now,
      metadata: {},
      role: 'user',
    },
    id: 'message-canvas-e2e',
    type: 'thread-message',
  };
  const meta = { page: 1, pageSize: 1, totalCount: 1 };

  await page.route('**/agent/threads**', async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname.replace(/^.*\/agent\/threads/, '');
    if (request.method() !== 'GET' || url.searchParams.has('_rsc')) {
      await route.fallback();
    } else if (path === '' || path === '/') {
      await fulfillJson(route, { data: [thread], meta });
    } else if (path.endsWith('/messages')) {
      await fulfillJson(route, { data: [message], meta });
    } else if (path.endsWith('/snapshot')) {
      await fulfillJson(route, {
        activeRun: null,
        lastAssistantMessage: null,
        lastSequence: 1,
        latestProposedPlan: null,
        latestUiBlocks: null,
        memorySummaryRefs: [],
        pendingApprovals: [],
        pendingInputRequests: [],
        profileSnapshot: null,
        sessionBinding: null,
        source: 'agent',
        threadId: THREAD_ID,
        threadStatus: 'active',
        timeline: [],
        title: 'Launch week',
      });
    } else if (path === `/${THREAD_ID}`) {
      await fulfillJson(route, { data: thread });
    } else {
      await route.fallback();
    }
  });
}

async function mockBrandWorkflows(page: Page): Promise<void> {
  await page.route(/\/workflows\?.*sort=/, async (route) => {
    await fulfillJson(route, {
      data: [
        {
          attributes: {
            brandId: BRAND_ID,
            createdAt: WORKFLOW.createdAt,
            description: WORKFLOW.description,
            label: WORKFLOW.name,
            lifecycle: WORKFLOW.status,
            updatedAt: WORKFLOW.updatedAt,
          },
          id: WORKFLOW.id,
          type: 'workflows',
        },
      ],
    });
  });
}

/** Opens the canvas from the conversation's workflow picker. */
async function openCanvas(page: Page): Promise<void> {
  await page.goto(`${CONVERSATION}?overlay=workflow-picker`);
  await expect(composer(page)).toBeVisible();
  // Marks this very element: a remounted conversation would lose the mark.
  await composer(page).evaluate((element) => {
    element.setAttribute('data-e2e-mounted', 'true');
  });
  await page.getByRole('button', { name: 'Open editor' }).first().click();
  await expect(
    canvasModal(page).locator('.react-flow__node', {
      hasText: 'Generate Image',
    }),
  ).toBeVisible();
}

async function expectConversationKept(page: Page): Promise<void> {
  await expect(canvasModal(page)).toBeHidden();
  await expect(page).not.toHaveURL(/workflow-canvas=/);
  expect(new URL(page.url()).pathname).toBe(CONVERSATION);
  await expect(page.locator('[data-e2e-mounted="true"]')).toBeVisible();
}

test.describe('Workflow canvas over a conversation', () => {
  test.setTimeout(120_000);

  test.beforeEach(async ({ authenticatedPage: page }) => {
    await page.setViewportSize({ height: 900, width: 1440 });
    await mockAgentSocketHandshake(page);
    await mockActiveSubscription(page, { credits: 1000, plan: 'pro' });
    await mockConversation(page);
    await mockWorkflowCrud(page, testWorkflows);
    await mockBrandWorkflows(page);
    await mockWorkflowExecutions(page, []);
    await mockNodeTypes(page, testNodeTypes);
  });

  test('opens in a modal and leaves the conversation mounted', async ({
    authenticatedPage: page,
  }) => {
    await openCanvas(page);
    await expect(page).toHaveURL(
      new RegExp(`${CONVERSATION}\\?.*workflow-canvas=${WORKFLOW.id}`),
    );

    await canvasModal(page).getByRole('button', { name: 'Close' }).click();
    await expectConversationKept(page);

    await page.goBack();
    await page.goForward();
    await expect(canvasModal(page)).toBeHidden();
  });

  test('closes with Back and with Escape, but not from a field', async ({
    authenticatedPage: page,
  }) => {
    await openCanvas(page);
    await page.goBack();
    await expect(canvasModal(page)).toBeHidden();
    await page.goForward();
    await expect(canvasModal(page)).toBeVisible();

    await canvasModal(page)
      .locator('.react-flow__node', { hasText: 'Generate Image' })
      .click();
    const settings = page.getByTestId('workflow-canvas-modal-sidebar');
    const prompt = settings.getByRole('textbox', {
      exact: true,
      name: 'Prompt',
    });
    await prompt.focus();
    await page.keyboard.press('Escape');
    await expect(canvasModal(page)).toBeVisible();

    await canvasModal(page).getByRole('button', { name: 'Close' }).focus();
    await page.keyboard.press('Escape');
    await expectConversationKept(page);
  });

  test('saves the last edit when it closes', async ({
    authenticatedPage: page,
  }) => {
    await openCanvas(page);
    await canvasModal(page)
      .locator('.react-flow__node', { hasText: 'Generate Image' })
      .click();
    const prompt = page
      .getByTestId('workflow-canvas-modal-sidebar')
      .getByRole('textbox', { exact: true, name: 'Prompt' });
    await prompt.fill('A neon alley at night');

    const saved = page.waitForRequest(
      (request) =>
        ['PATCH', 'PUT'].includes(request.method()) &&
        request.url().includes(`/workflows/${WORKFLOW.id}`) &&
        (request.postData() ?? '').includes('A neon alley at night'),
    );
    await canvasModal(page).getByRole('button', { name: 'Close' }).click();
    await saved;
    await expectConversationKept(page);
  });
});
