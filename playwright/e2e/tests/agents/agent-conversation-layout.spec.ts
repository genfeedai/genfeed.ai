import type { Page, Route } from '@playwright/test';
import { expect, test } from '../../fixtures/auth.fixture';
import { mockAgentSocketHandshake } from '../../utils/agent-socket';
import { holdRequests } from '../../utils/block-skeleton-helpers';
import { assertNoErrorBoundaryFallback } from '../../utils/route-assertions';

const ORG = '/test-org/~';
const MASTER_ID = 'master-layout-e2e';
const CHILD_ID = 'child-layout-e2e';
const SPLIT_STORAGE_KEY = 'genfeed:agent-output-split';
const now = '2026-11-06T14:00:00.000Z';

const LONG_REPLY = [
  'Here is where the week stands.',
  '',
  '- Monday: two posts drafted and waiting in review.',
  '- Tuesday: one carousel queued for 09:00.',
  '- Wednesday: nothing yet, a good slot for a video.',
  '- Thursday: the launch thread goes out at 14:00.',
  '- Friday: one recap post, drafted from the analytics.',
  '',
  'Tell me which slot to fill first and I will draft it.',
].join('\n');

function threadResource(
  id: string,
  kind: 'master' | 'thread',
  title: string,
): Record<string, unknown> {
  return {
    attributes: {
      attentionState: null,
      brandId: null,
      contextVersion: 3,
      createdAt: now,
      kind,
      mode: 'plan',
      parentThreadId: kind === 'master' ? null : MASTER_ID,
      runStatus: null,
      source: 'agent',
      status: 'active',
      title,
      updatedAt: now,
    },
    id,
    type: 'threads',
  };
}

/** Eight turns, the last ending on an approved plan, so the master scrolls. */
function masterMessages(): Array<Record<string, unknown>> {
  const messages: Array<Record<string, unknown>> = [];
  for (const turn of [1, 2, 3, 4, 5, 6, 7, 8]) {
    messages.push({
      attributes: {
        content: `Schedule my posts for the week, take ${turn}`,
        createdAt: now,
        metadata: {},
        role: 'user',
      },
      id: `layout-user-${turn}`,
      type: 'thread-message',
    });
    messages.push({
      attributes: {
        content: LONG_REPLY,
        createdAt: now,
        metadata:
          turn === 8
            ? {
                proposedPlan: {
                  content:
                    'Pull the review queue, then schedule the approved drafts for the week.',
                  createdAt: now,
                  id: 'plan-1762437600000',
                  status: 'approved',
                  updatedAt: now,
                },
              }
            : {},
        role: 'assistant',
      },
      id: `layout-assistant-${turn}`,
      type: 'thread-message',
    });
  }
  return messages;
}

async function fulfillJson(route: Route, body: unknown): Promise<void> {
  await route.fulfill({
    body: JSON.stringify(body),
    contentType: 'application/json',
    status: 200,
  });
}

async function mockMaster(page: Page): Promise<void> {
  const threads = [
    threadResource(MASTER_ID, 'master', 'Master'),
    threadResource(CHILD_ID, 'thread', 'Price a week of posts'),
  ];

  await page.route('**/agent/threads**', async (route) => {
    const request = route.request();
    // `/agent/threads` is also a page URL: only API calls are mocked.
    if (
      request.isNavigationRequest() ||
      new URL(request.url()).searchParams.has('_rsc') ||
      request.headers().rsc === '1' ||
      request.method() !== 'GET'
    ) {
      await route.fallback();
      return;
    }
    const path = new URL(request.url()).pathname.replace(
      /^.*\/agent\/threads/,
      '',
    );

    if (path === '/master') {
      await fulfillJson(route, { data: threads[0] });
      return;
    }
    if (path === '' || path === '/') {
      await fulfillJson(route, {
        data: threads,
        meta: { page: 1, pageSize: threads.length, totalCount: threads.length },
      });
      return;
    }
    const snapshotMatch = path.match(/^\/([^/]+)\/snapshot$/);
    if (snapshotMatch) {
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
        title: 'Master',
      });
      return;
    }
    const messagesMatch = path.match(/^\/([^/]+)\/messages$/);
    if (messagesMatch) {
      const messages = messagesMatch[1] === MASTER_ID ? masterMessages() : [];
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
    const thread = threads.find((item) => item.id === threadMatch?.[1]);
    if (thread) {
      await fulfillJson(route, { data: thread });
      return;
    }
    await route.fallback();
  });
}

