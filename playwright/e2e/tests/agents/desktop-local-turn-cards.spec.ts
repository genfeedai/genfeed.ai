import type { Page, Route } from '@playwright/test';
import { expect, test } from '../../fixtures/auth.fixture';
import { assertNoErrorBoundaryFallback } from '../../utils/route-assertions';

const ORG = '/test-org/~';
const THREAD_ID = 'local-turn-cards-e2e';
const now = '2026-12-06T14:00:00.000Z';

const CARD = {
  ctas: [
    {
      action: 'send_prompt',
      label: 'Make variations',
      payload: { prompt: 'Make three variations of this image.' },
    },
  ],
  description: 'Saved with the turn that ran on the local CLI.',
  id: 'local-turn-card-1',
  title: 'Pick the next step',
  type: 'next_steps_card',
};

const IMAGE_CARD = {
  assetId: 'asset-follow-ups-1',
  assetKind: 'image',
  id: 'local-turn-image',
  images: ['https://cdn.genfeed.ai/e2e/follow-ups.png'],
  status: 'completed',
  title: 'Image generated',
  type: 'content_preview_card',
};

const WHAT_WORKED_CARD = {
  id: 'local-turn-what-worked',
  items: [
    {
      averageWatchSeconds: 11,
      id: 'post-what-worked-1',
      platform: 'instagram',
      postedAt: '2026-11-20T10:00:00.000Z',
      saves: 1200,
      source: 'own',
      title: 'Three-step skincare reel',
      url: 'https://www.instagram.com/reel/e2e',
      views: 48200,
    },
    {
      id: 'outlier-what-worked-1',
      multiple: 8.4,
      platform: 'tiktok',
      postedAt: '2026-11-28T10:00:00.000Z',
      source: 'outlier',
      title: 'Morning routine in 15 seconds',
      views: 910000,
    },
  ],
  periodDays: 30,
  title: 'What worked',
  type: 'what_worked_card',
};

const FOLLOW_UPS = [
  'Use this',
  'Make variations',
  'Animate',
  'Save as draft',
  'Schedule',
];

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

async function mockLocalThread(
  page: Page,
  uiActions: unknown[] = [CARD],
): Promise<void> {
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
              metadata: { source: 'desktop-cli', uiActions },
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
    await expect(
      page.getByRole('button', { name: 'Make variations' }),
    ).toBeVisible();
  });

  test('a finished image from a local turn carries the five follow-ups', async ({
    authenticatedPage: page,
  }) => {
    await page.setViewportSize({ height: 900, width: 1440 });
    await mockAgentSocketHandshake(page);
    await mockLocalThread(page, [IMAGE_CARD]);

    await page.goto(`${ORG}/agent/${THREAD_ID}?view=full`);
    await assertNoErrorBoundaryFallback(page);

    for (const label of FOLLOW_UPS) {
      await expect(page.getByRole('button', { name: label })).toBeVisible();
    }

    await page.getByRole('button', { name: 'Schedule' }).click();
    // The button speaks for the person: its prompt lands in the conversation,
    // and it asks for the approval card before anything is scheduled.
    await expect(
      page.getByText(/show me the approval card/u).first(),
    ).toBeVisible();
  });

  test('a local turn offers what worked and a pick goes back as the reference', async ({
    authenticatedPage: page,
  }) => {
    await page.setViewportSize({ height: 900, width: 1440 });
    await mockAgentSocketHandshake(page);
    await mockLocalThread(page, [WHAT_WORKED_CARD]);

    await page.goto(`${ORG}/agent/${THREAD_ID}?view=full`);
    await assertNoErrorBoundaryFallback(page);

    const card = page.getByTestId('what-worked-card');
    await expect(card).toBeVisible();
    await expect(card.getByText('What worked · last 30 days')).toBeVisible();
    await expect(card.getByText('Three-step skincare reel')).toBeVisible();
    await expect(card.getByText('48K')).toBeVisible();

    await card
      .getByTestId('what-worked-item')
      .nth(1)
      .getByRole('button', { name: 'Use as reference' })
      .click();
    // The prompt names the pick by id and never carries its caption.
    await expect(
      page.getByText(/the outlier post outlier-what-worked-1/u).first(),
    ).toBeVisible();
  });

  test('a local turn with nothing to learn from offers to continue without a reference', async ({
    authenticatedPage: page,
  }) => {
    await page.setViewportSize({ height: 900, width: 1440 });
    await mockAgentSocketHandshake(page);
    await mockLocalThread(page, [{ ...WHAT_WORKED_CARD, items: [] }]);

    await page.goto(`${ORG}/agent/${THREAD_ID}?view=full`);
    await assertNoErrorBoundaryFallback(page);

    await expect(page.getByText('Nothing to learn from yet')).toBeVisible();
    await page
      .getByRole('button', { name: 'Continue without a reference' })
      .click();
    await expect(
      page.getByText(/Carry on without a reference/u).first(),
    ).toBeVisible();
  });
});
