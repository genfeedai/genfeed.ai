import {
  createDiscordBots,
  createDiscordUser,
  storedIntegration,
  USER_ID,
} from '@discord/services/discord-bots.testing';
import { discord } from '@discord/services/discord-server.testing';

vi.mock('discord.js', async (importOriginal) => {
  const library = await importOriginal<typeof import('discord.js')>();
  const server = await import('@discord/services/discord-server.testing');
  server.discord.textChannelPrototype = library.BaseGuildTextChannel.prototype;
  return {
    ...library,
    Client: server.FakeDiscordClient,
    REST: server.FakeDiscordRest,
  };
});

const CANCELLED = 'Cancelled. Use /workflows to start again.';
const REFUSED = 'You are not authorized to use this bot.';

const PORTRAIT = {
  description: 'A portrait from a photo',
  id: 'wf-portrait',
  name: 'Portrait',
  nodes: {
    model: { data: { label: 'Not an input' }, type: 'generate' },
    style: {
      data: { defaultValue: 'cinematic', label: 'Style' },
      type: 'input',
    },
    title: { data: {}, type: 'input' },
    photo: { data: { inputType: 'image', label: 'Your photo' }, type: 'input' },
  },
};
const PHOTO_FIRST = {
  id: 'wf-photo',
  name: 'Photo first',
  nodes: { photo: PORTRAIT.nodes.photo, style: PORTRAIT.nodes.style },
};
const SURPRISE = { id: 'wf-surprise', name: 'Surprise' };

