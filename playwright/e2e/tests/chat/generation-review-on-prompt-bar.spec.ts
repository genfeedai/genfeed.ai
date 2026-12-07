import { orgPath } from '@e2e/utils/app-chrome';
import { APP_ROUTES } from '@genfeedai/contracts/constants';
import type { Page, Route } from '@playwright/test';
import { expect, test } from '../../fixtures/auth.fixture';
import { AgentPage } from '../../pages/agent.page';
import { buildProtectedAppBootstrapPayload } from '../../utils/api-interceptor';
import { assertNoErrorBoundaryFallback } from '../../utils/route-assertions';

const THREAD_ID = 'thread-review-on-prompt-bar';
const CREATED_AT = '2026-12-06T10:00:00.000Z';
const MODEL_KEY = 'google/nano-banana-pro';

function collection<T>(items: T[], type: string, idPrefix: string) {
  return {
    data: items.map((item, index) => ({
      attributes: item,
      id: `${idPrefix}-${index}`,
      type,
    })),
    meta: { page: 1, pageSize: items.length, totalCount: items.length },
  };
}

type PendingInput = {
  allowFreeText: boolean;
  options: { id: string; label: string }[];
  prompt: string;
  requestId: string;
  title: string;
};

// The prompt bar stays disabled ("Offline") until the agent socket connects:
// complete only the socket.io handshake.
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
        sid: 'review-dock-e2e',
        upgrades: [],
      })}`,
    );
    connection.onMessage((message) => {
      if (typeof message === 'string' && message.startsWith('40')) {
        connection.send('40{"sid":"review-dock-e2e"}');
      }
      if (message === '2') {
        connection.send('3');
      }
    });
  });
}

/** A thread whose last message holds a generation review nothing has acted on. */
async function mockThread(
  page: Page,
  { pendingInput }: { pendingInput?: PendingInput } = {},
): Promise<void> {
  await mockAgentSocketHandshake(page);
  await page.route('**/agent/credits', (route) =>
    route.fulfill({
      body: JSON.stringify({ balance: 120, modelCosts: {} }),
      contentType: 'application/json',
      status: 200,
    }),
  );
  await page.route('**/runs/active', (route) =>
    route.fulfill({
      body: JSON.stringify({ data: [] }),
      contentType: 'application/json',
      status: 200,
    }),
  );
  await page.route(/\/threads(?:\?.*)?$/, (route) =>
    route.fulfill({
      body: JSON.stringify(collection([], 'threads', 'thread')),
      contentType: 'application/json',
      status: 200,
    }),
  );
  await page.route(`**/threads/${THREAD_ID}`, (route) =>
    route.fulfill({
      body: JSON.stringify({
        data: {
          attributes: {
            brandId: null,
            contextVersion: 1,
            createdAt: CREATED_AT,
            id: THREAD_ID,
            status: 'active',
            title: 'Review on the prompt bar',
            updatedAt: CREATED_AT,
          },
          id: THREAD_ID,
          type: 'threads',
        },
      }),
      contentType: 'application/json',
      status: 200,
    }),
  );
  await page.route(`**/threads/${THREAD_ID}/messages**`, (route) =>
    route.fulfill({
      body: JSON.stringify(
        collection(
          [
            {
              content: pendingInput
                ? 'One question before I plan it.'
                : 'Here is what I would generate.',
              createdAt: CREATED_AT,
              metadata: pendingInput
                ? {}
                : {
                    uiActions: [
                      {
                        generationParams: {
                          aspectRatio: '16:9',
                          model: MODEL_KEY,
                          outputs: 1,
                          prompt:
                            'Launch poster for the weekly show: a tangerine microphone on deep navy.',
                        },
                        generationType: 'image',
                        id: 'review-1',
                        title: 'Generate image',
                        type: 'generation_action_card',
                      },
                    ],
                  },
              role: 'assistant',
              threadId: THREAD_ID,
            },
          ],
          'thread-message',
          'message',
        ),
      ),
      contentType: 'application/json',
      status: 200,
    }),
  );
  await page.route(`**/threads/${THREAD_ID}/snapshot`, (route) =>
    route.fulfill({
      body: JSON.stringify({
        activeRun: null,
        lastAssistantMessage: null,
        lastSequence: 0,
        latestProposedPlan: null,
        latestUiBlocks: null,
        memorySummaryRefs: [],
        pendingApprovals: [],
        pendingInputRequests: pendingInput
          ? [{ ...pendingInput, isMultiSelect: false }]
          : [],
        profileSnapshot: null,
        sessionBinding: null,
        source: 'agent',
        threadId: THREAD_ID,
        threadStatus: 'active',
        timeline: [],
        title: 'Review on the prompt bar',
      }),
      contentType: 'application/json',
      status: 200,
    }),
  );
  // The picker offers only the models the organization turned on.
  await page.route('**/v1/auth/bootstrap**', (route) => {
    const bootstrap = buildProtectedAppBootstrapPayload();
    return route.fulfill({
      json: {
        ...bootstrap,
        settings: { ...bootstrap.settings, enabledModelIds: [MODEL_KEY] },
      },
    });
  });
  await page.route('**/models?**', (route) =>
    route.fulfill({
      body: JSON.stringify(
        collection(
          [
            {
              category: 'image',
              cost: 14,
              isActive: true,
              key: MODEL_KEY,
              label: 'Nano Banana Pro',
              provider: 'replicate',
            },
          ],
          'model',
          'model',
        ),
      ),
      contentType: 'application/json',
      status: 200,
    }),
  );
  await page.route('**/router/estimate-generation-credits', (route) =>
    route.fulfill({
      body: JSON.stringify({
        credits: 14,
        isAvailable: true,
        modelKey: MODEL_KEY,
      }),
      contentType: 'application/json',
      status: 200,
    }),
  );
}

async function openThread(page: Page): Promise<void> {
  const url = orgPath(`${APP_ROUTES.AGENT.ROOT}/${THREAD_ID}?view=full`);
  await page.goto(url, { waitUntil: 'domcontentloaded' });
  await assertNoErrorBoundaryFallback(page, url);
}

test.describe('Agent generation review on the prompt bar', () => {
  test('a waiting review sits above the prompt bar, which takes the comment', async ({
    authenticatedPage,
  }) => {
    await mockThread(authenticatedPage);
    await openThread(authenticatedPage);

    const dock = authenticatedPage.getByTestId('generation-review-dock');
    await expect(dock).toBeVisible({ timeout: 20_000 });
    await expect(
      authenticatedPage.getByTestId('generation-review-dock-slot'),
    ).toContainText('Launch poster for the weekly show');
    await expect(dock).toContainText('Waiting for you');
    await expect(
      dock.getByRole('button', { name: 'Generate image' }),
    ).toBeVisible();
    await expect(
      dock.getByRole('button', { name: 'Decline this generation' }),
    ).toBeVisible();

    // The conversation holds no second copy of the review or its prompt field.
    const column = authenticatedPage.getByTestId('agent-conversation-column');
    await expect(column.locator('#gen-action-prompt')).toHaveCount(0);

    // The prompt bar is the comment field.
    await expect(
      authenticatedPage.locator(
        '[data-placeholder="Tell the agent what to change"]',
      ),
    ).toHaveCount(1);
  });

  test('Generate hands the review to the conversation', async ({
    authenticatedPage,
  }) => {
    await mockThread(authenticatedPage);
    let confirmed:
      | { action: string; payload?: Record<string, unknown> }
      | undefined;
    await authenticatedPage.route(
      `**/threads/${THREAD_ID}/ui-actions`,
      async (route: Route) => {
        confirmed = route.request().postDataJSON() as typeof confirmed;
        await route.fulfill({
          body: JSON.stringify({
            executionId: 'exec-generate-1',
            status: 'queued',
            threadId: THREAD_ID,
          }),
          contentType: 'application/json',
          status: 202,
        });
      },
    );
    await openThread(authenticatedPage);

    const dock = authenticatedPage.getByTestId('generation-review-dock');
    const generate = dock.getByRole('button', { name: 'Generate image' });
    await expect(generate).toBeEnabled({ timeout: 20_000 });
    await generate.click();

    await expect(dock).toHaveCount(0);
    await expect(
      authenticatedPage
        .getByTestId('agent-conversation-column')
        .getByText('Generate image'),
    ).toBeVisible();
    expect(confirmed?.action).toBe('confirm_generate_media');
    expect(confirmed?.payload?.sourceActionId).toBe('review-1');
  });

  test('a question has no field of its own: the prompt bar takes the answer', async ({
    authenticatedPage,
  }) => {
    await mockThread(authenticatedPage, {
      pendingInput: {
        allowFreeText: true,
        options: [
          { id: 'result', label: 'Result first' },
          { id: 'build', label: 'Build up' },
        ],
        prompt: 'I need one choice before I plan the shots.',
        requestId: 'question-1',
        title: 'Which hook should the reel open on?',
      },
    });
    let answered: { answer?: string } | undefined;
    await authenticatedPage.route(
      `**/threads/${THREAD_ID}/input-requests/question-1/responses`,
      async (route: Route) => {
        answered = route.request().postDataJSON() as typeof answered;
        await route.fulfill({
          body: JSON.stringify({
            answer: answered?.answer ?? null,
            requestId: 'question-1',
            resolvedAt: CREATED_AT,
            status: 'resolved',
            threadId: THREAD_ID,
          }),
          contentType: 'application/json',
          status: 200,
        });
      },
    );
    await openThread(authenticatedPage);

    await expect(
      authenticatedPage.getByText('Which hook should the reel open on?'),
    ).toBeVisible({ timeout: 20_000 });
    await expect(
      authenticatedPage.getByRole('button', { name: /Result first/ }),
    ).toBeVisible();
    await expect(
      authenticatedPage.getByRole('textbox', { name: 'Other' }),
    ).toHaveCount(0);

    const promptBar = new AgentPage(authenticatedPage).chatInput;
    await promptBar.click();
    await promptBar.pressSequentially('Open on a close up of the mic');
    await promptBar.press('Enter');

    await expect
      .poll(() => answered?.answer)
      .toBe('Open on a close up of the mic');
  });
});
