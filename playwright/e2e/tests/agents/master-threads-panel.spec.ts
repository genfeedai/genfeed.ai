import type { Locator, Page, Route } from '@playwright/test';
import { expect, test } from '../../fixtures/auth.fixture';
import { mockAgentSocketHandshake } from '../../utils/agent-socket';
import { chooseFilterOption } from '../../utils/filter-menu';
import { assertNoErrorBoundaryFallback } from '../../utils/route-assertions';
import { sidePanelToggle } from '../../utils/side-panel';

const ORG = '/test-org/~';
const MASTER_ID = 'master-thread-e2e';
const WORKING_ID = 'child-working-e2e';
const REVIEW_ID = 'child-review-e2e';
const NEEDS_ID = 'child-needs-e2e';
const SHARED_VIEW_ID = 'child-shared-view-e2e';
const OWN_ID = 'child-own-e2e';
const ANA_ID = 'user-ana-e2e';
const MARCO_ID = 'user-marco-e2e';
const ME_ID = 'user-me-e2e';
const now = '2026-10-29T10:00:00.000Z';

interface MockThread {
  accessLevel?: 'collaborate' | 'owner' | 'view';
  canManageShares?: boolean;
  userId?: string;
  attentionState?: 'running' | 'needs-input' | 'updated' | null;
  id: string;
  runStatus?: 'queued' | 'running' | 'waiting_input' | 'completed';
  kind: 'master' | 'thread';
  parentThreadId: string | null;
  status?: 'active' | 'archived';
  title: string;
}

function makeThreads(): MockThread[] {
  return [
    {
      id: MASTER_ID,
      kind: 'master',
      parentThreadId: null,
      title: 'Master',
    },
    {
      attentionState: 'running',
      id: WORKING_ID,
      runStatus: 'running',
      kind: 'thread',
      parentThreadId: MASTER_ID,
      title: 'Launch teaser cut',
    },
    {
      attentionState: 'updated',
      id: REVIEW_ID,
      kind: 'thread',
      parentThreadId: MASTER_ID,
      title: 'Carousel for the speaker drop',
    },
    {
      attentionState: 'needs-input',
      id: NEEDS_ID,
      kind: 'thread',
      parentThreadId: MASTER_ID,
      runStatus: 'waiting_input',
      title: 'Price a week of posts',
    },
  ];
}

function toResource(thread: MockThread) {
  return {
    attributes: {
      ...(thread.accessLevel ? { accessLevel: thread.accessLevel } : {}),
      ...(thread.canManageShares === undefined
        ? {}
        : { canManageShares: thread.canManageShares }),
      ...(thread.userId ? { userId: thread.userId } : {}),
      attentionState: thread.attentionState ?? null,
      brandId: null,
      contextVersion: 3,
      createdAt: now,
      kind: thread.kind,
      parentThreadId: thread.parentThreadId,
      runStatus: thread.runStatus ?? null,
      source: 'agent',
      status: thread.status ?? 'active',
      title: thread.title,
      updatedAt: now,
    },
    id: thread.id,
    type: 'threads',
  };
}

async function fulfillJson(route: Route, body: unknown, status = 200) {
  await route.fulfill({
    body: JSON.stringify(body),
    contentType: 'application/json',
    status,
  });
}

interface MockShare {
  id: string;
  level: 'collaborate' | 'view';
  scope: 'brand' | 'member' | 'organization';
  targetBrandId?: string | null;
  targetUserId?: string | null;
}

interface AgentMock {
  shares: MockShare[];
  planDecisions: Array<Record<string, unknown>>;
  statusPatches: Array<{ status: unknown; threadId: string }>;
  steers: Array<Record<string, unknown>>;
}

/** The master sent the speaker-drop carousel to a thread; its card is inline. */
const MASTER_TRANSFER_MESSAGE = {
  attributes: {
    content: 'I sent the carousel brief to its own thread.',
    createdAt: now,
    metadata: {
      uiActions: [
        {
          data: {
            transfer: {
              content: 'Make a carousel for the speaker drop',
              createdAt: now,
              deliveryMode: 'SEND_AND_RUN',
              destinationThreadId: REVIEW_ID,
              destinationThreadTitle: 'Carousel for the speaker drop',
              direction: 'outbound',
              id: 'transfer-e2e',
              progress: 100,
              retryCount: 0,
              sourceThreadId: MASTER_ID,
              sourceThreadTitle: 'Master',
              status: 'COMPLETED',
            },
          },
          id: 'agent-transfer:e2e',
          title: 'Conversation transfer',
          type: 'agent_transfer_card',
        },
      ],
    },
    role: 'assistant',
  },
  id: 'master-message-1',
  type: 'thread-message',
};