describe('Discord bot conversations', () => {
  let bots: ReturnType<typeof createDiscordBots>;
  let user: ReturnType<typeof createDiscordUser>;

  const contents = (messages: Array<{ content: string }>) =>
    messages.map(({ content }) => content);
  const status = async () => (await user.command('status'))[0]?.content;
  /** The bot looks at a run every two seconds. */
  const nextLook = () => vi.advanceTimersByTimeAsync(2_000);

  async function startBot(config: Record<string, unknown>) {
    bots = createDiscordBots();
    bots.api.integrations.push(storedIntegration({ config }));
    bots.api.workflows.set('org-1', [PORTRAIT, PHOTO_FIRST, SURPRISE]);
    await bots.manager.onModuleInit();
  }

  /** Pick the workflow without inputs and run it. */
  async function runSurprise() {
    await user.command('workflows');
    await user.press('Surprise');
    return user.press('Run');
  }

  beforeEach(async () => {
    vi.useFakeTimers();
    discord.reset();
    user = createDiscordUser();
    await startBot({ allowedUserIds: [USER_ID] });
  });

  afterEach(async () => {
    await bots.manager.onModuleDestroy();
    vi.useRealTimers();
  });

  describe('who may use the bot', () => {
    it('refuses people who are not on the list, for them alone to see', async () => {
      const stranger = createDiscordUser({ id: 'stranger' });

      const shown = [
        ...(await stranger.command('workflows')),
        ...(await stranger.pressRaw('wf:wf-surprise')),
      ];

      expect(shown).toMatchObject([
        { content: REFUSED, isPrivate: true },
        { content: REFUSED, isPrivate: true },
      ]);
      expect(bots.logger.warn).not.toHaveBeenCalled();
    });

    it('answers anyone on an open bot, and warns the operator', async () => {
      await bots.manager.onModuleDestroy();
      await startBot({ allowedUserIds: [], isOpenToAllUsers: true });

      const [answer] = await createDiscordUser({ id: 'stranger' }).command(
        'status',
      );

      expect(answer?.content).toContain('Idle');
      expect(bots.logger.warn).toHaveBeenCalledWith(
        expect.stringContaining('open to all users'),
      );
    });

    it('does not talk to other bots', async () => {
      await user.command('workflows');
      await user.press('Portrait');

      expect(await createDiscordUser({ isBot: true }).say('noir')).toEqual([]);
      expect(await status()).toContain('(0/3)');
    });
  });

  describe('choosing a workflow', () => {
    it("offers the organization's workflows as buttons", async () => {
      bots.api.workflows.set('org-2', [{ id: 'wf-foreign', name: 'Foreign' }]);

      const [menu] = await user.command('workflows');

      expect(menu?.content).toContain('Select a workflow to run:');
      expect(
        menu?.buttons.map(({ custom_id, label }) => [custom_id, label]),
      ).toEqual([
        ['wf:wf-portrait', 'Portrait'],
        ['wf:wf-photo', 'Photo first'],
        ['wf:wf-surprise', 'Surprise'],
      ]);
    });

    it.each([
      [25, 5],
      [30, 5],
      [7, 2],
    ])('shows %i workflows in %i rows', async (count, rows) => {
      bots.api.workflows.set(
        'org-1',
        Array.from({ length: count }, (_, index) => ({
          id: `wf-${index}`,
          name: `Workflow ${index} ${'x'.repeat(100)}`,
        })),
      );

      const [menu] = await user.command('workflows');

      expect(menu?.rows).toBe(rows);
      expect(menu?.buttons).toHaveLength(Math.min(count, 25));
    });

    it('says when there is nothing to run', async () => {
      bots.api.workflows.clear();

      expect(contents(await user.command('workflows'))).toEqual([
        'No workflows available for your organization.',
      ]);
      expect(await status()).toContain('Idle');
    });

    it('offers nothing when the workflows cannot be loaded', async () => {
      bots.api.refuse('/v1/orgs/org-1/workflows', 'api down');

      expect(contents(await user.command('workflows'))).toEqual([
        'No workflows available for your organization.',
      ]);
    });

    it('says so when the menu could not be delivered', async () => {
      discord.failNext('Select a workflow');

      expect(contents(await user.command('workflows'))).toEqual([
        'Failed to load workflows. Please try again.',
      ]);
    });

    it('describes the chosen workflow and asks for its first input', async () => {
      await user.command('workflows');

      const shown = await user.press('Portrait');

      expect(contents(shown)).toEqual([
        '**Portrait**\nA portrait from a photo\nThis workflow requires **3** input(s).',
        '**Input (1/3):** Style\n\nPlease type your value.\nDefault: `cinematic` (type "default" to use it)',
      ]);
      expect(shown.flatMap(({ buttons }) => buttons)).toEqual([]);
      expect(await status()).toContain('Collecting inputs (0/3)');
    });

    it('asks for an image when the first input is one', async () => {
      await user.command('workflows');

      expect(contents(await user.press('Photo first'))[1]).toBe(
        '**Input (1/2):** Your photo\n\nPlease upload an image.',
      );
    });

    it('goes straight to the review when nothing has to be filled in', async () => {
      await user.command('workflows');

      const [, review] = await user.press('Surprise');

      expect(review?.content).toContain('Review your inputs');
      expect(review?.buttons.map(({ label }) => label)).toEqual([
        'Run',
        'Edit',
        'Cancel',
      ]);
    });

    it('asks to try again when the workflow cannot be loaded', async () => {
      await user.command('workflows');
      bots.api.refuse('/workflows/wf-portrait', 'api down');

      expect(contents(await user.press('Portrait'))).toEqual([
        'Failed to load workflow details. Please try again.',
      ]);
    });

    it('shows nothing for a button it does not know', async () => {
      expect(await user.pressRaw('unknown')).toEqual([]);
    });
  });

  describe('collecting inputs', () => {
    beforeEach(async () => {
      await user.command('workflows');
      await user.press('Portrait');
    });

    it('asks for one input after the other, then shows every answer', async () => {
      expect(contents(await user.say('noir'))).toEqual([
        '**Input (2/3):** title\n\nPlease type your value.',
      ]);
      expect(contents(await user.say('Ada at night'))).toEqual([
        '**Input (3/3):** Your photo\n\nPlease upload an image.',
      ]);

      const [received, review] = await user.upload('https://cdn.test/ada.jpg');

      expect(received?.content).toBe('Image received.');
      expect(review?.content).toBe(
        '**Review your inputs:**\n\n**Workflow:** Portrait\n\n**Style:** noir\n**title:** Ada at night\n**Your photo:** [Image uploaded]',
      );
      expect(review?.buttons.map(({ label }) => label)).toEqual([
        'Run',
        'Edit',
        'Cancel',
      ]);
      expect(await status()).toContain('Waiting for confirmation');
    });

    it('waits for the right kind of input', async () => {
      expect(await user.upload('https://cdn.test/ada.jpg')).toEqual([]);
      expect(await user.say('')).toEqual([]);
      expect(await status()).toContain('(0/3)');

      await user.say('noir');
      await user.say('Ada at night');
      expect(await user.say('not an image')).toEqual([]);
      expect(await status()).toContain('(2/3)');
    });

    it('takes no input from a channel it cannot answer in', async () => {
      discord.channels.set('studio', { isSendable: false });

      await user.say('noir');

      expect(await status()).toContain('(0/3)');
    });

    it('starts over on edit', async () => {
      await user.say('noir');
      await user.say('Ada at night');
      await user.upload('https://cdn.test/ada.jpg');

      const shown = contents(await user.press('Edit'));

      expect(shown[0]).toBe("Inputs cleared. Let's start over.");
      expect(shown[1]).toContain('**Input (1/3):** Style');
      expect(await status()).toContain('(0/3)');
    });

    it('drops everything on cancel', async () => {
      await user.say('noir');
      await user.say('Ada at night');
      await user.upload('https://cdn.test/ada.jpg');

      const [cancelled] = await user.press('Cancel');

      expect(cancelled).toMatchObject({ buttons: [], content: CANCELLED });
      expect(await user.press('Edit')).toEqual([]);
      expect(contents(await user.press('Run'))).toEqual([
        'No workflow selected. Use /workflows to start.',
      ]);
      expect(bots.api.executions).toEqual([]);
    });
  });

  it('takes no image from a channel it cannot answer in', async () => {
    discord.channels.set('studio', { isSendable: false });
    await user.command('workflows');
    await user.press('Photo first');

    await user.upload('https://cdn.test/ada.jpg');

    expect(await status()).toContain('(0/2)');
  });

  it('leaves ordinary channel messages alone', async () => {
    expect(await user.say('good morning')).toEqual([]);
    expect(await user.upload('https://cdn.test/lunch.jpg')).toEqual([]);
  });

  it('keeps conversations in two channels apart', async () => {
    await user.command('workflows');

    const [elsewhere] = await createDiscordUser({
      channelId: 'lounge',
    }).command('status');

    expect(elsewhere?.content).toContain('Idle');
    expect(await status()).toContain('Selecting a workflow');
  });

  describe('running a workflow', () => {
    it('runs with the collected inputs and delivers what came out', async () => {
      await user.command('workflows');
      await user.press('Portrait');
      await user.say('Default');
      await user.say('Ada at night');
      await user.upload('https://cdn.test/ada.jpg');

      const [started] = await user.press('Run');

      expect(started).toMatchObject({
        buttons: [],
        content: 'Running **Portrait**...\nUse /status to check progress.',
      });
      expect(bots.api.executions).toMatchObject([
        {
          inputValues: {
            photo: 'https://cdn.test/ada.jpg',
            style: 'cinematic',
            title: 'Ada at night',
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
        { text: 'A short story' },
      ]);
      await nextLook();

      expect(contents(user.shown().slice(-2))).toEqual([
        'You, noir\nhttps://cdn.test/a.png',
        'A short story',
      ]);
      expect(await status()).toContain('Idle');
      expect(discord.unanswered).toEqual([]);
    });

    it('reports it when the API refuses the run', async () => {
      bots.api.refuse(
        '/workflow-executions',
        'agent-error:{"source":"network","message":"opaque transport envelope"}',
      );

      const shown = await runSurprise();

      expect(shown[1]?.content).toContain('Connection interrupted');
      expect(await status()).toContain('Idle');
    });

    it('explains a failed run', async () => {
      await runSurprise();
      bots.api.finishRun([], 'failed', 'HTTP 429 Bearer private-token');
      await nextLook();

      expect(user.shown().at(-1)?.content).toBe(
        'Provider rate limited\nThe model provider asked us to slow down.\nWait a moment, then retry the message.',
      );
      expect(await status()).toContain('Idle');
    });

    it('shows how the run is doing, and offers nothing else meanwhile', async () => {
      await runSurprise();

      expect(await status()).toContain('Running **Surprise** (running)');
      expect(contents(await user.command('workflows'))).toEqual([
        'A workflow is running. Use /status to check progress or /cancel to abort.',
      ]);
    });

    it('leaves out the live state when the API does not answer', async () => {
      await runSurprise();
      bots.api.refuse('/workflow-executions/', 'api down');
      expect(await status()).toMatch(/Running \*\*Surprise\*\*$/);

      bots.api.restore();
      bots.api.reply('/workflow-executions/', { data: {} });
      expect(await status()).toMatch(/Running \*\*Surprise\*\*$/);
    });

    it('cancels the run at the API', async () => {
      await runSurprise();

      expect(contents(await user.command('cancel'))).toEqual([CANCELLED]);
      expect(bots.api.executions[0]?.status).toBe('cancelled');
      expect(await status()).toContain('Idle');
    });

    it('lets go of the run when the API cannot cancel it', async () => {
      await runSurprise();
      bots.api.refuse('/workflow-executions/', 'api down');

      expect(contents(await user.command('cancel'))).toEqual([CANCELLED]);
      expect(contents(await user.command('cancel'))).toEqual([
        'Nothing to cancel.',
      ]);
    });
  });

  describe('settings', () => {
    it('marks the chosen models and uses them for the next run', async () => {
      const marked = async () =>
        (await user.command('settings'))
          .flatMap(({ buttons }) => buttons)
          .map(({ label }) => label)
          .filter((label) => label.startsWith('['));
      expect(await marked()).toEqual(['[flux-dev]', '[luma-dream-machine]']);

      expect([
        ...(await user.press('sdxl')),
        ...(await user.press('kling-ai')),
      ]).toMatchObject([
        { content: 'Image model set to: **sdxl**', isPrivate: true },
        { content: 'Video model set to: **kling-ai**', isPrivate: true },
      ]);
      expect(await marked()).toEqual(['[sdxl]', '[kling-ai]']);

      await runSurprise();
      expect(bots.api.executions[0]?.metadata).toEqual({
        imageModel: 'sdxl',
        videoModel: 'kling-ai',
      });
    });

    it('keeps the default image model when only the video model was chosen', async () => {
      await user.command('settings');
      await user.press('runway-gen3');
      await runSurprise();

      expect(bots.api.executions[0]?.metadata).toEqual({
        imageModel: 'flux-dev',
        videoModel: 'runway-gen3',
      });
    });
  });
});
