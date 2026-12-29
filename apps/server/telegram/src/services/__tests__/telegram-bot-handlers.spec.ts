import {
  BOT_TOKEN,
  CHAT_ID,
  createChatUser,
  createTelegramBots,
  storedIntegration,
  USER_ID,
} from '@telegram/services/telegram-bots.testing';
import { telegram } from '@telegram/services/telegram-chat.testing';

vi.mock('grammy', async (importOriginal) => {
  const grammy = await importOriginal<typeof import('grammy')>();
  const { telegram: chat } = await import(
    '@telegram/services/telegram-chat.testing'
  );
  return {
    ...grammy,
    Bot: class extends grammy.Bot {
      constructor(token: string) {
        super(token);
        this.api.config.use((_send, method, payload, signal) =>
          chat.call(token, method, payload, signal),
        );
      }
    },
  };
});

const CANCELLED = 'Cancelled. Use /workflows to start again.';
const REFUSED = 'You are not authorized to use this bot.';
const PHOTO_FAILED = 'Failed to process the photo. Please try again.';
const BUSY =
  'A workflow is running. Use /status to check progress or /cancel to abort.';

const PORTRAIT = {
  description: 'A portrait from a photo',
  id: 'wf-portrait',
  name: 'Portrait',
  nodes: {
    model: { data: { label: 'Not an input' }, type: 'generate' },
    photo: { data: { inputType: 'image', label: 'Your photo' }, type: 'input' },
    style: {
      data: { defaultValue: 'cinematic', label: 'Style' },
      type: 'input',
    },
  },
};
const SURPRISE = { id: 'wf-surprise', name: 'Surprise' };

