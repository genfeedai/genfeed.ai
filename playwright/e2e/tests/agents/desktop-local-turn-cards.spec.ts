import type { Page, Route } from '@playwright/test';
import { expect, test } from '../../fixtures/auth.fixture';
import { assertNoErrorBoundaryFallback } from '../../utils/route-assertions';

const ORG = '/test-org/~';
const THREAD_ID = 'local-turn-cards-e2e';
const now = '2026-12-06T14:00:00.000Z';

const CARD = {
  description: 'Saved with the turn that ran on the local CLI.',
  id: 'local-turn-card-1',
  nextSteps: [
    {
      ctas: [
        {
          action: 'send_prompt',
          label: 'Make variations',
          payload: { prompt: 'Make three variations of this image.' },
        },
      ],
      description: 'Three takes on the same image.',
      id: 'variations',
      title: 'Make variations',
    },
  ],
  title: 'Pick the next step',
  type: 'next_steps_card',
};

async function fulfillJson(route: Route, body: unknown): Promise<void> {
  await route.fulfill({
    body: JSON.stringify(body),
    contentType: 'application/json',
    status: 200,
  });
}

// The composer stays disabled until the agent socket connects: complete only
// the socket.io handshake.
async function mockAgentSocketHandshake(page: Page): Promise<void> {
  await page.addInitScript(() =>
    Object.assign(window, { __playwright_socket_fixture: true }),
  );
  await page.routeWebSocket('**/socket.io/**', (connection) => {
    connection.send(
      `0${JSON.stringify({
        maxPayload: 1000000,
        pingInterval: 25000,
        pingTimeout: 20000,
        sid: 'local-turn-e2e',
        upgrades: [],
      })}`,
    );
    connection.onMessage((message) => {
      if (typeof message === 'string' && message.startsWith('40')) {
        connection.send('40{"sid":"local-turn-e2e"}');
      }
      if (message === '2') {
        connection.send('3');
      }
    });
  });
}

const thread = {
  attributes: {
    attentionState: null,
    brandId: null,
    contextVersion: 1,
    createdAt: now,
    kind: 'thread',
    parentThreadId: null,
    runStatus: null,
    runtimeKey: 'local/claude-cli',
    source: 'desktop-cli',
    status: 'active',
    title: 'Weekly Reel',
    updatedAt: now,
  },
  id: THREAD_ID,
  type: 'threads',
};

async function mockLocalThread(page: Page): Promise<void> {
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

    if (path === '' || path === '/') {
      await fulfillJson(route, {
        data: [thread],
        meta: { page: 1, pageSize: 1, totalCount: 1 },
      });
      return;
    }
    if (path === `/${THREAD_ID}/snapshot`) {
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
        source: 'desktop-cli',
        threadId: THREAD_ID,
        threadStatus: 'active',
        timeline: [],
        title: 'Weekly Reel',
      });
      return;
    }
    if (path === `/${THREAD_ID}/messages`) {
      await fulfillJson(route, {
        data: [
          {
            attributes: {
              content: 'Make an image for this week.',
              createdAt: now,
              metadata: { source: 'desktop-cli' },
              role: 'user',
            },
            id: 'local-turn-user',
            type: 'thread-message',
          },
          {
            attributes: {
              content: 'Here is the image. Pick what to do with it.',
              createdAt: now,
              metadata: { source: 'desktop-cli', uiActions: [CARD] },
              role: 'assistant',
            },
            id: 'local-turn-assistant',
            type: 'thread-message',
          },
        ],
        meta: { page: 1, pageSize: 2, totalCount: 2 },
      });
      return;
    }
    if (path === `/${THREAD_ID}`) {
      await fulfillJson(route, { data: thread });
      return;
    }
    await route.fallback();
  });
}

test.describe('Cards on a local runtime turn', () => {
  test.setTimeout(120_000);

  test('a reopened thread shows the cards saved with the local turn', async ({
    authenticatedPage: page,
  }) => {
    await page.setViewportSize({ height: 900, width: 1440 });
    await mockAgentSocketHandshake(page);
    await mockLocalThread(page);

    await page.goto(`${ORG}/agent/${THREAD_ID}?view=full`);
    await assertNoErrorBoundaryFallback(page);

    await expect(
      page.getByText('Here is the image. Pick what to do with it.'),
    ).toBeVisible();
    await expect(page.getByText(CARD.title)).toBeVisible();
    // A conversation step shows its title and a "Start" button.
    await expect(
      page.getByText('Three takes on the same image.'),
    ).toBeVisible();
    await expect(page.getByRole('button', { name: 'Start' })).toBeVisible();
  });
});
