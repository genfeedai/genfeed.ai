import {
  createSlackBots,
  createSlackUser,
  storedIntegration,
  USER_ID,
} from '@slack/services/slack-bots.testing';
import { slack } from '@slack/services/slack-workspace.testing';

vi.mock('@slack/bolt', async () => ({
  App: (await import('@slack/services/slack-workspace.testing')).FakeSlackApp,
}));

const CANCELLED = 'Cancelled. Use /workflows to start again.';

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
    title: { data: { label: 'Title' }, type: 'input' },
  },
};
const SURPRISE = { id: 'wf-surprise', name: 'Surprise' };

describe('Slack bot conversations', () => {
  let bots: ReturnType<typeof createSlackBots>;
  let user: ReturnType<typeof createSlackUser>;

  const texts = (messages: Array<{ text: string }>) =>
    messages.map(({ text }) => text);
  const status = async () => (await user.command('/status'))[0]?.text;
  /** The bot looks at a run every two seconds. */
  const nextLook = () => vi.advanceTimersByTimeAsync(2_000);

  async function startBot(config: Record<string, unknown>) {
    bots = createSlackBots();
    bots.api.integrations.push(storedIntegration({ config }));
    bots.api.workflows.set('org-1', [PORTRAIT, SURPRISE]);
    await bots.manager.onModuleInit();
  }

  /** Pick the workflow without inputs and run it. */
  async function runSurprise() {
    await user.command('/workflows');
    await user.click('wf:wf-surprise');
    return user.click('Run');
  }

  /** Pick the workflow with inputs and fill them in. */
  async function fillInPortrait() {
    await user.command('/workflows');
    await user.click('wf:wf-portrait');
    await user.shareFile('ada.jpg');
    await user.say('noir');
    return user.say('Ada at night');
  }

  beforeEach(async () => {
    vi.useFakeTimers();
    slack.reset();
    user = createSlackUser();
    await startBot({ allowedUserIds: [USER_ID] });
  });

  afterEach(async () => {
    await bots.manager.onModuleDestroy();
    vi.useRealTimers();
  });

  describe('who may use the bot', () => {
    it('ignores people who are not on the list', async () => {
      const stranger = createSlackUser({ id: 'U-stranger' });

      expect(await stranger.command('/workflows')).toEqual([]);
      expect(bots.api.requests).toHaveLength(1);
      expect(bots.logger.warn).not.toHaveBeenCalled();
    });

    it('answers anyone on an open bot, and warns the operator', async () => {
      await bots.manager.onModuleDestroy();
      await startBot({ allowedUserIds: [], isOpenToAllUsers: true });

      const shown = await createSlackUser({ id: 'U-stranger' }).command(
        '/status',
      );

      expect(shown[0]?.text).toContain('Idle');
      expect(bots.logger.warn).toHaveBeenCalledWith(
        expect.stringContaining('open to all users'),
      );
    });
  });

  describe('choosing a workflow', () => {
    it("lists the organization's workflows, each with a button", async () => {
      bots.api.workflows.set('org-2', [{ id: 'wf-foreign', name: 'Foreign' }]);

      const [menu] = await user.command('/workflows');

      expect(menu?.blocks.map(({ text }) => text?.text)).toEqual([
        '*Genfeed AI Workflows*\nSelect a workflow to run:',
        undefined,
        '*Portrait*\nA portrait from a photo',
        '*Surprise*',
      ]);
      expect(user.buttons().map(({ value }) => value)).toEqual([
        'wf:wf-portrait',
        'wf:wf-surprise',
      ]);
      expect(slack.unacknowledged).toEqual([]);
    });

    it('says when there is nothing to run', async () => {
      bots.api.workflows.clear();

      expect(texts(await user.command('/workflows'))).toEqual([
        'No workflows available for your organization.',
      ]);
      expect(await status()).toContain('Idle');
    });

    it('offers nothing when the workflows cannot be loaded', async () => {
      bots.api.refuse('/v1/orgs/org-1/workflows', 'api down');

      expect(texts(await user.command('/workflows'))).toEqual([
        'No workflows available for your organization.',
      ]);
    });

    it('says so when the menu could not be delivered', async () => {
      slack.failNext('Genfeed AI Workflows');

      expect(texts(await user.command('/workflows'))).toEqual([
        'Failed to load workflows. Please try again.',
      ]);
    });

    it('describes the chosen workflow and asks for its first input', async () => {
      await user.command('/workflows');

      const shown = await user.click('wf:wf-portrait');

      expect(texts(shown)).toEqual([
        '*Portrait*\nA portrait from a photo\nThis workflow requires *3* input(s).',
        '*Input (1/3):* Your photo\n\nPlease upload a photo.',
      ]);
      expect(shown[0]?.isReplacement).toBe(true);
      expect(slack.unacknowledged).toEqual([]);
    });

    it('asks to try again when the workflow cannot be loaded', async () => {
      await user.command('/workflows');
      bots.api.refuse('/workflows/wf-portrait', 'api down');

      expect(texts(await user.click('wf:wf-portrait'))).toEqual([
        'Failed to load workflow details. Please try again.',
      ]);
    });

    it('ignores the menu of a cancelled conversation', async () => {
      await user.command('/workflows');
      await user.command('/cancel');

      expect(await user.click('wf:wf-portrait')).toEqual([]);
      expect(await status()).toContain('Idle');
    });
  });

  describe('collecting inputs', () => {
    beforeEach(async () => {
      await user.command('/workflows');
      await user.click('wf:wf-portrait');
    });

    it.each(['C-studio', 'D-ada'])(
      'confirms a photo shared in %s and asks for the next input there',
      async (channel) => {
        expect(await user.shareFile('ada.jpg', {}, channel)).toMatchObject([
          { channel, text: 'Image received.' },
          { channel, text: expect.stringContaining('*Input (2/3):* Style') },
        ]);
        expect(await status()).toContain('Collecting inputs (1/3)');
      },
    );

    it('waits for the photo when it gets text, and for text when it gets a photo', async () => {
      expect(await user.say('noir')).toEqual([]);
      expect(await status()).toContain('(0/3)');

      await user.shareFile('ada.jpg');
      expect(await user.shareFile('another.jpg')).toEqual([]);
      expect(await status()).toContain('(1/3)');
    });

    it('keeps waiting when Slack cannot find the photo', async () => {
      await slack
        .app('xoxb-secret')
        .receiveFile(USER_ID, 'C-studio', 'missing.jpg');

      expect(await status()).toContain('(0/3)');
      expect(bots.logger.error).toHaveBeenCalledWith(
        'Failed to handle file upload',
        expect.objectContaining({ message: 'file_not_found' }),
      );
    });

    it('ignores a file nobody shared and a message without text', async () => {
      await user.shareFile('ada.jpg', { user: undefined });
      await user.say(undefined);

      expect(await status()).toContain('(0/3)');
    });

    it('asks for the next input in the channel, then shows every answer', async () => {
      await user.shareFile('ada.jpg');

      const [next] = await user.say('noir');
      expect(next).toMatchObject({
        channel: 'C-studio',
        text: '*Input (3/3):* Title\n\nPlease enter a text value.',
      });

      const [review] = await user.say('Ada at night');
      expect(review?.blocks[0]?.text?.text).toBe(
        '*Review your inputs:*\n\n*Workflow:* Portrait\n\n*Your photo:* [Image uploaded]\n*Style:* noir\n*Title:* Ada at night',
      );
      expect(await status()).toContain('Waiting for confirmation');
    });

    it('starts over on edit', async () => {
      await user.shareFile('ada.jpg');
      await user.say('noir');
      await user.say('Ada at night');

      expect(texts(await user.click('Edit'))).toEqual([
        "Inputs cleared. Let's start over.",
        '*Input (1/3):* Your photo\n\nPlease upload a photo.',
      ]);
      expect(await status()).toContain('(0/3)');
    });

    it('drops everything on cancel', async () => {
      await user.shareFile('ada.jpg');
      await user.say('noir');
      await user.say('Ada at night');

      const [cancelled] = await user.click('confirm:cancel');

      expect(cancelled).toMatchObject({ isReplacement: true, text: CANCELLED });
      expect(await user.click('Edit')).toEqual([]);
      expect(texts(await user.click('Run'))).toEqual([
        'No workflow selected. Use /workflows to start.',
      ]);
      expect(bots.api.executions).toEqual([]);
      expect(slack.unacknowledged).toEqual([]);
    });
  });

  it('offers to run the workflow when the photo was the last input', async () => {
    bots.api.workflows.set('org-1', [
      {
        id: 'wf-photo',
        name: 'Photo only',
        nodes: { photo: PORTRAIT.nodes.photo },
      },
    ]);
    await user.command('/workflows');
    await user.click('wf:wf-photo');

    expect(texts(await user.shareFile('ada.jpg'))).toEqual([
      'Image received.',
      'Review your inputs',
    ]);

    await user.click('Run');
    expect(bots.api.executions[0]?.inputValues).toEqual({
      photo: 'https://files.slack.test/ada.jpg',
    });
  });

  it('offers the default of a text input', async () => {
    bots.api.workflows.set('org-1', [
      {
        id: 'wf-style',
        name: 'Style only',
        nodes: { style: PORTRAIT.nodes.style },
      },
    ]);
    await user.command('/workflows');

    const [, prompt] = await user.click('wf:wf-style');
    expect(prompt?.text).toContain(
      'Default: `cinematic` (type "default" to use it)',
    );

    await user.say('Default');
    await user.click('Run');
    expect(bots.api.executions[0]?.inputValues).toEqual({
      style: 'cinematic',
    });
  });

  it('leaves ordinary channel messages and files alone', async () => {
    expect(await user.say('good morning')).toEqual([]);
    expect(await user.shareFile('lunch.jpg')).toEqual([]);
  });

  it('keeps the conversations of two people apart', async () => {
    const colleague = createSlackUser({ id: 'U-grace' });
    await bots.manager.onModuleDestroy();
    await startBot({ allowedUserIds: [USER_ID, 'U-grace'] });
    await user.command('/workflows');

    expect((await colleague.command('/status'))[0]?.text).toContain('Idle');
  });

  describe('running a workflow', () => {
    it('runs with the collected inputs and delivers what came out', async () => {
      await fillInPortrait();
      const [started] = await user.click('Run');

      expect(started).toMatchObject({
        isReplacement: true,
        text: 'Running *Portrait*...\nUse /status to check progress.',
      });
      expect(bots.api.executions).toMatchObject([
        {
          inputValues: {
            photo: 'https://files.slack.test/ada.jpg',
            style: 'noir',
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
        { videoUrl: 'https://cdn.test/b.mp4' },
        { text: 'A short story' },
      ]);
      await nextLook();

      expect(texts(user.shown().slice(-3))).toEqual([
        'You, noir\nhttps://cdn.test/a.png',
        'Generated video\nhttps://cdn.test/b.mp4',
        'A short story',
      ]);
      expect(await status()).toContain('Idle');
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
      expect(await status()).toContain('Idle');
    });

    it('stays silent about a run that was cancelled elsewhere', async () => {
      const [started] = await runSurprise();
      bots.api.finishRun([], 'cancelled');
      await nextLook();

      expect(user.shown().at(-1)).toEqual(started);
      expect(await status()).toContain('Idle');
    });

    it('reports it when the API refuses the run', async () => {
      bots.api.refuse(
        '/workflow-executions',
        'agent-error:{"source":"network","message":"opaque transport envelope"}',
      );

      const shown = await runSurprise();

      expect(shown[1]?.text).toContain('Connection interrupted');
      expect(await status()).toContain('Idle');
    });

    it('reports it when the API starts no run', async () => {
      bots.api.reply('/workflow-executions', { data: {} });

      const shown = await runSurprise();

      expect(shown[1]?.text).toContain('Run failed');
      expect(await status()).toContain('Idle');
    });

    it('reports it when the run can no longer be followed', async () => {
      await runSurprise();
      bots.api.refuse('/workflow-executions/', 'api down');
      await nextLook();

      expect(user.shown().at(-1)?.text).toContain('Run failed');
      expect(await status()).toContain('Idle');
    });

    it('tells the user after five minutes that the run goes on', async () => {
      await runSurprise();
      await vi.advanceTimersByTimeAsync(5 * 60_000);

      expect(user.shown().at(-1)?.text).toBe(
        'Workflow is still running. Use /status to check progress.',
      );
      expect(await status()).toContain('Running *Surprise* (running)');
    });

    it('offers no other workflow meanwhile', async () => {
      await runSurprise();

      expect(texts(await user.command('/workflows'))).toEqual([
        'A workflow is running. Use /status to check progress or /cancel to abort.',
      ]);
    });

    it('leaves out the live state when the API does not answer', async () => {
      await runSurprise();
      bots.api.refuse('/workflow-executions/', 'api down');

      expect(await status()).toMatch(/Running \*Surprise\*$/);
    });

    it('cancels the run at the API', async () => {
      await runSurprise();

      expect(texts(await user.command('/cancel'))).toEqual([CANCELLED]);
      expect(bots.api.executions[0]?.status).toBe('cancelled');
      expect(await status()).toContain('Idle');
    });

    it('lets go of the run when the API cannot cancel it', async () => {
      await runSurprise();
      bots.api.refuse('/workflow-executions/', 'api down');

      expect(texts(await user.command('/cancel'))).toEqual([CANCELLED]);
      expect(texts(await user.command('/cancel'))).toEqual([
        'Nothing to cancel.',
      ]);
    });
  });

  it('shows where the conversation is', async () => {
    expect(await status()).toContain('Idle - no active workflow');
    await user.command('/workflows');
    expect(await status()).toContain('Selecting a workflow');
  });

  describe('settings', () => {
    it('marks the chosen models and uses them for the next run', async () => {
      const marked = () =>
        user
          .buttons()
          .map(({ text }) => text.text)
          .filter((label) => label.startsWith('['))
          .slice(-2);
      await user.command('/settings');
      expect(marked()).toEqual(['[flux-dev]', '[luma-dream-machine]']);

      expect(texts(await user.click('sdxl'))).toEqual([
        'Image model set to: *sdxl*',
      ]);
      expect(texts(await user.click('kling-ai'))).toEqual([
        'Video model set to: *kling-ai*',
      ]);
      await user.command('/settings');
      expect(marked()).toEqual(['[sdxl]', '[kling-ai]']);

      await runSurprise();
      expect(bots.api.executions[0]?.metadata).toEqual({
        imageModel: 'sdxl',
        videoModel: 'kling-ai',
      });
    });

    it('keeps the default image model when only the video model was chosen', async () => {
      await user.command('/settings');
      await user.click('runway-gen3');
      await runSurprise();

      expect(bots.api.executions[0]?.metadata).toEqual({
        imageModel: 'flux-dev',
        videoModel: 'runway-gen3',
      });
    });
  });
});
