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

const BRIEF_CARD = {
  brandRules: ['Open on the product', 'Pacing: fast'],
  briefId: 'brief_e2e01',
  format: 'video',
  hook: 'Stop scrolling: this takes ten seconds',
  id: 'local-turn-brief',
  kitRevision: 7,
  lengthSeconds: 8,
  reference: {
    id: 'post-what-worked-1',
    source: 'own',
    title: 'Skincare reel',
  },
  scenes: [
    { durationSeconds: 3, id: 'scene-1', title: 'Open' },
    {
      description: 'Hands show the result',
      durationSeconds: 5,
      id: 'scene-2',
      title: 'Show',
    },
  ],
  title: 'Brief',
  type: 'brief_card',
  versionCount: 3,
};

const ON_BRAND = {
  brandMode: 'approved_brand',
  kitRevision: 7,
  referenceId: 'post-what-worked-1',
  rulesApplied: ['short-video'],
};

const VERSIONS_CARD = {
  briefId: 'brief_e2e01',
  id: 'local-turn-versions',
  rounds: 1,
  title: 'Versions',
  type: 'versions_card',
  versions: ['version-a', 'version-b', 'version-c'].map((assetId, index) => ({
    assetId,
    assetKind: 'video',
    id: `brief_e2e01-r1-${index + 1}`,
    label: `Version ${index + 1}`,
    onBrand: ON_BRAND,
    round: 1,
    status: index === 1 ? 'processing' : 'ready',
  })),
};

// Each tile follows its own asset: two are finished, one is still rendering.
async function mockVersionAssets(page: Page): Promise<void> {
  await page.route('**/ingredients/batch?**', async (route) => {
    const id = new URL(route.request().url()).searchParams.get('ids') ?? '';
    const isReady = id !== 'version-b';
    await fulfillJson(route, {
      data: [
        {
          attributes: {
            category: 'VIDEO',
            ...(isReady
              ? { cdnUrl: `https://cdn.genfeed.ai/e2e/${id}.mp4` }
              : {}),
            organizationId: 'mock-org-id-e2e-test',
            scope: 'USER',
            status: isReady ? 'GENERATED' : 'PROCESSING',
          },
          id,
          type: 'ingredients',
        },
      ],
    });
  });
}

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

/**
 * A Genfeed Desktop bridge with only what the Agent reads. A thread that runs
 * on a local CLI cannot send from the browser, so a button that speaks for the
 * person needs Desktop to be there. Anything else the page asks of the bridge
 * answers with nothing, and `on…` subscriptions return an unsubscribe function.
 */
async function installDesktopBridge(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const tolerant = <T extends object>(known: T): T =>
      new Proxy(known, {
        get(target, key) {
          if (key in target) {
            return Reflect.get(target, key);
          }
          if (typeof key === 'string' && key.startsWith('on')) {
            return () => () => undefined;
          }
          return async () => null;
        },
      });

    Object.defineProperty(window, 'genfeedDesktop', {
      configurable: true,
      value: tolerant({
        studio: tolerant({
          listDecisions: async () => [],
          listDelegations: async () => [],
          listRemoteSessions: async () => [],
          listSpecialists: async () => [],
        }),
        app: tolerant({
          getWindowChrome: async () => ({ isFullScreen: false }),
          detectLocalTools: async () => ({
            anyDetected: true,
            claude: true,
            codex: false,
            detected: ['claude'],
            grok: false,
          }),
        }),
      }),
    });
  });
}

