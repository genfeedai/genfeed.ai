import { orgPath } from '@e2e/utils/app-chrome';
import { ModelLifecycle } from '@genfeedai/contracts';
import { APP_ROUTES } from '@genfeedai/contracts/constants';
import type { Page, Route } from '@playwright/test';
import { expect, test } from '../../fixtures/auth.fixture';
import { AgentPage } from '../../pages/agent.page';
import { mockAgentSocketHandshake } from '../../utils/agent-socket';
import { buildProtectedAppBootstrapPayload } from '../../utils/api-interceptor';

/**
 * A conversation keeps one result per content type (#13925): people pick Draft
 * or HD and Genfeed picks the model. Rows are from the real catalog.
 */

const THREAD_ID = 'thread-model-choices';
const CREATED_AT = '2026-12-19T10:00:00.000Z';

const MODELS = [
  {
    category: 'image',
    cost: 12,
    key: 'google/nano-banana-2.1',
    label: 'Nano Banana 2.1',
    qualityTier: 'high',
  },
  {
    category: 'image',
    cost: 8,
    key: 'black-forest-labs/flux-3-image',
    label: 'FLUX.3',
    qualityTier: 'high',
  },
  {
    category: 'video',
    cost: 35,
    key: 'minimax/h3-highspeed',
    label: 'MiniMax H3 Highspeed',
    qualityTier: 'high',
  },
  {
    category: 'video',
    cost: 217,
    key: 'minimax/h3',
    label: 'MiniMax H3',
    qualityTier: 'high',
  },
].map((model) => ({
  ...model,
  isActive: true,
  isDefault: ['google/nano-banana-2.1', 'minimax/h3'].includes(model.key),
  lifecycle: ModelLifecycle.RECOMMENDED,
  provider: 'replicate',
}));

function resource(type: string, id: string, attributes: object) {
  return { attributes, id, type };
}

function thread(modelChoices: object) {
  return {
    data: resource('threads', THREAD_ID, {
      brandId: null,
      contextVersion: 1,
      createdAt: CREATED_AT,
      id: THREAD_ID,
      modelChoices,
      status: 'active',
      title: 'Launch week',
      updatedAt: CREATED_AT,
    }),
  };
}

async function mockAgent(
  page: Page,
): Promise<Awaited<ReturnType<typeof mockAgentSocketHandshake>>> {
  const emit = await mockAgentSocketHandshake(page);
  await page.route('**/v1/auth/bootstrap**', (route) => {
    const bootstrap = buildProtectedAppBootstrapPayload({
      isChoosingModels: true,
    });
    return route.fulfill({
      json: {
        ...bootstrap,
        settings: {
          ...bootstrap.settings,
          enabledModelIds: MODELS.map((model) => model.key),
        },
      },
    });
  });
  await page.route('**/agent/credits', (route) =>
    route.fulfill({ json: { balance: 5000, modelCosts: {} } }),
  );
  await page.route('**/runs/active', (route) =>
    route.fulfill({ json: { data: [] } }),
  );
  await page.route('**/models?**', (route) => {
    const category = new URL(route.request().url()).searchParams.get(
      'category',
    );
    const rows = MODELS.filter(
      (model) => !category || model.category === category,
    );
    return route.fulfill({
      json: {
        data: rows.map((model) => resource('model', model.key, model)),
        meta: { page: 1, pageSize: rows.length, totalCount: rows.length },
      },
    });
  });
  return emit;
}

/** An open conversation holding these messages. */
async function mockConversation(page: Page, messages: object[]): Promise<void> {
  await page.route(`**/threads/${THREAD_ID}/messages**`, (route) =>
    route.fulfill({
      json: {
        data: messages.map((message, index) =>
          resource('thread-message', `message-${index}`, message),
        ),
        meta: {
          page: 1,
          pageSize: messages.length,
          totalCount: messages.length,
        },
      },
    }),
  );
  await page.route(`**/threads/${THREAD_ID}/snapshot`, (route) =>
    route.fulfill({
      json: {
        activeRun: null,
        lastAssistantMessage: null,
        lastSequence: 0,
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
      },
    }),
  );
}

const choicesButton = (page: Page) =>
  page.getByRole('button', { name: /^Results for this conversation: / });

async function openChoices(page: Page, type: string): Promise<void> {
  await choicesButton(page).click();
  await page.getByRole('menuitem', { name: new RegExp(`^${type}`) }).click();
  await expect(
    page.getByRole('dialog', { name: 'What do you want to make?' }),
  ).toBeVisible();
}

