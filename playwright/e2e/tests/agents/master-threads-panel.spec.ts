import type { Page, Route } from '@playwright/test';
import { expect, test } from '../../fixtures/auth.fixture';
import { chooseFilterOption } from '../../utils/filter-menu';
import { assertNoErrorBoundaryFallback } from '../../utils/route-assertions';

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
        latestProposedPlan: null,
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
                          proposedPlan: {
                            content:
                              'Price ten posts and two videos, then reply with a total.',
                            createdAt: now,
                            id: 'plan-e2e',
                            status: 'awaiting_approval',
                            updatedAt: now,
                          },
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

/**
 * /agent opens with the right column closed; the Threads panel takes the right side
 * once the panel toggle in the top bar is pressed.
 */
async function openThreadsPanel(page: Page): Promise<void> {
  const toggle = page.getByTestId('topbar-panel-toggle');
  await expect(toggle).toBeVisible();
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
  await expect(toggle).toHaveAccessibleName('Hide threads');
}

test.describe('Agent master thread and Threads panel', () => {
  test.setTimeout(120_000);

  test('shows the master and Threads side by side, and steers a thread from the panel', async ({
    authenticatedPage: page,
  }, testInfo) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (error) => pageErrors.push(error.message));
    await page.setViewportSize({ height: 900, width: 1440 });
    const mock = await mockMasterAndThreads(page);

    await page.goto(`${ORG}/agent`);
    await assertNoErrorBoundaryFallback(page);
    await openThreadsPanel(page);

    // Master on the left, the Threads panel on the right, each half the page.
    const agent = page.getByTestId('agent-output-agent-pane');
    const output = page.getByTestId('agent-output-output-pane');
    await expect(agent).toBeVisible();
    await expect(output).toBeVisible();
    const [agentBox, outputBox] = await Promise.all([
      agent.boundingBox(),
      output.boundingBox(),
    ]);
    expect(agentBox?.x ?? 0).toBeLessThan(outputBox?.x ?? 0);
    expect(
      Math.abs((agentBox?.width ?? 0) - (outputBox?.width ?? 0)),
    ).toBeLessThanOrEqual(2);

    // The start screen is for a new workspace only: threads already exist here.
    await expect(page.getByTestId('agent-start-screen')).toHaveCount(0);

    // No nav column beside the agent: the rail, then master and Threads.
    await expect(page.getByTestId('desktop-sidebar-content')).toHaveCount(0);
    await expect(page.getByTestId('agent-thread-list-content')).toHaveCount(0);
    await expect(page.getByText('Conversations', { exact: true })).toHaveCount(
      0,
    );

    // The master never lists itself; its children sit in their groups.
    const panel = output.getByTestId('agent-threads-panel');
    await expect(panel).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath('threads-open.png') });
    await expect(
      panel.getByTestId(`agent-threads-panel-thread-${MASTER_ID}`),
    ).toHaveCount(0);
    await expect(
      panel
        .getByTestId('agent-threads-panel-group-working')
        .getByTestId(`agent-threads-panel-thread-${WORKING_ID}`),
    ).toBeVisible();
    await expect(
      panel
        .getByTestId('agent-threads-panel-group-readyForReview')
        .getByTestId(`agent-threads-panel-thread-${REVIEW_ID}`),
    ).toBeVisible();

    // One conversation design on both sides: no tab strip over the threads and
    // no "Master" header over the conversation.
    await expect(output.getByRole('tab')).toHaveCount(0);
    await expect(agent.locator(':scope > header')).toHaveCount(0);

    // Open a thread: it reads in place, and the URL names it.
    await panel.getByTestId(`agent-threads-panel-thread-${REVIEW_ID}`).click();
    const lightView = output.getByTestId('agent-thread-light-view');
    await expect(lightView).toBeVisible();
    await expect(page).toHaveURL(new RegExp(`/agent/${REVIEW_ID}$`));
    await expect(lightView).toContainText(
      'Five slides drafted, ready for your review.',
    );

    // Steer it without leaving the page.
    const steerBox = lightView.getByRole('textbox');
    await steerBox.fill('Make slide 3 shorter');
    await lightView.getByRole('button', { name: 'Send message' }).click();
    await expect(steerBox).toHaveText('');
    expect(mock.steers).toHaveLength(1);
    expect(mock.steers[0]).toMatchObject({
      content: 'Make slide 3 shorter',
      expectedContextVersion: 3,
      source: 'agent',
    });
    await expect(page).toHaveURL(new RegExp(`/agent/${REVIEW_ID}$`));

    // Back to the list, which has its own URL.
    await lightView.getByRole('button', { name: 'Threads' }).click();
    await expect(lightView).toHaveCount(0);
    await expect(panel).toBeVisible();
    await expect(page).toHaveURL(/\/agent\/threads$/);

    // The Agent owns one right-column toggle, including Context; the shell
    // does not add a separate Context button beside it.
    await expect(page.getByTestId('topbar-context-toggle')).toHaveCount(0);
    await page.getByTestId('topbar-panel-toggle').click();
    await expect(panel).toBeHidden();
    await openThreadsPanel(page);
    await expect(panel).toBeVisible();
    expect(pageErrors).toEqual([]);
  });

  test('waits for generation without resolving the thread', async ({
    authenticatedPage: page,
  }) => {
    await page.setViewportSize({ height: 900, width: 1440 });
    const mock = await mockMasterAndThreads(page);
    await page.goto(`${ORG}/agent`);
    await openThreadsPanel(page);
    const panel = page.getByTestId('agent-threads-panel');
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

  test('controls the right column with icons only: no view menu, expand and close from the top bar', async ({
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

    // The right column is closed first: one panel icon, nothing to expand.
    const toggle = page.getByTestId('topbar-panel-toggle');
    const topbarExpand = page.getByTestId('topbar-panel-expand');
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await expect(topbarExpand).toHaveCount(0);

    await openThreadsPanel(page);
    const agent = page.getByTestId('agent-output-agent-pane');
    await expect(topbarExpand).toBeVisible();
    // One expand icon: the top bar's. The column draws none of its own.
    await expect(page.getByTestId('agent-output-expand-output')).toHaveCount(0);

    // The top bar's icon takes the column to the full page and gives it back.
    await topbarExpand.click();
    await expect(agent).toBeHidden();
    await expect(topbarExpand).toHaveAccessibleName('Show agent');
    await topbarExpand.click();
    await expect(agent).toBeVisible();

    // The panel icon closes the column, and the conversation takes the page.
    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await expect(page.getByTestId('agent-right-column-closed')).toBeAttached();
    await expect(page.getByTestId('agent-output-output-pane')).toBeHidden();
    await expect(topbarExpand).toHaveCount(0);
    expect(pageErrors).toEqual([]);
  });

  test('on a small screen the panel icon switches panes, with no dropdown', async ({
    authenticatedPage: page,
  }) => {
    await page.setViewportSize({ height: 800, width: 1024 });
    await mockMasterAndThreads(page);
    await page.goto(`${ORG}/agent`);
    await assertNoErrorBoundaryFallback(page);

    const agent = page.getByTestId('agent-output-agent-pane');
    const output = page.getByTestId('agent-output-output-pane');
    await expect(agent).toBeVisible();
    await expect(
      page.getByRole('button', { name: /^(Orchestrator|Output)$/ }),
    ).toHaveCount(0);
    await expect(page.getByTestId('topbar-panel-expand')).toBeHidden();

    await openThreadsPanel(page);
    await expect(output).toBeVisible();
    await expect(agent).toBeHidden();

    await page.getByTestId('topbar-panel-toggle').click();
    await expect(agent).toBeVisible();
    await expect(output).toBeHidden();
  });

  test('opens a thread full size with the thread list on the left and goes back to the two columns', async ({
    authenticatedPage: page,
  }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (error) => pageErrors.push(error.message));
    await page.setViewportSize({ height: 900, width: 1440 });
    await mockMasterAndThreads(page);

    // A thread URL opens the two columns with that thread on the right.
    await page.goto(`${ORG}/agent/${REVIEW_ID}`);
    await assertNoErrorBoundaryFallback(page);
    const output = page.getByTestId('agent-output-output-pane');
    const lightView = output.getByTestId('agent-thread-light-view');
    await expect(page.getByTestId('agent-output-agent-pane')).toBeVisible();
    await expect(lightView).toContainText(
      'Five slides drafted, ready for your review.',
    );

    // Full size moves the thread list to the left and gives the conversation
    // the larger share, with a way back.
    await lightView.getByRole('button', { name: 'Open full page' }).click();
    await expect(page).toHaveURL(
      new RegExp(`/agent/${REVIEW_ID}\\?view=full$`),
    );
    await expect(page.getByTestId('agent-output-agent-pane')).toHaveCount(0);
    const list = page.getByTestId('agent-thread-list-pane');
    const conversation = page.getByTestId(
      'agent-thread-list-conversation-pane',
    );
    await expect(
      list.getByTestId(`agent-threads-panel-thread-${WORKING_ID}`),
    ).toBeVisible();
    const listBox = await list.boundingBox();
    const conversationBox = await conversation.boundingBox();
    expect(listBox?.x ?? 0).toBeLessThan(conversationBox?.x ?? 0);
    expect(conversationBox?.width ?? 0).toBeGreaterThan(
      (listBox?.width ?? 0) * 2,
    );

    // A thread in the list opens full size in place.
    await list.getByTestId(`agent-threads-panel-thread-${WORKING_ID}`).click();
    await expect(page).toHaveURL(
      new RegExp(`/agent/${WORKING_ID}\\?view=full$`),
    );
    await expect(list).toBeVisible();

    await page
      .getByRole('button', { name: 'Back to the orchestrator and threads' })
      .click();
    await expect(page).toHaveURL(new RegExp(`/agent/${WORKING_ID}$`));
    await expect(page.getByTestId('agent-output-agent-pane')).toBeVisible();
    await expect(lightView).toBeVisible();
    expect(pageErrors).toEqual([]);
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
    await openThreadsPanel(page);

    const card = page.getByTestId('agent-transfer-card');
    const panel = page
      .getByTestId('agent-output-output-pane')
      .getByTestId('agent-threads-panel');
    await expect(card).toContainText('Carousel for the speaker drop');
    await expect(
      panel
        .getByTestId('agent-threads-panel-group-readyForReview')
        .getByTestId(`agent-threads-panel-thread-${REVIEW_ID}`),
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
      panel.getByTestId('agent-threads-panel-group-readyForReview'),
    ).toHaveCount(0);
    const resolvedToggle = panel.getByRole('button', { name: /^Resolved/ });
    await expect(resolvedToggle).toHaveAttribute('aria-expanded', 'false');
    await expect(resolvedToggle).toHaveText(/^Resolved\s*·\s*1$/);
    await resolvedToggle.click();
    const resolvedRow = panel
      .getByTestId('agent-threads-panel-group-resolved')
      .getByTestId(`agent-threads-panel-thread-${REVIEW_ID}`);
    await expect(resolvedRow).toBeVisible();
    await expect(
      resolvedRow.getByRole('img', { name: 'Resolved' }),
    ).toBeVisible();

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
      panel
        .getByTestId('agent-threads-panel-group-readyForReview')
        .getByTestId(`agent-threads-panel-thread-${REVIEW_ID}`),
    ).toBeVisible();
    expect(mock.statusPatches.at(-1)).toEqual({
      status: 'active',
      threadId: REVIEW_ID,
    });
    expect(pageErrors).toEqual([]);
  });
  test('approves a waiting plan from the queue without leaving the master', async ({
    authenticatedPage: page,
  }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (error) => pageErrors.push(error.message));
    await page.setViewportSize({ height: 900, width: 1440 });
    const mock = await mockMasterAndThreads(page);

    await page.goto(`${ORG}/agent`);
    await assertNoErrorBoundaryFallback(page);
    await openThreadsPanel(page);

    const output = page.getByTestId('agent-output-output-pane');
    const panel = output.getByTestId('agent-threads-panel');
    const waiting = panel
      .getByTestId('agent-threads-panel-group-needsYou')
      .getByTestId(`agent-threads-panel-thread-${NEEDS_ID}`);
    await expect(waiting).toBeVisible();
    // Older threads stay folded, so the queue shows only live work.
    await expect(panel.getByRole('button', { name: /^Earlier/ })).toHaveCount(
      0,
    );

    await waiting.click();
    await expect(page).toHaveURL(new RegExp(`/agent/${NEEDS_ID}$`));
    const lightView = output.getByTestId('agent-thread-light-view');
    await expect(lightView).toContainText(
      'Price ten posts and two videos, then reply with a total.',
    );
    await lightView
      .getByRole('group', { name: 'Plan decision' })
      .getByRole('button', { name: 'Approve' })
      .click();

    await expect(
      lightView.getByRole('group', { name: 'Plan decision' }),
    ).toHaveCount(0);
    await expect(lightView.getByTestId('agent-thread-status')).toHaveText(
      'Running',
    );
    expect(mock.planDecisions).toEqual([
      expect.objectContaining({
        action: 'approve_plan',
        payload: { planId: 'plan-e2e' },
        threadId: NEEDS_ID,
      }),
    ]);

    // Back in the queue the thread has moved from Needs you to Working.
    await lightView.getByRole('button', { name: 'Threads' }).click();
    await expect(
      panel
        .getByTestId('agent-threads-panel-group-working')
        .getByTestId(`agent-threads-panel-thread-${NEEDS_ID}`),
    ).toBeVisible();
    await expect(
      panel.getByTestId('agent-threads-panel-group-needsYou'),
    ).toHaveCount(0);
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
        // Ready for review, so the row sits in a group that starts open.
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
        // Ready for review, so the row sits in a group that starts open.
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

    await page.goto(`${ORG}/agent/threads`);
    await assertNoErrorBoundaryFallback(page);

    const output = page.getByTestId('agent-output-output-pane');
    const panel = output.getByTestId('agent-threads-panel');
    const sharedRow = panel.getByTestId(
      `agent-threads-panel-thread-${SHARED_VIEW_ID}`,
    );
    const ownRow = panel.getByTestId(`agent-threads-panel-thread-${OWN_ID}`);
    await expect(sharedRow).toBeVisible();
    await expect(ownRow).toBeVisible();
    // A shared thread names its owner in the row.
    await expect(sharedRow).toContainText('Ana Costa');

    // "Shared with me" is a choice in the Filters menu, not a tab.
    await chooseFilterOption(page, 'Owner', /^Shared with me/, output);
    await expect(sharedRow).toBeVisible();
    await expect(ownRow).toHaveCount(0);
    // The filter lives in the URL, so a reload keeps it.
    await expect(page).toHaveURL(/[?&]owner=shared(&|$)/);
    await page.keyboard.press('Escape');

    // A thread shared as view-only: the owner is named on messages and there
    // is no prompt bar.
    await sharedRow.click();
    const lightView = output.getByTestId('agent-thread-light-view');
    await expect(lightView).toContainText(
      'Reels with a before/after opener won.',
    );
    await expect(lightView.getByTestId('agent-message-author')).toContainText(
      'Ana Costa',
    );
    await expect(
      lightView.getByTestId('agent-thread-access-badge'),
    ).toContainText('Can view');
    await expect(lightView.getByTestId('agent-thread-view-only')).toBeVisible();
    await expect(lightView.getByRole('textbox')).toHaveCount(0);
    await expect(lightView.getByTestId('agent-thread-more')).toHaveCount(0);

    // Your own thread: Share sits in the More menu beside the confirmed scope,
    // and picking a teammate saves a "can prompt" share.
    await lightView.getByRole('button', { name: 'Threads' }).click();
    await chooseFilterOption(page, 'Owner', /^All/, output);
    await page.keyboard.press('Escape');
    await ownRow.click();
    const moreButton = lightView.getByTestId('agent-thread-more');
    const shareItem = page.getByTestId('agent-thread-share-item');
    const shareScope = page.getByTestId('agent-thread-share-scope');
    await moreButton.click();
    await expect(shareScope).toHaveText('Private');
    await shareItem.click();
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
    await moreButton.click();
    await expect(shareScope).toHaveText('1 person');
    // Reopening shows the access the server confirmed, not a leftover pick.
    await shareItem.click();
    await expect(
      dialog.getByRole('radio', { name: /Specific people/ }),
    ).toBeChecked();
    await dialog.getByRole('button', { name: 'Done' }).click();
    expect(pageErrors).toEqual([]);
  });
});