/** The plan the "Needs you" thread waits on. */
const WAITING_PLAN = {
  content: 'Price ten posts and two videos, then reply with a total.',
  createdAt: now,
  id: 'plan-e2e',
  status: 'awaiting_approval',
  updatedAt: now,
};

const MEMBERS = [
  { firstName: 'Ana', id: ANA_ID, lastName: 'Costa', role: 'Admin' },
  { firstName: 'Marco', id: MARCO_ID, lastName: 'Rossi', role: 'Creator' },
  { firstName: 'Vincent', id: ME_ID, lastName: 'Owner', role: 'Owner' },
];

/** The organization roster the share dialog and author labels read. */
async function mockMembers(page: Page): Promise<void> {
  await page.route(/\/members(\?.*)?$/, async (route) => {
    if (route.request().method() !== 'GET') {
      await route.fallback();
      return;
    }
    await fulfillJson(route, {
      data: MEMBERS.map((member) => ({
        attributes: {
          isActive: true,
          isDeleted: false,
          role: member.role,
          userId: member.id,
        },
        id: `member-${member.id}`,
        relationships: { user: { data: { id: member.id, type: 'user' } } },
        type: 'member',
      })),
      included: MEMBERS.map((member) => ({
        attributes: { firstName: member.firstName, lastName: member.lastName },
        id: member.id,
        type: 'user',
      })),
      meta: { page: 1, pageSize: MEMBERS.length, totalCount: MEMBERS.length },
    });
  });
}

