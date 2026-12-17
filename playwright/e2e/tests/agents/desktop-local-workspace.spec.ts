import type { Page, Route } from '@playwright/test';
import { expect, test } from '../../fixtures/auth.fixture';
import { assertNoErrorBoundaryFallback } from '../../utils/route-assertions';

const ORG = '/test-org/~';
const THREAD_ID = 'local-workspace-e2e';
const now = '2026-12-06T14:00:00.000Z';
const FOLDER = '/Users/me/Genfeed/Koro';
const OUTPUT = `${FOLDER}/reel/final.mp4`;

const BASH_CALLS = [
  {
    arguments: {
      summary: JSON.stringify({
        command: 'ffmpeg -i in.mp4 -vf subtitles=a.srt captioned.mp4',
        description: 'Burn captions in the brand font',
      }),
    },
    id: 'bash-1',
    name: 'Bash',
    status: 'completed',
  },
  {
    arguments: {
      summary: JSON.stringify({
        command: 'ffmpeg -i captioned.mp4 -s 1080x1920 final.mp4',
        description: 'Export 1080 × 1920',
      }),
    },
    id: 'bash-2',
    name: 'Bash',
    status: 'completed',
  },
];

interface EditingToolFixture {
  installCommand: string;
  key: string;
  label: string;
  status: 'found' | 'missing' | 'too-old';
}