async function mockLocalThread(
  page: Page,
  uiActions: unknown[] = [CARD],
): Promise<void> {
  await installDesktopBridge(page);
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
    // A conversation step shows its title and a "Start" button.
    await expect(
      page.getByText('Three takes on the same image.'),
    ).toBeVisible();
    await expect(page.getByRole('button', { name: 'Start' })).toBeVisible();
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

  test('a brief on one of your own videos keeps that video scene by scene', async ({
    authenticatedPage: page,
  }) => {
    await page.setViewportSize({ height: 900, width: 1440 });
    await mockAgentSocketHandshake(page);
    await mockLocalThread(page, [
      {
        ...BRIEF_CARD,
        lengthSeconds: 12.5,
        scenes: [
          {
            description: 'A hand opens a box',
            durationSeconds: 4,
            endSeconds: 4,
            fromReference: true,
            id: 'scene-1',
            startSeconds: 0,
            title: 'Hook',
          },
          {
            description: 'The product on a table',
            durationSeconds: 8.5,
            endSeconds: 12.5,
            fromReference: true,
            id: 'scene-2',
            startSeconds: 4,
            title: 'Product close-up',
          },
        ],
      },
    ]);

    await page.goto(`${ORG}/agent/${THREAD_ID}?view=full`);
    await assertNoErrorBoundaryFallback(page);

    const card = page.getByTestId('brief-card');
    await expect(card.getByTestId('brief-scenes-from-reference')).toBeVisible();
    await expect(card.getByTestId('brief-scenes')).toContainText('Hook');
    await expect(card.getByTestId('brief-scenes')).toContainText(
      'Product close-up',
    );
    await expect(card.getByTestId('brief-scene-span')).toHaveText([
      '0s to 4s',
      '4s to 12.5s',
    ]);
    // The reference read is charged like any run, so the card quotes no price.
    await expect(card).not.toContainText(/credit|price/iu);
  });

  test('a video request shows the brief first and generates nothing until a button is pressed', async ({
    authenticatedPage: page,
  }) => {
    await page.setViewportSize({ height: 900, width: 1440 });
    await mockAgentSocketHandshake(page);
    await mockLocalThread(page, [BRIEF_CARD]);

    await page.goto(`${ORG}/agent/${THREAD_ID}?view=full`);
    await assertNoErrorBoundaryFallback(page);

    const card = page.getByTestId('brief-card');
    await expect(card).toBeVisible();
    await expect(
      card.getByText('Stop scrolling: this takes ten seconds'),
    ).toBeVisible();
    await expect(card.getByTestId('brief-scenes')).toContainText('Open');
    await expect(card.getByTestId('brief-scenes')).toContainText('5s');
    await expect(card.getByTestId('brief-reference')).toContainText(
      'Skincare reel',
    );
    await expect(card.getByTestId('brief-kit')).toContainText('Revision 7');
    await expect(card.getByTestId('brief-kit')).toContainText(
      'Open on the product',
    );
    // No price anywhere on the card.
    await expect(card).not.toContainText(/credit|price/iu);
    // Nothing was sent: no prompt has reached the conversation yet.
    await expect(page.getByText(/versions of brief brief_e2e01/u)).toHaveCount(
      0,
    );

    await card.getByRole('button', { name: 'Generate 3 versions' }).click();
    await expect(
      page.getByText(/Generate 3 versions of brief brief_e2e01/u).first(),
    ).toBeVisible();
    await expect(
      card.getByRole('button', { name: 'Generate one' }),
    ).toBeDisabled();
  });

  test('three versions share one card, each with its own progress, and a pick carries on with that version', async ({
    authenticatedPage: page,
  }) => {
    await page.setViewportSize({ height: 900, width: 1440 });
    await mockAgentSocketHandshake(page);
    await mockVersionAssets(page);
    await mockLocalThread(page, [VERSIONS_CARD]);

    await page.goto(`${ORG}/agent/${THREAD_ID}?view=full`);
    await assertNoErrorBoundaryFallback(page);

    const card = page.getByTestId('versions-card');
    await expect(card).toBeVisible();
    const tiles = card.getByTestId('version-tile');
    await expect(tiles).toHaveCount(3);

    // Why it is on brand: the kit revision, the rule and the reference.
    await expect(tiles.first().getByTestId('version-on-brand')).toHaveText(
      'On brand: brand kit revision 7; rule short-video; reference post-what-worked-1.',
    );

    // The finished versions carry the result buttons; the one still rendering does not yet.
    await expect(
      tiles.nth(0).getByRole('button', { name: 'Make variations' }),
    ).toBeVisible();
    await expect(
      tiles.nth(2).getByRole('button', { name: 'Make variations' }),
    ).toBeVisible();
    await expect(
      tiles.nth(1).getByRole('button', { name: 'Make variations' }),
    ).toHaveCount(0);

    await tiles.nth(2).getByRole('button', { name: 'Use this' }).click();
    await expect(
      page.getByText(/Use this video \(asset version-c\)/u).first(),
    ).toBeVisible();
  });

  test('Generate more asks for another round of the same brief', async ({
    authenticatedPage: page,
  }) => {
    await page.setViewportSize({ height: 900, width: 1440 });
    await mockAgentSocketHandshake(page);
    await mockVersionAssets(page);
    await mockLocalThread(page, [VERSIONS_CARD]);

    await page.goto(`${ORG}/agent/${THREAD_ID}?view=full`);
    await assertNoErrorBoundaryFallback(page);

    await page
      .getByTestId('versions-card')
      .getByRole('button', { name: 'Generate more' })
      .click();
    await expect(
      page
        .getByText(
          /more versions of brief brief_e2e01 exactly as shown, as round 2/u,
        )
        .first(),
    ).toBeVisible();
  });
});