describe('Telegram bot conversations', () => {
  let bots: ReturnType<typeof createTelegramBots>;
  let user: ReturnType<typeof createChatUser>;

  const texts = (messages: Array<{ text: string }>) =>
    messages.map(({ text }) => text);
  /** The bot looks at a run every two seconds. */
  const nextLook = () => vi.advanceTimersByTimeAsync(2_000);

  async function startBot(
    config: Record<string, unknown> = { allowedUserIds: [String(USER_ID)] },
    options?: { apiKey?: string },
  ) {
    bots = createTelegramBots(options);
    bots.api.integrations.push(storedIntegration({ config }));
    bots.api.workflows.set('org-1', [PORTRAIT, SURPRISE]);
    await bots.manager.onModuleInit();
    await vi.advanceTimersByTimeAsync(0);
  }

  /** Pick the workflow without inputs and run it. */
  async function runSurprise() {
    await user.say('/workflows');
    await user.press('Surprise');
    return user.press('Run');
  }

  async function runPortrait() {
    await user.say('/workflows');
    await user.press('Portrait');
    await user.sendPhoto('small', 'large');
    await user.say('noir');
    return user.press('Run');
  }

  beforeEach(async () => {
    vi.useFakeTimers();
    telegram.reset();
    user = createChatUser();
    await startBot();
  });

  afterEach(async () => {
    await bots.manager.onModuleDestroy();
    vi.useRealTimers();
  });

  describe('who may use the bot', () => {
    it('explains its commands to an allowed user', async () => {
      const [help] = await user.say('/start');

      for (const command of ['/workflows', '/settings', '/status', '/cancel']) {
        expect(help?.text).toContain(command);
      }
    });

    it('refuses everyone else, whatever they send', async () => {
      const stranger = createChatUser({ chatId: 77, userId: 999 });

      expect(texts(await stranger.say('/workflows'))).toEqual([REFUSED]);
      expect(texts(await stranger.pressRaw('wf:wf-portrait'))).toEqual([
        REFUSED,
      ]);
      expect(texts(await stranger.say('/status'))).toEqual([REFUSED]);
    });

    it('refuses a message without a sender, also on an open bot', async () => {
      await bots.manager.onModuleDestroy();
      await startBot({ isOpenToAllUsers: true });
      await telegram.deliver(
        BOT_TOKEN,
        { chatId: CHAT_ID },
        { text: '/start' },
      );

      expect(texts(user.shown())).toEqual([REFUSED]);
    });

    it('refuses everyone when nobody was allowed yet', async () => {
      await bots.manager.onModuleDestroy();
      await startBot({ allowedUserIds: [] });

      expect(texts(await user.say('/start'))).toEqual([REFUSED]);
      expect(bots.logger.warn).not.toHaveBeenCalled();
    });

    it('answers anyone on an open bot, and warns the operator', async () => {
      await bots.manager.onModuleDestroy();
      await startBot({ allowedUserIds: [], isOpenToAllUsers: true });
      const stranger = createChatUser({ chatId: 77, userId: 999 });

      const [help] = await stranger.say('/start');

      expect(help?.text).toContain('Genfeed AI Bot');
      expect(bots.logger.warn).toHaveBeenCalledWith(
        expect.stringContaining('open to all users'),
      );
    });
  });

  describe('choosing a workflow', () => {
    it("offers the organization's workflows as buttons", async () => {
      bots.api.workflows.set('org-2', [{ id: 'wf-foreign', name: 'Foreign' }]);

      const [menu] = await user.say('/workflows');

      expect(menu?.text).toContain('Select a workflow to run:');
      expect(menu?.buttons).toEqual([
        { data: 'wf:wf-portrait', label: 'Portrait' },
        { data: 'wf:wf-surprise', label: 'Surprise' },
      ]);
    });

    it('says when there is nothing to run', async () => {
      bots.api.workflows.clear();

      expect(texts(await user.say('/workflows'))).toEqual([
        'No workflows available for your organization.',
      ]);
    });

    it('offers nothing when the workflows cannot be loaded', async () => {
      bots.api.refuse('/v1/orgs/org-1/workflows', 'api down');

      expect(texts(await user.say('/workflows'))).toEqual([
        'No workflows available for your organization.',
      ]);
    });

    it('says so when the menu could not be delivered', async () => {
      telegram.failNext('sendMessage', 'Select a workflow');

      expect(texts(await user.say('/workflows'))).toEqual([
        'Failed to load workflows. Please try again.',
      ]);
    });

    it('describes the chosen workflow and asks for its first input', async () => {
      await user.say('/workflows');

      const shown = texts(await user.press('Portrait'));

      expect(shown).toEqual([
        '*Portrait*\n\nA portrait from a photo\n\nThis workflow requires *2* input(s).',
        '*Input (1/2):* Your photo\n\nPlease send a photo.',
      ]);
      expect(telegram.answeredPresses).toEqual(['press-1']);
    });

    it('goes straight to the review when nothing has to be filled in', async () => {
      await user.say('/workflows');

      const shown = await user.press('Surprise');

      expect(shown[0]?.text).toContain('No description');
      expect(shown[1]?.text).toContain('Review your inputs');
      expect(shown[1]?.buttons.map(({ label }) => label)).toEqual([
        'Run',
        'Edit',
        'Cancel',
      ]);
    });

    it('asks to try again when the workflow cannot be loaded', async () => {
      await user.say('/workflows');
      bots.api.refuse('/workflows/wf-portrait', 'api down');

      expect(texts(await user.press('Portrait'))).toEqual([
        'Failed to load workflow details. Please try again.',
      ]);
    });

    it('ignores a button of an earlier, cancelled menu', async () => {
      await user.say('/workflows');
      await user.say('/cancel');

      expect(await user.press('Portrait')).toEqual([]);
    });

    it('ignores a button it does not know', async () => {
      expect(await user.pressRaw('unknown')).toEqual([]);
    });
  });

  describe('collecting inputs', () => {
    beforeEach(async () => {
      await user.say('/workflows');
      await user.press('Portrait');
    });

    it('copies the largest photo into our storage, then asks for the next input', async () => {
      const shown = texts(await user.sendPhoto('small', 'large'));

      expect(shown).toEqual([
        '*Input (2/2):* Style\n\nPlease enter a text value.\n\nDefault: `cinematic` (type "default" to use it)',
      ]);
      expect(bots.api.mirrored).toEqual([
        {
          fileUrl: `https://api.telegram.org/file/bot${BOT_TOKEN}/photos/large.jpg`,
          organizationId: 'org-1',
        },
      ]);
    });

    it('asks for a photo when it gets text instead', async () => {
      expect(texts(await user.say('noir'))).toEqual([
        "I'm expecting an image, not text. Please send a photo.",
      ]);
    });

    it('asks for text when it gets a photo instead', async () => {
      await user.sendPhoto('large');

      expect(texts(await user.sendPhoto('another'))).toEqual([
        "I'm not expecting an image right now. Please send text.",
      ]);
    });

    it('ignores a command it does not know instead of using it as input', async () => {
      await user.sendPhoto('large');

      expect(await user.say('/unknown')).toEqual([]);
      expect((await user.say('/status'))[0]?.text).toContain('(1/2)');
    });

    it('ignores a photo message without a photo', async () => {
      expect(await user.sendPhoto()).toEqual([]);
      expect((await user.say('/status'))[0]?.text).toContain('(0/2)');
    });

    it.each([
      ['is refused', () => bots.api.refuse('/telegram/media', 'storage down')],
      ['returns no address', () => bots.api.reply('/telegram/media', {})],
      ['cannot be read from Telegram', () => telegram.failNext('getFile')],
    ])('asks for the photo again when the copy %s', async (_case, fail) => {
      fail();

      expect(texts(await user.sendPhoto('large'))).toEqual([PHOTO_FAILED]);
      const logged = JSON.stringify(vi.mocked(bots.logger.error).mock.calls);
      expect(logged).not.toContain(BOT_TOKEN);

      bots.api.restore();
      expect((await user.sendPhoto('large'))[0]?.text).toContain('Style');
    });

    it('shows every answer for review', async () => {
      await user.sendPhoto('large');

      const [review] = await user.say('noir');

      expect(review?.text).toBe(
        '*Review your inputs:*\n\n*Workflow:* Portrait\n\n*Your photo:* [Image uploaded]\n*Style:* noir',
      );
    });

    it('starts over on edit', async () => {
      await user.sendPhoto('large');
      await user.say('noir');

      expect(texts(await user.press('Edit'))).toEqual([
        "Inputs cleared. Let's start over.",
        '*Input (1/2):* Your photo\n\nPlease send a photo.',
      ]);
      await user.sendPhoto('large');
      expect((await user.say('pastel'))[0]?.text).toContain('*Style:* pastel');
    });

    it('drops everything on cancel', async () => {
      await user.sendPhoto('large');
      await user.say('noir');

      expect(texts(await user.press('Cancel'))).toEqual([CANCELLED]);
      expect(await user.press('Edit')).toEqual([]);
      expect(texts(await user.press('Run'))).toEqual([
        'No workflow selected. Use /workflows to start.',
      ]);
      expect(bots.api.executions).toEqual([]);
    });
  });

  it('points to /workflows when nothing was started', async () => {
    expect(texts(await user.say('hello'))).toEqual([
      'No active workflow. Use /workflows to start one.',
    ]);
    expect(texts(await user.sendPhoto('large'))).toEqual([
      'No active input collection. Use /workflows to start.',
    ]);
  });

  it('keeps the conversations of two chats apart', async () => {
    const elsewhere = createChatUser({ chatId: 77 });
    await user.say('/workflows');
    await user.press('Portrait');

    expect((await elsewhere.say('/status'))[0]?.text).toContain('Idle');
  });

  describe('running a workflow', () => {
    it('runs with the collected inputs and delivers what came out', async () => {
      const [started] = await runPortrait();

      expect(started?.text).toContain('Running *Portrait*');
      expect(bots.api.executions).toMatchObject([
        {
          inputValues: {
            photo: 'https://cdn.test/org-1/photo.jpg',
            style: 'noir',
          },
          organizationId: 'org-1',
          workflowId: 'wf-portrait',
        },
      ]);
      expect(bots.api.executions[0]?.metadata).toBeUndefined();

      await nextLook();
      expect(user.shown().at(-1)).toEqual(started);

      bots.api.finishRun([
        { caption: 'You, noir', imageUrl: 'https://cdn.test/a.png' },
        { imageUrl: 'https://cdn.test/b.png' },
        { videoUrl: 'https://cdn.test/c.mp4' },
        { caption: 'Moving', videoUrl: 'https://cdn.test/d.mp4' },
        { text: 'A short story' },
        { audioUrl: 'https://cdn.test/e.mp3' },
      ]);
      await nextLook();

      expect(
        user
          .shown()
          .slice(-6)
          .map(({ kind, mediaUrl, text }) => ({ kind, mediaUrl, text })),
      ).toEqual([
        {
          kind: 'photo',
          mediaUrl: 'https://cdn.test/a.png',
          text: 'You, noir',
        },
        {
          kind: 'photo',
          mediaUrl: 'https://cdn.test/b.png',
          text: 'Generated image',
        },
        {
          kind: 'video',
          mediaUrl: 'https://cdn.test/c.mp4',
          text: 'Generated video',
        },
        { kind: 'video', mediaUrl: 'https://cdn.test/d.mp4', text: 'Moving' },
        { kind: 'text', mediaUrl: undefined, text: 'A short story' },
        {
          kind: 'text',
          mediaUrl: undefined,
          text: 'https://cdn.test/e.mp3',
        },
      ]);
      expect((await user.say('/status'))[0]?.text).toContain('Idle');
    });

    it('uses the default when the user types "default"', async () => {
      await user.say('/workflows');
      await user.press('Portrait');
      await user.sendPhoto('large');
      await user.say('Default');
      await user.press('Run');

      expect(bots.api.executions[0]?.inputValues.style).toBe('cinematic');
    });

    it('says so when a run produced nothing to show', async () => {
      await runSurprise();
      bots.api.finishRun([]);
      await nextLook();

      expect(user.shown().at(-1)?.text).toBe(
        'Workflow completed successfully.',
      );
    });

    it('explains a failed run without leaking what the provider said', async () => {
      await runSurprise();
      bots.api.finishRun([], 'failed', 'HTTP 429 Bearer private-token');
      await nextLook();

      expect(user.shown().at(-1)?.text).toBe(
        'Provider rate limited\nThe model provider asked us to slow down.\nWait a moment, then retry the message.',
      );
      expect((await user.say('/status'))[0]?.text).toContain('Idle');
    });

    it('reports a failed run that gave no reason', async () => {
      const [started] = await runSurprise();
      bots.api.finishRun([], 'failed');
      await nextLook();

      expect(user.shown().at(-1)).not.toEqual(started);
      expect(user.shown().at(-1)?.text).toMatch(/\S+\n\S+/);
    });

    it('stays silent about a run that was cancelled elsewhere', async () => {
      const [started] = await runSurprise();
      bots.api.finishRun([], 'cancelled');
      await nextLook();

      expect(user.shown().at(-1)).toEqual(started);
      expect((await user.say('/status'))[0]?.text).toContain('Idle');
    });

    it('reports it when the API refuses the run', async () => {
      bots.api.refuse(
        '/workflow-executions',
        'agent-error:{"source":"network","message":"opaque transport envelope"}',
      );

      const shown = await runSurprise();

      expect(shown[1]?.text).toContain('Connection interrupted');
      expect((await user.say('/status'))[0]?.text).toContain('Idle');
    });

    it('reports it when the API starts no run', async () => {
      bots.api.reply('/workflow-executions', { data: {} });

      const shown = await runSurprise();

      expect(shown[1]?.text).toContain('Run failed');
      expect((await user.say('/status'))[0]?.text).toContain('Idle');
    });

    it('reports it when the run can no longer be followed', async () => {
      await runSurprise();
      bots.api.refuse('/workflow-executions/', 'api down');
      await nextLook();

      expect(user.shown().at(-1)?.text).toContain('Run failed');
      expect((await user.say('/status'))[0]?.text).toContain('Idle');
    });

    it('tells the user after five minutes that the run goes on', async () => {
      await runSurprise();
      await vi.advanceTimersByTimeAsync(5 * 60_000);

      expect(user.shown().at(-1)?.text).toBe(
        'Workflow is still running. Use /status to check progress.',
      );
      expect((await user.say('/status'))[0]?.text).toContain(
        'Running *Surprise* (running) - 5m 0s',
      );
    });

    it('starts nothing else and changes no settings meanwhile', async () => {
      await runSurprise();

      expect(texts(await user.say('/workflows'))).toEqual([BUSY]);
      expect(texts(await user.say('/settings'))).toEqual([BUSY]);
    });

    it('cancels the run at the API', async () => {
      await runSurprise();

      expect(texts(await user.say('/cancel'))).toEqual([CANCELLED]);
      expect(bots.api.executions[0]?.status).toBe('cancelled');
      expect((await user.say('/status'))[0]?.text).toContain('Idle');
    });

    it('lets go of the run when the API cannot cancel it', async () => {
      await runSurprise();
      bots.api.refuse('/workflow-executions/', 'api down');

      expect(texts(await user.say('/cancel'))).toEqual([CANCELLED]);
      expect(texts(await user.say('/cancel'))).toEqual(['Nothing to cancel.']);
    });
  });

  describe('status', () => {
    const status = async () => (await user.say('/status'))[0]?.text;

    it('follows the conversation', async () => {
      expect(await status()).toContain('Idle - no active workflow');
      await user.say('/workflows');
      expect(await status()).toContain('Selecting a workflow');
      await user.press('Portrait');
      await vi.advanceTimersByTimeAsync(65_000);
      expect(await status()).toContain('Collecting inputs (0/2) - 1m 5s');
      await user.sendPhoto('large');
      await user.say('noir');
      await vi.advanceTimersByTimeAsync(2 * 60 * 60_000);
      expect(await status()).toContain('Waiting for confirmation - 2h 1m');
    });

    it('leaves out the live state when the API does not answer', async () => {
      await runSurprise();
      bots.api.refuse('/workflow-executions/', 'api down');

      expect(await status()).toContain('Running *Surprise* - 0s');
    });
  });

  describe('settings', () => {
    it('marks the chosen models and uses them for the next run', async () => {
      const menus = await user.say('/settings');
      expect(texts(menus)).toEqual(['*Image Model:*', '*Video Model:*']);
      expect(menus[0]?.buttons[0]?.label).toBe('[flux-dev]');
      expect(menus[1]?.buttons[0]?.label).toBe('[luma-dream-machine]');

      expect(texts(await user.press('sdxl'))).toEqual([
        'Image model set to: *sdxl*',
      ]);
      expect(texts(await user.press('kling-ai'))).toEqual([
        'Video model set to: *kling-ai*',
      ]);

      const labels = (await user.say('/settings')).flatMap(({ buttons }) =>
        buttons.map(({ label }) => label),
      );
      expect(labels.filter((label) => label.startsWith('['))).toEqual([
        '[sdxl]',
        '[kling-ai]',
      ]);

      await runSurprise();
      expect(bots.api.executions[0]?.metadata).toEqual({
        imageModel: 'sdxl',
        videoModel: 'kling-ai',
      });
    });

    it('keeps the default image model when only the video model was chosen', async () => {
      await user.say('/settings');
      await user.press('runway-gen3');
      await runSurprise();

      expect(bots.api.executions[0]?.metadata).toEqual({
        imageModel: 'flux-dev',
        videoModel: 'runway-gen3',
      });
    });
  });

  it('keeps answering after one of its replies could not be delivered', async () => {
    telegram.failNext('sendMessage', 'Your status');

    expect(await user.say('/status')).toEqual([]);
    expect((await user.say('/status'))[0]?.text).toContain('Idle');
  });
});