const EDITING_TOOLS: EditingToolFixture[] = [
  {
    installCommand: 'brew install ffmpeg',
    key: 'ffmpeg',
    label: 'ffmpeg',
    status: 'found',
  },
  {
    installCommand: 'brew install yt-dlp',
    key: 'yt-dlp',
    label: 'yt-dlp',
    status: 'missing',
  },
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
        sid: 'local-workspace-e2e',
        upgrades: [],
      })}`,
    );
    connection.onMessage((message) => {
      if (typeof message === 'string' && message.startsWith('40')) {
        connection.send('40{"sid":"local-workspace-e2e"}');
      }
      if (message === '2') {
        connection.send('3');
      }
    });
  });
}

/**
 * A Genfeed Desktop bridge with only what these screens read. Anything else a
 * page asks of it answers with nothing, and `on…` subscriptions return an
 * unsubscribe function.
 */
async function installDesktopBridge(
  page: Page,
  options: { tools: EditingToolFixture[] },
): Promise<void> {
  await page.addInitScript((fixture) => {
    const calls: { chosen: number; revealed: string[] } = {
      chosen: 0,
      revealed: [],
    };
    Object.assign(window, { __desktopCalls: calls });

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

    const bridge = tolerant({
      studio: tolerant({
        listDecisions: async () => [],
        listDelegations: async () => [],
        listRemoteSessions: async () => [],
        listSpecialists: async () => [],
      }),
      agentRuntime: tolerant({
        listCapabilities: async () => [
          {
            runtimeKey: 'local/claude-cli',
            features: { supportsWorkspaceFolder: true },
            models: [],
            configOptions: [],
          },
        ],
        chooseWorkspaceFolder: async () => {
          calls.chosen += 1;
          return '/Users/me/Genfeed/Koro';
        },
        revealWorkspacePath: async (path: string) => {
          calls.revealed.push(path);
        },
      }),
      app: tolerant({
        getWindowChrome: async () => ({ isFullScreen: false }),
        detectEditingTools: async () => ({
          tools: fixture.tools.map((tool) => ({
            ...tool,
            minimumVersion: null,
            path: tool.status === 'found' ? '/opt/homebrew/bin/x' : null,
            version: null,
          })),
        }),
        detectLocalTools: async () => ({
          anyDetected: true,
          claude: true,
          codex: false,
          detected: ['claude'],
          grok: false,
        }),
      }),
    });
    Object.defineProperty(window, 'genfeedDesktop', {
      configurable: true,
      value: bridge,
    });
  }, options);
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
              content: 'Caption and export the Reel.',
              createdAt: now,
              metadata: { source: 'desktop-cli' },
              role: 'user',
            },
            id: 'local-workspace-user',
            type: 'thread-message',
          },
          {
            attributes: {
              content: `Done. The Reel is at ${OUTPUT}.`,
              createdAt: now,
              metadata: { source: 'desktop-cli', toolCalls: BASH_CALLS },
              role: 'assistant',
            },
            id: 'local-workspace-assistant',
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

test.describe('Local agent work on this computer', () => {
  test.setTimeout(120_000);

  test('the project folder sits next to the runtime picker and follows the choice', async ({
    authenticatedPage: page,
  }) => {
    await page.setViewportSize({ height: 900, width: 1440 });
    await mockAgentSocketHandshake(page);
    await installDesktopBridge(page, { tools: EDITING_TOOLS });
    await mockLocalThread(page);

    await page.goto(`${ORG}/agent/${THREAD_ID}?view=full`);
    await assertNoErrorBoundaryFallback(page, page.url());

    const bar = page.getByTestId('agent-desktop-runtime-bar');
    await bar.getByRole('button', { name: 'Choose a project folder' }).click();
    await page.getByRole('menuitem', { name: 'Choose folder…' }).click();

    await expect(
      bar.getByRole('button', { name: `Project folder ${FOLDER}` }),
    ).toContainText('Koro');
  });

  test('the Tools button warns about a missing tool and shows the install command', async ({
    authenticatedPage: page,
  }) => {
    await page.setViewportSize({ height: 900, width: 1440 });
    await mockAgentSocketHandshake(page);
    await installDesktopBridge(page, { tools: EDITING_TOOLS });
    await mockLocalThread(page);

    await page.goto(`${ORG}/agent/${THREAD_ID}?view=full`);
    await assertNoErrorBoundaryFallback(page, page.url());

    await page
      .getByRole('button', { name: 'Tools on this computer, 1 missing' })
      .click();

    const missing = page.getByTestId('agent-tool-yt-dlp');
    await expect(missing).toContainText('brew install yt-dlp');
    await expect(missing).toContainText('Missing');
    await expect(page.getByTestId('agent-tool-ffmpeg')).toContainText('Ready');
  });

  test('a workspace turn shows one card with its steps and the file it made', async ({
    authenticatedPage: page,
  }) => {
    await page.setViewportSize({ height: 900, width: 1440 });
    await mockAgentSocketHandshake(page);
    await installDesktopBridge(page, { tools: [] });
    await mockLocalThread(page);

    await page.goto(`${ORG}/agent/${THREAD_ID}?view=full`);
    await assertNoErrorBoundaryFallback(page, page.url());

    const card = page.getByTestId('local-run-card');
    await expect(card).toBeVisible();
    await expect(card.getByTestId('local-run-step')).toHaveCount(2);
    await expect(card).toContainText('Burn captions in the brand font');
    await expect(card.getByTestId('local-run-output')).toHaveText('final.mp4');

    await card.getByRole('button', { name: 'Show in folder' }).click();
    await expect
      .poll(() =>
        page.evaluate(
          () =>
            (window as unknown as { __desktopCalls: { revealed: string[] } })
              .__desktopCalls.revealed,
        ),
      )
      .toEqual([OUTPUT]);
  });

  test('none of it appears on the web', async ({ authenticatedPage: page }) => {
    await page.setViewportSize({ height: 900, width: 1440 });
    await mockAgentSocketHandshake(page);
    await mockLocalThread(page);

    await page.goto(`${ORG}/agent/${THREAD_ID}?view=full`);
    await assertNoErrorBoundaryFallback(page, page.url());

    await expect(
      page.getByText(`Done. The Reel is at ${OUTPUT}.`),
    ).toBeVisible();
    await expect(page.getByTestId('local-run-card')).toHaveCount(0);
    await expect(page.getByTestId('agent-workspace-folder')).toHaveCount(0);
    await expect(page.getByTestId('agent-tools-button')).toHaveCount(0);
  });
});