async function openMaster(page: Page): Promise<void> {
  await page.setViewportSize({ height: 900, width: 1440 });
  await mockAgentSocketHandshake(page);
  await mockMaster(page);
  await page.goto(`${ORG}/agent`);
  await assertNoErrorBoundaryFallback(page);
  await expect(
    page.getByText('Schedule my posts for the week, take 8'),
  ).toBeVisible();
}

test.describe('Agent master conversation layout', () => {
  test.setTimeout(120_000);

  test('restores a pending quote in full History and keeps its answer final after reload', async ({
    authenticatedPage: page,
  }) => {
    await page.setViewportSize({ height: 900, width: 1440 });
    await mockAgentSocketHandshake(page);
    await mockMaster(page);
    let isResolved = false;
    const answers: unknown[] = [];
    const request = {
      allowFreeText: false,
      createdAt: now,
      metadata: { kind: 'consequential', quoteId: 'quote-history' },
      options: [
        {
          id: 'approve',
          label: 'Approve image',
          description: 'One square image for 12 credits',
        },
        { id: 'cancel', label: 'Cancel image' },
      ],
      prompt: 'Generate one square image with the quoted model for 12 credits?',
      requestId: 'quote-history',
      runId: 'run-history',
      title: 'Confirm image quote',
    };
    await page.route(`**/agent/threads/${CHILD_ID}/**`, async (route) => {
      const path = new URL(route.request().url()).pathname;
      if (path.endsWith('/snapshot')) {
        await fulfillJson(route, {
          activeRun: {
            runId: 'run-history',
            status: isResolved ? 'completed' : 'awaiting_input',
          },
          lastAssistantMessage: null,
          lastSequence: isResolved ? 3 : 1,
          latestProposedPlan: null,
          latestUiBlocks: null,
          memorySummaryRefs: [],
          pendingApprovals: [],
          pendingInputRequests: isResolved ? [] : [request],
          profileSnapshot: null,
          sessionBinding: null,
          source: 'agent',
          threadId: CHILD_ID,
          threadStatus: 'active',
          // Historical input rows remain after the decision is resolved.
          timeline: [
            {
              createdAt: now,
              id: 'ask-history',
              sequence: 1,
              kind: 'input',
              label: request.title,
              requestId: request.requestId,
              runId: request.runId,
              status: 'pending',
            },
          ],
          title: 'Price a week of posts',
        });
      } else if (path.endsWith('/messages')) {
        await fulfillJson(route, {
          data: [
            {
              attributes: {
                content: 'Choose an option to continue.',
                createdAt: now,
                metadata: {},
                role: 'assistant',
              },
              id: 'history-assistant',
              type: 'thread-message',
            },
          ],
          meta: { page: 1, pageSize: 1, totalCount: 1 },
        });
      } else if (path.endsWith('/input-requests/quote-history/responses')) {
        answers.push(route.request().postDataJSON());
        isResolved = true;
        await fulfillJson(route, {
          requestId: request.requestId,
          resolvedAt: now,
          status: 'resolved',
          threadId: CHILD_ID,
        });
      } else {
        await route.fallback();
      }
    });

    await page.goto(`${ORG}/agent/${CHILD_ID}`);
    await assertNoErrorBoundaryFallback(page);
    await expect(
      page.getByRole('heading', { name: request.title }),
    ).toBeVisible();
    await page.reload();
    await expect(
      page.getByRole('heading', { name: request.title }),
    ).toBeVisible();
    await expect(page.getByText(request.prompt, { exact: true })).toBeVisible();
    await expect(
      page.getByRole('button', { name: /Approve image/ }),
    ).toHaveCount(1);
    await expect(
      page.getByRole('button', { name: /Cancel image/ }),
    ).toBeVisible();
    await page.getByRole('button', { name: /Approve image/ }).click();
    await expect.poll(() => answers.length).toBe(1);
    expect(answers[0]).toMatchObject({
      answer: 'Approve image',
      optionIds: ['approve'],
      expectedContextVersion: 3,
    });
    await page.reload();
    await expect(
      page.getByText('Choose an option to continue.', { exact: true }),
    ).toBeVisible();
    await expect(
      page.getByRole('heading', { name: request.title }),
    ).toHaveCount(0);
    await expect(
      page.getByRole('button', { name: /Approve image|Cancel image/ }),
    ).toHaveCount(0);
    expect(answers).toHaveLength(1);
  });

  test('quotes a double-clicked row and sends it with the answer', async ({
    authenticatedPage: page,
  }, testInfo) => {
    await openMaster(page);
    const row = page
      .getByText('Tuesday: one carousel queued for 09:00.')
      .last();
    await row.dblclick();
    const quote = page.getByRole('button', { exact: true, name: 'Quote' });
    await expect(quote).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath('quote-row.png') });
    await quote.click();

    const composer = page.locator(
      '[data-testid="agent-chat-input-shell"] [contenteditable="true"]',
    );
    await expect(composer).toContainText(
      '> Tuesday: one carousel queued for 09:00.',
    );
    await expect(composer).toBeFocused();
    await page.keyboard.type('Move this one to Friday.');
    await page.screenshot({ path: testInfo.outputPath('quote-composer.png') });
    await page.keyboard.press('Enter');

    const sent = page.locator('[data-message-role="user"]').last();
    await expect(sent.getByRole('blockquote')).toHaveText(
      'Tuesday: one carousel queued for 09:00.',
    );
    await expect(sent).toContainText('Move this one to Friday.');
    await page.screenshot({ path: testInfo.outputPath('quote-sent.png') });
  });

  test('keeps the prompt bar anchored while the transcript scrolls', async ({
    authenticatedPage: page,
  }) => {
    await openMaster(page);
    const pane = page.getByTestId('agent-output-agent-pane');
    const composer = pane.getByTestId('agent-column-composer');
    // The transcript scroll is the composer's sibling, never its parent.
    const scroll = composer.locator('xpath=preceding-sibling::div[1]');

    const paneBox = await pane.boundingBox();
    const composerAtBottom = await composer.boundingBox();
    // The prompt bar is the foot of the pane, not a row in the transcript.
    expect(
      Math.abs(
        (paneBox?.y ?? 0) +
          (paneBox?.height ?? 0) -
          ((composerAtBottom?.y ?? 0) + (composerAtBottom?.height ?? 0)),
      ),
    ).toBeLessThanOrEqual(2);

    // Scrolling the transcript to the top moves neither the prompt bar nor any
    // pinned prompt: nothing in the transcript sticks.
    await scroll.evaluate((node) => {
      node.scrollTop = 0;
    });
    await expect(
      page.getByText('Schedule my posts for the week, take 1'),
    ).toBeInViewport();
    const composerAtTop = await composer.boundingBox();
    expect(composerAtTop?.y).toBe(composerAtBottom?.y);
    await expect(pane.locator('.sticky')).toHaveCount(0);

    // No prompt minimap beside the transcript.
    await expect(
      page.getByRole('navigation', { name: 'Conversation prompts' }),
    ).toHaveCount(0);
  });

  test('loads the conversation as a skeleton with the bar where the real one lands', async ({
    authenticatedPage: page,
  }) => {
    await page.setViewportSize({ height: 900, width: 1440 });
    await mockAgentSocketHandshake(page);
    await mockMaster(page);
    // The read that fills the conversation stays open, so the skeleton stays.
    const held = await holdRequests(page, (url) =>
      url.pathname.endsWith(`/agent/threads/${MASTER_ID}/messages`),
    );
    await page.goto(`${ORG}/agent`);
    await held.whenHeld;

    const pane = page.getByTestId('agent-output-agent-pane');
    const skeleton = pane.getByTestId('conversation-skeleton');
    await expect(skeleton).toBeVisible();
    const loadingBar = await skeleton
      .getByTestId('prompt-bar-composer')
      .boundingBox();
    const paneBox = await pane.boundingBox();
    // The placeholder bar is a bar in the conversation track, not a band
    // across the pane: never wider than the track (max-w-3xl, 768px) and inset
    // by the track's side padding (16px) on both sides.
    const paneLeft = paneBox?.x ?? 0;
    const paneRight = paneLeft + (paneBox?.width ?? 0);
    const barLeft = loadingBar?.x ?? 0;
    const barRight = barLeft + (loadingBar?.width ?? 0);
    expect(loadingBar?.width ?? 0).toBeLessThanOrEqual(768);
    expect(barLeft - paneLeft).toBeGreaterThanOrEqual(16);
    expect(paneRight - barRight).toBeGreaterThanOrEqual(16);

    held.release();
    await expect(
      page.getByText('Schedule my posts for the week, take 8'),
    ).toBeVisible();
    await expect(skeleton).toHaveCount(0);
    const loadedBar = await pane
      .getByTestId('agent-column-composer')
      .getByTestId('agent-chat-input-shell')
      .boundingBox();

    // Same left edge, width and foot: the bar does not jump when the thread
    // arrives.
    for (const edge of ['x', 'width'] as const) {
      expect(
        Math.abs((loadingBar?.[edge] ?? 0) - (loadedBar?.[edge] ?? 0)),
      ).toBeLessThanOrEqual(2);
    }
    expect(
      Math.abs(
        (loadingBar?.y ?? 0) +
          (loadingBar?.height ?? 0) -
          ((loadedBar?.y ?? 0) + (loadedBar?.height ?? 0)),
      ),
    ).toBeLessThanOrEqual(2);
  });

  test('shows a user message as a bubble on the right with its time attached', async ({
    authenticatedPage: page,
  }) => {
    await openMaster(page);
    const pane = page.getByTestId('agent-output-agent-pane');
    const bubble = pane
      .locator('[data-message-role="user"]')
      .filter({ hasText: 'take 8' });
    const paneBox = await pane.boundingBox();
    const bubbleBox = await bubble.boundingBox();

    // Right-aligned and sized to its text, not a full-width bar.
    expect((bubbleBox?.x ?? 0) + (bubbleBox?.width ?? 0)).toBeGreaterThan(
      (paneBox?.x ?? 0) + (paneBox?.width ?? 0) / 2,
    );
    expect(bubbleBox?.width ?? 0).toBeLessThan((paneBox?.width ?? 0) * 0.6);

    // The time sits right under the bubble and shows on hover.
    const footer = bubble
      .locator('xpath=..')
      .getByTestId('agent-message-footer');
    await bubble.hover();
    await expect(footer).toHaveCSS('opacity', '1');
    const footerBox = await footer.boundingBox();
    expect(
      (footerBox?.y ?? 0) - ((bubbleBox?.y ?? 0) + (bubbleBox?.height ?? 0)),
    ).toBeLessThanOrEqual(4);
  });

  test('resizes the conversation and outputs panes from the divider and remembers it', async ({
    authenticatedPage: page,
  }) => {
    await openMaster(page);
    await page
      .getByRole('button', { name: 'Show outputs', exact: true })
      .click();
    const agent = page.getByTestId('agent-output-agent-pane');
    const divider = page.getByRole('separator', { name: 'Resize panes' });
    await expect(divider).toBeVisible();
    const before = await agent.boundingBox();
    const handle = await divider.boundingBox();

    await page.mouse.move(
      (handle?.x ?? 0) + (handle?.width ?? 0) / 2,
      (handle?.y ?? 0) + 200,
    );
    await page.mouse.down();
    await page.mouse.move((handle?.x ?? 0) + 200, (handle?.y ?? 0) + 200, {
      steps: 8,
    });
    await page.mouse.up();

    // The divider reports the agent's share; the pane follows it.
    const share = Number(await divider.getAttribute('aria-valuenow'));
    expect(share).toBeGreaterThan(55);
    const paneWidthAt = async (): Promise<number> =>
      (await agent.boundingBox())?.width ?? 0;
    // Half and half at the start, so the two panes are twice the agent's.
    const expectedWidth = ((before?.width ?? 0) * 2 * share) / 100;
    expect(expectedWidth - (before?.width ?? 0)).toBeGreaterThan(150);
    await expect
      .poll(async () => Math.abs((await paneWidthAt()) - expectedWidth))
      .toBeLessThanOrEqual(8);
    const stored = await page.evaluate(
      (key) => window.localStorage.getItem(key),
      SPLIT_STORAGE_KEY,
    );
    expect(Math.round(Number(stored) * 100)).toBe(share);

    // Outputs start closed on a fresh load; opened again, they keep the split.
    await page.reload();
    await expect(
      page.getByText('Schedule my posts for the week, take 8'),
    ).toBeVisible();
    await page
      .getByRole('button', { name: 'Show outputs', exact: true })
      .click();
    await expect(
      page.getByRole('button', { name: 'Hide outputs', exact: true }),
    ).toHaveAttribute('aria-expanded', 'true');
    await expect(divider).toBeVisible();
    await expect(divider).toHaveAttribute('aria-valuenow', String(share));
    await expect
      .poll(async () => Math.abs((await paneWidthAt()) - expectedWidth))
      .toBeLessThanOrEqual(8);

    // Double-click goes back to half and half.
    await divider.dblclick();
    await expect(divider).toHaveAttribute('aria-valuenow', '50');
    await expect
      .poll(async () => Math.abs((await paneWidthAt()) - (before?.width ?? 0)))
      .toBeLessThanOrEqual(2);
  });
});