/** Serves the master, the thread list, one child's transcript and the steer ack. */
async function mockMasterAndThreads(
  page: Page,
  extraThreads: MockThread[] = [],
): Promise<AgentMock> {
  const mock: AgentMock = {
    planDecisions: [],
    shares: [],
    statusPatches: [],
    steers: [],
  };
  const THREADS = [...makeThreads(), ...extraThreads];

  await mockAgentSocketHandshake(page);

  await page.route('**/agent/threads**', async (route) => {
    const request = route.request();
    // `/agent/threads` is also the page's own URL, requested as a document and
    // as an RSC fetch (`?_rsc=`): only API calls are mocked.
    if (
      request.isNavigationRequest() ||
      new URL(request.url()).searchParams.has('_rsc') ||
      request.headers().rsc === '1'
    ) {
      await route.fallback();
      return;
    }
    const path = new URL(request.url()).pathname.replace(
      /^.*\/agent\/threads/,
      '',
    );

    const sharesMatch = path.match(/^\/([^/]+)\/shares(?:\/([^/]+))?$/);
    if (sharesMatch) {
      const [, , shareId] = sharesMatch;
      if (request.method() === 'POST') {
        const body = request.postDataJSON() as Omit<MockShare, 'id'>;
        const known = mock.shares.find(
          (share) =>
            share.scope === body.scope &&
            (share.targetUserId ?? null) === (body.targetUserId ?? null),
        );
        if (known) {
          known.level = body.level;
        } else {
          mock.shares.push({ ...body, id: `share-${mock.shares.length + 1}` });
        }
        const saved = known ?? mock.shares[mock.shares.length - 1];
        await fulfillJson(route, {
          data: { attributes: saved, id: saved.id, type: 'thread-share' },
        });
        return;
      }
      if (request.method() === 'DELETE' && shareId) {
        mock.shares = mock.shares.filter((share) => share.id !== shareId);
        await fulfillJson(route, { deleted: true });
        return;
      }
      await fulfillJson(route, {
        data: mock.shares.map((share) => ({
          attributes: share,
          id: share.id,
          type: 'thread-share',
        })),
      });
      return;
    }

    if (request.method() === 'POST' && path.endsWith('/turns/stream')) {
      const body = request.postDataJSON() as Record<string, unknown>;
      mock.steers.push(body);
      await fulfillJson(
        route,
        {
          brandId: null,
          clientRequestId: body.clientRequestId ?? 'crid-e2e',
          contextId: 'ctx-e2e',
          contextVersion: 4,
          executionId: 'exec-steer-e2e',
          queuedAt: now,
          status: 'queued',
          threadId: path.split('/')[1],
        },
        202,
      );
      return;
    }

    if (request.method() === 'POST' && path.endsWith('/ui-actions')) {
      const body = request.postDataJSON() as Record<string, unknown>;
      mock.planDecisions.push({ ...body, threadId: path.split('/')[1] });
      await fulfillJson(
        route,
        {
          executionId: 'exec-plan-e2e',
          status: 'queued',
          threadId: path.split('/')[1],
        },
        202,
      );
      return;
    }

    const contextMatch = path.match(/^\/([^/]+)\/context$/);
    if (request.method() === 'PATCH' && contextMatch) {
      const thread = THREADS.find((item) => item.id === contextMatch[1]);
      await fulfillJson(route, { data: toResource(thread ?? THREADS[0]) });
      return;
    }

    const statusMatch = path.match(/^\/([^/]+)$/);
    if (request.method() === 'PATCH' && statusMatch) {
      const thread = THREADS.find((item) => item.id === statusMatch[1]);
      const body = request.postDataJSON() as { status?: unknown };
      if (thread && (body.status === 'archived' || body.status === 'active')) {
        thread.status = body.status;
        mock.statusPatches.push({ status: body.status, threadId: thread.id });
        await fulfillJson(route, { data: toResource(thread) });
        return;
      }
    }

    if (request.method() !== 'GET') {
      await route.fallback();
      return;
    }

    const snapshotMatch = path.match(/^\/([^/]+)\/snapshot$/);
    if (snapshotMatch) {
      const thread = THREADS.find((item) => item.id === snapshotMatch[1]);
      await fulfillJson(route, {
        activeRun: null,
        lastAssistantMessage: null,
        lastSequence: 1,
        latestProposedPlan:
          snapshotMatch[1] === NEEDS_ID
            ? {
                ...WAITING_PLAN,
                status:
                  mock.planDecisions.length > 0
                    ? 'approved'
                    : WAITING_PLAN.status,
              }
            : null,
        latestUiBlocks: null,
        memorySummaryRefs: [],
        pendingApprovals: [],
        pendingInputRequests: [],
        profileSnapshot: null,
        sessionBinding: null,
        source: 'agent',
        threadId: snapshotMatch[1],
        threadStatus: 'active',
        timeline: [],
        title: thread?.title ?? 'Thread',
      });
      return;
    }

    if (path === '/master') {
      await fulfillJson(route, { data: toResource(THREADS[0]) });
      return;
    }

    if (path === '' || path === '/') {
      const wantedStatus = new URL(request.url()).searchParams.get('status');
      const listed = THREADS.filter(
        (thread) =>
          !wantedStatus || (thread.status ?? 'active') === wantedStatus,
      );
      await fulfillJson(route, {
        data: listed.map(toResource),
        meta: { page: 1, pageSize: listed.length, totalCount: listed.length },
      });
      return;
    }

    const messagesMatch = path.match(/^\/([^/]+)\/messages$/);
    if (messagesMatch) {
      const [, threadId] = messagesMatch;
      const messages =
        threadId === MASTER_ID
          ? [MASTER_TRANSFER_MESSAGE]
          : threadId === REVIEW_ID
            ? [
                {
                  attributes: {
                    content: 'Make a carousel for the speaker drop',
                    createdAt: now,
                    metadata: {},
                    role: 'user',
                  },
                  id: 'review-message-1',
                  type: 'thread-message',
                },
                {
                  attributes: {
                    content: 'Five slides drafted, ready for your review.',
                    createdAt: now,
                    metadata: {},
                    role: 'assistant',
                  },
                  id: 'review-message-2',
                  type: 'thread-message',
                },
              ]
            : threadId === SHARED_VIEW_ID
              ? [
                  {
                    attributes: {
                      content: 'Pull last week’s top posts and summarise them.',
                      createdAt: now,
                      metadata: {},
                      role: 'user',
                      userId: ANA_ID,
                    },
                    id: 'shared-message-1',
                    type: 'thread-message',
                  },
                  {
                    attributes: {
                      content: 'Reels with a before/after opener won.',
                      createdAt: now,
                      metadata: {},
                      role: 'assistant',
                    },
                    id: 'shared-message-2',
                    type: 'thread-message',
                  },
                ]
              : threadId === NEEDS_ID
                ? [
                    {
                      attributes: {
                        content:
                          'I drafted a plan and paused for your approval.',
                        createdAt: now,
                        metadata: {
                          proposedPlan: WAITING_PLAN,
                        },
                        role: 'assistant',
                      },
                      id: 'needs-message-1',
                      type: 'thread-message',
                    },
                  ]
                : [];
      await fulfillJson(route, {
        data: messages,
        meta: {
          page: 1,
          pageSize: messages.length,
          totalCount: messages.length,
        },
      });
      return;
    }

    const threadMatch = path.match(/^\/([^/]+)$/);
    const thread = threadMatch
      ? THREADS.find((candidate) => candidate.id === threadMatch[1])
      : undefined;
    if (thread) {
      await fulfillJson(route, { data: toResource(thread) });
      return;
    }

    await route.fallback();
  });

  return mock;
}

