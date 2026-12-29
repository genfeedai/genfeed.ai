import { EditorProjectStatus, IngredientFormat } from '@genfeedai/contracts';
import type { Page, Route } from '@playwright/test';
import { createPlaywrightMockApiRoutePattern } from '../../config/environment';
import { mockActiveSubscription } from '../../fixtures/api-mocks.fixture';
import { expect, test } from '../../fixtures/auth.fixture';
import { mockAgentSocketHandshake } from '../../utils/agent-socket';

const BRAND_ID = 'brand-1';
const THREAD_ID = 'thread-tools-e2e';
const OTHER_THREAD_ID = 'thread-other-e2e';
const CONVERSATION = `/test-org/brand-1/agent/${THREAD_ID}`;
const now = '2026-12-19T12:00:00.000Z';
const EDITOR_PROJECT = 'editor-project-1';
const CLIPPER_PROJECT = '000000000000000000001234';
const MOTION_PROJECT = 'motion-project-1';

const toolPanel = (page: Page) => page.getByTestId('creative-tool-panel');
const sidePanel = (page: Page) =>
  page.getByRole('complementary', { name: 'Side Panel' });
const composer = (page: Page) =>
  page.locator('main [contenteditable="true"]').first();

async function fulfillJson(route: Route, body: unknown): Promise<void> {
  await route.fulfill({
    body: JSON.stringify(body),
    contentType: 'application/json',
    status: 200,
  });
}

function projectCard(app: string, projectId: string): Record<string, unknown> {
  return {
    app,
    ctas: [],
    facts: [],
    id: `studio-project-${app}-${projectId}`,
    openHref: `/${app}/${projectId}`,
    previewAspect: 'landscape',
    previews: [],
    projectId,
    projectState: 'draft',
    title: `Launch ${app}`,
    type: 'studio_project_card',
  };
}

/** One conversation whose last message shows a card for each tool. */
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
  const otherThread = {
    ...thread,
    attributes: {
      ...thread.attributes,
      attentionState: 'updated',
      title: 'Another conversation',
    },
    id: OTHER_THREAD_ID,
  };
  const message = {
    attributes: {
      content: 'Here are your projects',
      createdAt: now,
      metadata: {
        uiActions: [
          projectCard('editor', EDITOR_PROJECT),
          projectCard('clipper', CLIPPER_PROJECT),
          projectCard('motion', MOTION_PROJECT),
        ],
      },
      role: 'assistant',
    },
    id: 'message-tools-e2e',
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
      await fulfillJson(route, {
        data: [thread, otherThread],
        meta: { ...meta, pageSize: 2, totalCount: 2 },
      });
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

async function mockProjects(page: Page): Promise<void> {
  await page.route(
    createPlaywrightMockApiRoutePattern('editor-projects/.+'),
    async (route) => {
      await fulfillJson(route, {
        data: {
          attributes: {
            name: 'Launch editor',
            settings: {
              backgroundColor: '#000000',
              format: IngredientFormat.LANDSCAPE,
              fps: 30,
              height: 1080,
              width: 1920,
            },
            status: EditorProjectStatus.DRAFT,
            totalDurationFrames: 300,
            tracks: [],
          },
          id: EDITOR_PROJECT,
          type: 'editor-project',
        },
      });
    },
  );
  await page.route('**/clipper-projects/*', async (route) => {
    await fulfillJson(route, {
      data: {
        attributes: { status: 'draft' },
        id: CLIPPER_PROJECT,
        type: 'clipper-projects',
      },
    });
  });
}

/** Opens a tool from its card in the conversation. */
async function openTool(page: Page, name: string): Promise<void> {
  await page.goto(CONVERSATION);
  await expect(composer(page)).toBeVisible();
  // Marks this very element: a remounted conversation would lose the mark.
  await composer(page).evaluate((element) => {
    element.setAttribute('data-e2e-mounted', 'true');
  });
  await page
    .getByRole('link', { name: new RegExp(`Open in ${name}`) })
    .first()
    .click();
  await expect(toolPanel(page)).toBeVisible();
}

async function expectConversationKept(page: Page): Promise<void> {
  expect(new URL(page.url()).pathname).toBe(CONVERSATION);
  await expect(page.locator('[data-e2e-mounted="true"]')).toBeVisible();
}

test.describe('Creative tools beside a conversation', () => {
  test.setTimeout(120_000);

  test.beforeEach(async ({ authenticatedPage: page }) => {
    await page.setViewportSize({ height: 900, width: 1440 });
    await mockAgentSocketHandshake(page);
    await mockActiveSubscription(page, { credits: 1000, plan: 'pro' });
    await mockConversation(page);
    await mockProjects(page);
  });

  test('opens the Editor timeline and closes it again', async ({
    authenticatedPage: page,
  }) => {
    await openTool(page, 'Editor');
    await expect(page).toHaveURL(/tool=editor%3Aeditor-project-1/);
    await expect(
      toolPanel(page).getByRole('button', { exact: true, name: 'Render' }),
    ).toBeInViewport({ ratio: 1 });
    await expectConversationKept(page);

    await sidePanel(page)
      .getByRole('button', { exact: true, name: 'Close Editor' })
      .click();
    await expect(toolPanel(page)).toBeHidden();
    await expect(page).not.toHaveURL(/tool=/);
    await expectConversationKept(page);
  });

  test("returns to the conversation from the Editor's own Back button", async ({
    authenticatedPage: page,
  }) => {
    await openTool(page, 'Editor');
    await toolPanel(page)
      .getByRole('button', { exact: true, name: 'Back' })
      .click();
    await expect(toolPanel(page)).toBeHidden();
    await expectConversationKept(page);
  });

  test('keeps the tool after a reload and closes it with Back', async ({
    authenticatedPage: page,
  }) => {
    await openTool(page, 'Clipper');
    await page.reload();
    await expect(toolPanel(page)).toBeVisible();

    await page.goBack();
    await expect(toolPanel(page)).toBeHidden();
    await expect(composer(page)).toBeVisible();
  });

  test('opens Motion beside the conversation', async ({
    authenticatedPage: page,
  }) => {
    await openTool(page, 'Motion');
    await expect(
      toolPanel(page).getByRole('textbox', { exact: true, name: 'Prompt' }),
    ).toBeVisible();
    await expectConversationKept(page);
  });

  test('gives the tool a column of its own from the top of the window', async ({
    authenticatedPage: page,
  }) => {
    await openTool(page, 'Motion');
    // The consent slot stays in the page once answered; empty, it is no banner.
    await expect(page.getByTestId('app-banner-shell')).toHaveCount(1);
    await expect
      .poll(async () => (await sidePanel(page).boundingBox())?.y)
      .toBe(0);
    const close = sidePanel(page).getByRole('button', {
      exact: true,
      name: 'Close Motion',
    });
    // Its tab closes it from the header row, clear of the panel toggles.
    await close.click({ trial: true });
    expect((await close.boundingBox())?.y).toBeLessThan(48);
  });

  test('closes the tool when another thread opens', async ({
    authenticatedPage: page,
  }) => {
    await openTool(page, 'Motion');
    await page
      .getByRole('link', { name: /Another conversation/ })
      .first()
      .click();
    await expect(page).toHaveURL(
      (url) =>
        url.pathname.endsWith(`/agent/${OTHER_THREAD_ID}`) &&
        !url.searchParams.has('tool'),
    );
    await expect(toolPanel(page)).toBeHidden();
  });
});