test.describe('Results picked for a conversation', () => {
  test('each content type keeps its own result, and the first message carries them', async ({
    authenticatedPage: page,
  }) => {
    await mockAgent(page);
    let sent: { modelChoices?: unknown } | undefined;
    await page.route(/\/threads\/turns(?:\/stream)?$/, async (route: Route) => {
      sent = route.request().postDataJSON() as typeof sent;
      await route.fulfill({
        json: { message: 'Not needed here' },
        status: 503,
      });
    });

    const agentPage = new AgentPage(page);
    await agentPage.goto();
    await openChoices(page, 'Image');

    const dialog = page.getByRole('dialog', {
      name: 'What do you want to make?',
    });
    await dialog.getByRole('radio', { name: /^HD/ }).click();
    await dialog
      .getByRole('navigation', { name: 'What to make' })
      .getByRole('button', { name: /^Video/ })
      .click();
    await dialog.getByRole('radio', { name: /^Draft/ }).click();
    await dialog.getByRole('button', { name: 'Done', exact: true }).click();

    await choicesButton(page).click();
    await expect(page.getByRole('menuitem', { name: /^Image/ })).toContainText(
      'HD',
    );
    await expect(page.getByRole('menuitem', { name: /^Video/ })).toContainText(
      'Draft',
    );
    await expect(page.getByRole('menuitem', { name: /^Voice/ })).toContainText(
      'Auto',
    );
    await page.keyboard.press('Escape');

    await agentPage.chatInput.click();
    await agentPage.chatInput.pressSequentially('One launch image');
    await agentPage.chatInput.press('Enter');

    await expect
      .poll(() => sent?.modelChoices)
      .toEqual({
        image: { choiceId: 'hd', modelKey: '' },
        video: { choiceId: 'draft', modelKey: '' },
      });
  });

  test('a pick in an open conversation is saved on it next to the others', async ({
    authenticatedPage: page,
  }) => {
    await mockAgent(page);
    const saved = { video: { choiceId: 'draft', modelKey: '' } };
    let patched: { modelChoices?: object } | undefined;
    await page.route(`**/threads/${THREAD_ID}`, async (route: Route) => {
      if (route.request().method() === 'PATCH') {
        patched = route.request().postDataJSON() as typeof patched;
      }
      await route.fulfill({ json: thread(patched?.modelChoices ?? saved) });
    });
    await mockConversation(page, []);

    await page.goto(orgPath(`${APP_ROUTES.AGENT.ROOT}/${THREAD_ID}`), {
      waitUntil: 'domcontentloaded',
    });
    await expect(choicesButton(page)).toContainText('1 set', {
      timeout: 20_000,
    });
    await openChoices(page, 'Image');
    const dialog = page.getByRole('dialog', {
      name: 'What do you want to make?',
    });
    await dialog.getByRole('button', { name: 'Use a specific model' }).click();
    await dialog
      .getByRole('option')
      .filter({ has: page.getByText('FLUX.3', { exact: true }) })
      .click();

    await expect
      .poll(() => patched?.modelChoices)
      .toEqual({
        image: { choiceId: '', modelKey: 'black-forest-labs/flux-3-image' },
        ...saved,
      });
    await dialog.getByRole('button', { name: 'Done', exact: true }).click();
    await expect(choicesButton(page)).toContainText('2 set');
  });

  test('a finished draft is made again in HD from the conversation', async ({
    authenticatedPage: page,
  }) => {
    const review = {
      generationParams: {
        aspectRatio: '1:1',
        outputs: 1,
        prompt: 'A tangerine microphone on deep navy.',
      },
      generationType: 'image',
      id: 'review-1',
      title: 'Generate image',
      type: 'generation_action_card',
    };
    const emit = await mockAgent(page);
    await page.route(`**/threads/${THREAD_ID}`, (route) =>
      route.fulfill({
        json: thread({ image: { choiceId: 'draft', modelKey: '' } }),
      }),
    );
    await mockConversation(page, [
      {
        content: 'Here is what I would generate.',
        createdAt: CREATED_AT,
        metadata: { uiActions: [review] },
        role: 'assistant',
        threadId: THREAD_ID,
      },
    ]);
    await page.route('**/router/estimate-generation-credits', (route) => {
      const body = route.request().postData() ?? '';
      const model = MODELS.find((item) => body.includes(`"${item.key}"`));
      return route.fulfill({
        json: {
          credits: model?.cost ?? 0,
          isAvailable: Boolean(model),
          modelKey: model?.key,
        },
      });
    });
    const runs: { model?: string; prompt?: string }[] = [];
    await page.route(`**/threads/${THREAD_ID}/ui-actions`, (route) => {
      const { payload } = route.request().postDataJSON() as {
        payload: (typeof runs)[number];
      };
      runs.push(payload);
      return route.fulfill({
        json: {
          executionId: `run-${runs.length}`,
          status: 'queued',
          threadId: THREAD_ID,
        },
        status: 202,
      });
    });

    await page.goto(orgPath(`${APP_ROUTES.AGENT.ROOT}/${THREAD_ID}`), {
      waitUntil: 'domcontentloaded',
    });
    const dock = page.getByTestId('generation-review-dock');
    const generate = dock.getByRole('button', { name: 'Generate image' });
    await expect(generate).toBeEnabled({ timeout: 20_000 });
    await generate.click();
    await expect(dock).toHaveCount(0);
    await expect.poll(() => runs.length).toBe(1);
    const column = page.getByTestId('agent-conversation-column');
    const makeHd = column.getByRole('button', { name: /^Make it in HD/ });
    await expect(makeHd).toHaveCount(0);

    emit('agent:done', {
      creditsRemaining: 4992,
      creditsUsed: 8,
      fullContent: 'Your image is ready.',
      metadata: {
        runId: 'run-1',
        uiActions: [{ ...review, data: { decision: 'approved' } }],
      },
      runId: 'run-1',
      sequence: 1,
      threadId: THREAD_ID,
      toolCalls: [],
      uiAction: { action: 'confirm_generate_media', sourceId: 'review-1' },
      userId: 'mock-user',
    });

    await expect(makeHd).toHaveText('Make it in HD · ~12 credits');
    await makeHd.click();
    await expect.poll(() => runs.length).toBe(2);
    expect(runs.map(({ model }) => model)).toEqual([
      'black-forest-labs/flux-3-image',
      'google/nano-banana-2.1',
    ]);
    expect(runs[1]?.prompt).toBe(runs[0]?.prompt);
    await expect(makeHd).toHaveCount(0);
  });

  test('a result made default is what new conversations and settings start on', async ({
    authenticatedPage: page,
  }) => {
    await mockAgent(page);
    let settings: Record<string, string | null> = {};
    await page.route('**/v1/auth/bootstrap**', (route) => {
      const bootstrap = buildProtectedAppBootstrapPayload({
        isChoosingModels: true,
      });
      return route.fulfill({
        json: {
          ...bootstrap,
          currentUser: {
            ...bootstrap.currentUser,
            settings: { ...settings, isAdvancedMode: true },
          },
          settings: {
            ...bootstrap.settings,
            enabledModelIds: MODELS.map((model) => model.key),
          },
        },
      });
    });
    await page.route('**/users/*/settings', (route) => {
      if (route.request().method() !== 'PATCH') {
        return route.fallback();
      }
      const { data } = route.request().postDataJSON() as {
        data: { attributes: typeof settings };
      };
      settings = { ...settings, ...data.attributes };
      return route.fulfill({
        json: { data: resource('settings', 'mock-settings', settings) },
      });
    });

    await new AgentPage(page).goto();
    await openChoices(page, 'Video');
    const dialog = page.getByRole('dialog', {
      name: 'What do you want to make?',
    });
    await dialog.getByRole('radio', { name: /^Draft/ }).click();
    await dialog.getByRole('button', { name: 'Make default' }).click();
    await expect(
      dialog.getByText('This is your default in every conversation.'),
    ).toBeVisible();
    expect(settings).toEqual({
      defaultImageToVideoModel: 'choice:draft',
      defaultVideoModel: 'choice:draft',
    });

    await page.goto(APP_ROUTES.SETTINGS.PERSONAL, {
      waitUntil: 'domcontentloaded',
    });
    const video = page.getByRole('combobox', { name: 'Video', exact: true });
    await expect(video).toHaveText('Draft, now MiniMax H3 Highspeed');
    await video.click();
    await page.getByRole('option', { name: 'HD, now MiniMax H3' }).click();
    await expect.poll(() => settings.defaultVideoModel).toBe('choice:hd');
    expect(settings.defaultImageToVideoModel).toBe('choice:draft');
  });
});