/** The thread list in the app sidebar. */
function threadList(page: Page): Locator {
  return page.getByTestId('app-sidebar').getByTestId('agent-threads-panel');
}

/** The open conversation: the assistant, or the picked thread. */
function conversationPane(page: Page): Locator {
  return page.getByTestId('agent-conversation-page');
}

test.describe('Agent assistant and thread list', () => {
  test.setTimeout(120_000);

  test('leads the menu with the assistant and opens a picked thread on the full page', async ({
    authenticatedPage: page,
  }, testInfo) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (error) => pageErrors.push(error.message));
    await page.setViewportSize({ height: 900, width: 1440 });
    const mock = await mockMasterAndThreads(page);

    await page.goto(`${ORG}/agent`);
    await assertNoErrorBoundaryFallback(page);

    // The list is on the left with no panel to open; the conversation takes
    // the larger share.
    const list = page.getByTestId('app-sidebar');
    const conversation = conversationPane(page);
    const panel = threadList(page);
    await expect(panel).toBeVisible();
    await expect(conversation).toBeVisible();
    const listBox = await list.boundingBox();
    const conversationBox = await conversation.boundingBox();
    expect(listBox?.x ?? 0).toBeLessThan(conversationBox?.x ?? 0);
    expect(conversationBox?.width ?? 0).toBeGreaterThan(
      (listBox?.width ?? 0) * 2,
    );

    // The start screen is for a new workspace only: threads already exist here.
    await expect(page.getByTestId('agent-start-screen')).toHaveCount(0);
    // One list, and one column that holds it.
    await expect(page.getByTestId('agent-threads-panel')).toHaveCount(1);

    // The assistant leads the menu, above the threads, and is never listed as one.
    const assistant = list.getByTestId('app-sidebar-page-assistant');
    const workingRow = panel.getByTestId(
      `agent-threads-panel-thread-${WORKING_ID}`,
    );
    await expect(assistant).toBeVisible();
    await expect(
      panel.getByTestId(`agent-threads-panel-thread-${MASTER_ID}`),
    ).toHaveCount(0);
    await expect(workingRow.getByText('Working')).toBeVisible();
    const reviewRow = panel.getByTestId(
      `agent-threads-panel-thread-${REVIEW_ID}`,
    );
    await expect(reviewRow.getByText('Ready for review')).toBeVisible();
    const assistantBox = await assistant.boundingBox();
    const workingBox = await workingRow.boundingBox();
    expect(assistantBox?.y ?? 0).toBeLessThan(workingBox?.y ?? 0);
    await page.screenshot({ path: testInfo.outputPath('assistant-open.png') });

    // Open a thread: it replaces the assistant chat, and the URL names it.
    await reviewRow.click();
    await expect(page).toHaveURL(new RegExp(`/agent/${REVIEW_ID}$`));
    await expect(conversation).toContainText(
      'Five slides drafted, ready for your review.',
    );
    // Reading it clears the review status and keeps it marked open.
    await expect(
      panel
        .getByTestId(`agent-threads-panel-thread-${REVIEW_ID}`)
        .getByRole('link'),
    ).toHaveAttribute('aria-current', 'page');
    await page.screenshot({ path: testInfo.outputPath('thread-open.png') });

    // Steer it from its own prompt bar.
    const steerBox = conversation.getByRole('textbox');
    await steerBox.fill('Make slide 3 shorter');
    await conversation.getByRole('button', { name: 'Send message' }).click();
    await expect(steerBox).toHaveText('');
    await expect.poll(() => mock.steers).toHaveLength(1);
    expect(mock.steers[0]).toMatchObject({ content: 'Make slide 3 shorter' });
    await expect(page).toHaveURL(new RegExp(`/agent/${REVIEW_ID}$`));

    // The first menu row goes back to the assistant.
    await assistant.click();
    await expect(page).toHaveURL(/\/agent$/);
    await expect(conversation).not.toContainText(
      'Five slides drafted, ready for your review.',
    );
    expect(pageErrors).toEqual([]);
  });

  test('keeps compact rows across a reload and clearing the owner filter', async ({
    authenticatedPage: page,
  }, testInfo) => {
    await page.setViewportSize({ height: 900, width: 1440 });
    await mockMasterAndThreads(page, [
      {
        id: 'old',
        kind: 'thread',
        parentThreadId: null,
        runStatus: 'completed',
        title: 'Audience notes',
      },
      {
        id: 'done',
        kind: 'thread',
        parentThreadId: null,
        status: 'archived',
        title: 'Shipped reel',
      },
    ]);
    await page.goto(`${ORG}/agent`);
    const panel = threadList(page);
    const working = panel.getByTestId(
      `agent-threads-panel-thread-${WORKING_ID}`,
    );
    const picture = working.getByTestId('agent-thread-picture');
    await expect(picture).toHaveAttribute('data-size', 'xl');
    await panel.screenshot({ path: testInfo.outputPath('large.png') });
    await chooseFilterOption(page, 'Row size', /^Compact$/, panel);
    await expect(picture).toHaveAttribute('data-size', 'sm');
    await expect(
      panel.getByRole('button', { name: 'Filters', exact: true }),
    ).toBeVisible();
    await chooseFilterOption(page, 'Owner', /^Mine$/, panel);
    await panel.getByRole('button', { name: /^Filters/ }).click();
    await page.getByRole('menuitem', { name: 'Clear filters' }).click();
    await expect(page).toHaveURL(/\/agent$/);
    await expect(picture).toHaveAttribute('data-size', 'sm');
    await page.reload();
    await expect(picture).toHaveAttribute('data-size', 'sm');
    await expect(panel.getByText('Needs you')).toBeVisible();
    await expect(panel.getByText('Ready for review')).toBeVisible();
    await expect(
      panel.getByTestId('agent-threads-panel-thread-old').getByRole('link'),
    ).toHaveAccessibleName(/Audience notes.*Done/);
    await expect(
      panel.getByRole('button', { name: /^Resolved/ }),
    ).toBeVisible();
    await expect(
      panel.getByRole('button', { name: 'Filters', exact: true }),
    ).toBeVisible();
    await panel.screenshot({ path: testInfo.outputPath('compact.png') });
    const review = panel.getByTestId(`agent-threads-panel-thread-${REVIEW_ID}`);
    await review.getByRole('link').click();
    await expect(review.getByRole('link')).toHaveAttribute(
      'aria-current',
      'page',
    );
    await expect(conversationPane(page)).toContainText('Five slides drafted');
    await review.hover();
    await expect(review.getByRole('checkbox')).toHaveCSS('opacity', '1');
    await panel.screenshot({ path: testInfo.outputPath('compact-open.png') });
    await page.mouse.move(600, 400);
    await working.getByRole('link').focus();
    await page.keyboard.press('Tab');
    await expect(working.getByRole('checkbox')).toBeFocused();
    await page.keyboard.press('Space');
    await expect(working.getByRole('checkbox')).toBeChecked();
  });

  test('waits for generation without resolving the thread', async ({
    authenticatedPage: page,
  }) => {
    await page.setViewportSize({ height: 900, width: 1440 });
    const mock = await mockMasterAndThreads(page);
    await page.goto(`${ORG}/agent`);
    const panel = threadList(page);
    const row = panel.getByTestId(`agent-threads-panel-thread-${WORKING_ID}`);
    const menu = panel.getByRole('button', {
      name: 'Actions for Launch teaser cut',
    });
    await row.hover();
    await menu.click();
    await page.getByRole('menuitem', { name: 'Wait for generation' }).click();
    await expect(row).toBeHidden();
    const snoozed = panel.getByRole('button', { name: /^Snoozed/ });
    await expect(snoozed).toHaveAttribute('aria-expanded', 'false');
    await snoozed.press('Enter');
    await row.hover();
    await menu.click();
    await page.getByRole('menuitem', { name: 'Unsnooze' }).click();
    await expect(snoozed).toHaveCount(0);
    await expect(row).toBeVisible();
    expect(mock.statusPatches).toEqual([]);
  });

  test('opens the side panel beside the conversation, at full width and closed again', async ({
    authenticatedPage: page,
  }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (error) => pageErrors.push(error.message));
    await page.setViewportSize({ height: 900, width: 1440 });
    await mockMasterAndThreads(page);

    await page.goto(`${ORG}/agent`);
    await assertNoErrorBoundaryFallback(page);

    // No view dropdown (Studio, Board, Focus) anywhere on the page.
    await expect(
      page.getByRole('button', { name: /^(Studio|Board|Focus)$/ }),
    ).toHaveCount(0);

    const toggle = sidePanelToggle(page);
    const fullWidth = page.getByTestId('topbar-side-panel-full-width');
    const panel = page.locator('#workspace-context-inspector');
    const conversation = conversationPane(page);
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await expect(fullWidth).toHaveCount(0);

    await toggle.click();
    await expect(panel).toHaveAttribute('data-full-width', 'false');
    const [conversationBox, panelBox] = await Promise.all([
      conversation.boundingBox(),
      panel.boundingBox(),
    ]);
    expect(panelBox?.x ?? 0).toBeGreaterThanOrEqual(
      (conversationBox?.x ?? 0) + (conversationBox?.width ?? 0) - 1,
    );
    // The conversation is this page, so the panel does not offer a second one.
    await page.getByRole('button', { exact: true, name: 'Open a Tab' }).click();
    await expect(
      page
        .getByTestId('side-panel-list')
        .getByRole('button', { name: /^Chat/ }),
    ).toHaveAttribute('aria-disabled', 'true');

    await fullWidth.click();
    await expect(panel).toHaveAttribute('data-full-width', 'true');
    await expect(fullWidth).toHaveAccessibleName('Exit Full Width');
    await fullWidth.click();
    await expect(panel).toHaveAttribute('data-full-width', 'false');

    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await expect(fullWidth).toHaveCount(0);
    expect(pageErrors).toEqual([]);
  });

  test.describe('touch', () => {
    test.use({ hasTouch: true });
    test('on a phone opens the thread list in the menu and closes it on the picked thread', async ({
      authenticatedPage: page,
    }, testInfo) => {
      await page.setViewportSize({ height: 844, width: 390 });
      await mockMasterAndThreads(page);
      await page.goto(`${ORG}/agent`);
      await assertNoErrorBoundaryFallback(page);

      const menu = page.getByRole('dialog', { name: 'Navigation' });
      const conversation = conversationPane(page);
      await expect(conversation).toBeVisible();
      await expect(menu).toHaveCount(0);

      await page.getByRole('button', { name: 'Open navigation menu' }).click();
      const row = menu.getByTestId(`agent-threads-panel-thread-${REVIEW_ID}`);
      await expect(row).toBeVisible();

      await chooseFilterOption(page, 'Row size', /^Compact$/, menu);
      await expect(row.getByTestId('agent-thread-picture')).toHaveAttribute(
        'data-size',
        'sm',
      );
      await page.screenshot({ path: testInfo.outputPath('phone.png') });
      await row.getByRole('button', { name: /^Actions/ }).tap();
      await page.getByRole('menuitem', { name: 'Select', exact: true }).tap();
      await expect(row.getByRole('checkbox')).toBeChecked();
      await row.getByRole('checkbox').tap();
      await expect(menu.getByRole('toolbar')).toHaveCount(0);

      // Picking a thread shows its conversation.
      await row.click();
      await expect(page).toHaveURL(new RegExp(`/agent/${REVIEW_ID}$`));
      await expect(menu).toHaveCount(0);
      await expect(conversation).toContainText(
        'Five slides drafted, ready for your review.',
      );
    });
  });
  test('resolves a thread from the master conversation and reopens it from the panel', async ({
    authenticatedPage: page,
  }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (error) => pageErrors.push(error.message));
    await page.setViewportSize({ height: 900, width: 1440 });
    const mock = await mockMasterAndThreads(page);

    await page.goto(`${ORG}/agent`);
    await assertNoErrorBoundaryFallback(page);

    const card = page.getByTestId('agent-transfer-card');
    const panel = threadList(page);
    await expect(card).toContainText('Carousel for the speaker drop');
    await expect(
      panel.getByTestId(`agent-threads-panel-thread-${REVIEW_ID}`),
    ).toBeVisible();

    // Resolve from the card in the master conversation.
    await card.getByRole('button', { name: 'Resolve' }).click();
    await expect(card.getByTestId('agent-transfer-resolved')).toBeVisible();
    expect(mock.statusPatches).toEqual([
      { status: 'archived', threadId: REVIEW_ID },
    ]);

    // The panel moved it under Resolved: the same state, not a second copy.
    // Resolved starts folded with its count; open it to see the resolved row.
    await expect(
      panel
        .getByTestId('agent-threads-panel-list')
        .getByTestId(`agent-threads-panel-thread-${REVIEW_ID}`),
    ).toHaveCount(0);
    const resolvedToggle = panel.getByRole('button', { name: /^Resolved/ });
    await expect(resolvedToggle).toHaveAttribute('aria-expanded', 'false');
    await expect(resolvedToggle).toHaveText(/^Resolved\s*1$/);
    await resolvedToggle.click();
    const resolvedRow = panel
      .getByTestId('agent-threads-panel-group-resolved')
      .getByTestId(`agent-threads-panel-thread-${REVIEW_ID}`);
    await expect(resolvedRow).toBeVisible();
    await expect(resolvedRow.getByText('Resolved')).toBeVisible();

    // Reopen from the row's menu; the card follows. The menu shows on hover,
    // so point at the row first, as a mouse user does.
    await resolvedRow.hover();
    await panel
      .getByRole('button', {
        name: 'Actions for Carousel for the speaker drop',
      })
      .click();
    await page.getByRole('menuitem', { name: 'Reopen' }).click();
    await expect(card.getByTestId('agent-transfer-resolved')).toHaveCount(0);
    await expect(card.getByRole('button', { name: 'Resolve' })).toBeVisible();
    await expect(
      panel.getByTestId(`agent-threads-panel-thread-${REVIEW_ID}`),
    ).toBeVisible();
    expect(mock.statusPatches.at(-1)).toEqual({
      status: 'active',
      threadId: REVIEW_ID,
    });
    expect(pageErrors).toEqual([]);
  });
  test('approves a waiting plan in its thread and moves the row to Working', async ({
    authenticatedPage: page,
  }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (error) => pageErrors.push(error.message));
    await page.setViewportSize({ height: 900, width: 1440 });
    const mock = await mockMasterAndThreads(page);

    await page.goto(`${ORG}/agent`);
    await assertNoErrorBoundaryFallback(page);

    const panel = threadList(page);
    const conversation = conversationPane(page);
    const waiting = panel.getByTestId(`agent-threads-panel-thread-${NEEDS_ID}`);
    await expect(waiting).toBeVisible();
    await expect(waiting.getByText('Needs input')).toBeVisible();
    await expect(
      panel.getByTestId('agent-threads-panel-list').getByRole('heading'),
    ).toHaveCount(0);

    await waiting.click();
    await expect(page).toHaveURL(new RegExp(`/agent/${NEEDS_ID}$`));
    await expect(conversation).toContainText(
      'Price ten posts and two videos, then reply with a total.',
    );
    const decision = conversation.getByRole('group', { name: 'Plan decision' });
    await decision.getByRole('button', { name: 'Approve' }).click();

    // The approved plan leaves the prompt bar and reads Approved in the
    // conversation, with no decision left to take.
    await expect(decision).toHaveCount(0);
    await expect(conversation.getByTestId('agent-plan-dock')).toHaveCount(0);
    await expect(conversation.getByTestId('agent-plan-card')).toContainText(
      'Approved',
    );
    await expect.poll(() => mock.planDecisions).toHaveLength(1);
    expect(mock.planDecisions).toEqual([
      expect.objectContaining({
        action: 'approve_plan',
        payload: { planId: 'plan-e2e' },
        threadId: NEEDS_ID,
      }),
    ]);

    await expect(waiting.getByText('Working')).toBeVisible();
    expect(pageErrors).toEqual([]);
  });
  test('shares a thread with a teammate and opens one shared with the viewer', async ({
    authenticatedPage: page,
  }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (error) => pageErrors.push(error.message));
    await page.setViewportSize({ height: 900, width: 1440 });
    const mock = await mockMasterAndThreads(page, [
      {
        accessLevel: 'owner',
        attentionState: 'updated',
        canManageShares: true,
        id: OWN_ID,
        kind: 'thread',
        parentThreadId: MASTER_ID,
        title: 'Serum launch captions',
        userId: ME_ID,
      },
      {
        accessLevel: 'view',
        attentionState: 'updated',
        canManageShares: false,
        id: SHARED_VIEW_ID,
        kind: 'thread',
        parentThreadId: MASTER_ID,
        title: 'Weekly performance recap',
        userId: ANA_ID,
      },
    ]);
    await mockMembers(page);

    await page.goto(`${ORG}/agent`);
    await assertNoErrorBoundaryFallback(page);

    const list = page.getByTestId('app-sidebar');
    const panel = threadList(page);
    const conversation = conversationPane(page);
    const sharedRow = panel.getByTestId(
      `agent-threads-panel-thread-${SHARED_VIEW_ID}`,
    );
    const ownRow = panel.getByTestId(`agent-threads-panel-thread-${OWN_ID}`);
    await expect(sharedRow).toBeVisible();
    await expect(ownRow).toBeVisible();
    // A shared thread names its owner in the row.
    await expect(sharedRow).toContainText('Ana Costa');

    // "Shared with me" is a choice in the Filters menu, not a tab.
    await chooseFilterOption(page, 'Owner', /^Shared with me/, list);
    await expect(sharedRow).toBeVisible();
    await expect(ownRow).toHaveCount(0);
    // The filter lives in the URL, so a reload keeps it.
    await expect(page).toHaveURL(/[?&]owner=shared(&|$)/);
    await page.keyboard.press('Escape');

    // A thread shared as view-only: the owner is named on messages and there
    // is no prompt bar.
    await sharedRow.click();
    await expect(conversation).toContainText(
      'Reels with a before/after opener won.',
    );
    await expect(
      conversation.getByTestId('agent-message-author'),
    ).toContainText('Ana Costa');
    await expect(conversation).toContainText('Ask Ana Costa for “Can prompt”');
    await expect(conversation.getByRole('textbox')).toHaveCount(0);

    // Your own thread: Share sits in the row's menu, and picking a teammate
    // saves a "can prompt" share.
    await chooseFilterOption(page, 'Owner', /^All/, list);
    await page.keyboard.press('Escape');
    const openShareDialog = async (): Promise<void> => {
      await ownRow.hover();
      await panel
        .getByRole('button', { name: 'Actions for Serum launch captions' })
        .click();
      await page.getByRole('menuitem', { name: 'Share' }).click();
    };
    await openShareDialog();
    const dialog = page.getByRole('dialog', { name: 'Share this thread' });
    await dialog.getByRole('radio', { name: /Specific people/ }).click();
    await dialog
      .getByRole('combobox', { name: 'Access for Marco Rossi' })
      .click();
    await page.getByRole('option', { name: 'Can prompt' }).click();
    await expect
      .poll(() => mock.shares)
      .toEqual([
        expect.objectContaining({
          level: 'collaborate',
          scope: 'member',
          targetUserId: MARCO_ID,
        }),
      ]);
    await dialog.getByRole('button', { name: 'Done' }).click();
    // Reopening shows the access the server confirmed, not a leftover pick.
    await openShareDialog();
    await expect(
      dialog.getByRole('radio', { name: /Specific people/ }),
    ).toBeChecked();
    await dialog.getByRole('button', { name: 'Done' }).click();
    expect(pageErrors).toEqual([]);
  });
});
