import { CampaignTargetsService } from '@api/collections/campaign-targets/services/campaign-targets.service';
import type { CredentialsService } from '@api/collections/credentials/services/credentials.service';
import { OutreachCampaignsService } from '@api/collections/outreach-campaigns/services/outreach-campaigns.service';
import type { SystemWorkflowRunnerService } from '@api/collections/workflows/system-workflow-runner.service';
import { CAMPAIGN_DM_WORKFLOW_ID } from '@api/services/campaign/campaign-dm-workflow-definition';
import { CampaignExecutorService } from '@api/services/campaign/campaign-executor.service';
import { CAMPAIGN_REPLY_WORKFLOW_ID } from '@api/services/campaign/campaign-reply-workflow-definition';
import { DmCampaignExecutorService } from '@api/services/campaign/dm-campaign-executor.service';
import type { BotActionExecutorService } from '@api/services/reply-bot/bot-action-executor.service';
import type { ReplyGenerationService } from '@api/services/reply-bot/reply-generation.service';
import {
  createInMemoryPrisma,
  createInMemoryTables,
  type Row,
} from '@api/shared/testing/in-memory-tables';
import { createSystemWorkflowRunnerMock } from '@api/shared/testing/system-workflow-runner-mock';
import {
  CampaignSkipReason,
  CampaignStatus,
  CampaignTargetStatus,
  WorkflowExecutionTrigger,
} from '@genfeedai/contracts';
import { createMockLogger } from '@libs/logger/logger.mock';
import { asPrismaService, type PrismaMock } from '@libs/prisma/prisma.mock';

vi.unmock('@genfeedai/prisma');

const NOW = new Date('2026-09-08T12:00:00Z');
const OWNER = {
  brandId: 'brand-1',
  organizationId: 'org-1',
  userId: 'user-1',
};
const SENDER = {
  actorUserId: 'user-1',
  brandId: 'brand-1',
  organizationId: 'org-1',
};

const KINDS = {
  message: {
    campaign: {
      campaignType: 'dm_outreach',
      config: { dmConfig: { templateText: 'Hi {{username}}' } },
    },
    data: { recipientUsername: 'ann' },
    sent: { sender: SENDER, text: 'Hi ann', to: 'user-of-ann' },
    workflowId: CAMPAIGN_DM_WORKFLOW_ID,
  },
  reply: {
    campaign: {
      campaignType: 'manual',
      config: { aiConfig: { templateText: 'Hi {{author}}' } },
    },
    data: { authorUsername: 'ann' },
    sent: { sender: SENDER, text: 'Hi ann', to: 'post-1' },
    workflowId: CAMPAIGN_REPLY_WORKFLOW_ID,
  },
} as const;
type Kind = keyof typeof KINDS;
const AI = {
  aiConfig: { templateText: 'Unused', useAiGeneration: true },
  dmConfig: { templateText: 'Unused', useAiGeneration: true },
};
const HOUR_USED_UP = {
  rateLimits: {
    currentHourCount: 1,
    hourResetAt: '2026-09-08T12:30:00Z',
    maxPerHour: 1,
  },
};

/** Both real executors on the real campaign services; only sending is fake. */
function createWorld(
  kind: Kind,
  rows: { campaign?: Row; config?: Row; credential?: Row; target?: Row } = {},
) {
  const { campaign: base, data, workflowId } = KINDS[kind];
  const tables = createInMemoryTables({
    defaults: {
      campaignTarget: {
        retryCount: 0,
        scheduledAt: null,
        scheduleVersion: 1,
        status: CampaignTargetStatus.PENDING,
      },
    },
    relations: {
      campaignTarget: {
        campaign: { from: 'campaignId', table: 'outreachCampaign', to: 'id' },
      },
    },
  });
  const campaign = tables.insert('outreachCampaign', {
    ...OWNER,
    campaignType: base.campaignType,
    config: { ...base.config, ...rows.config },
    credentialId: 'credential-1',
    id: 'campaign-1',
    platform: 'twitter',
    status: CampaignStatus.ACTIVE,
    ...rows.campaign,
  });
  tables.insert('outreachCampaign', {
    ...OWNER,
    id: 'other-campaign',
    status: CampaignStatus.ACTIVE,
  });
  const target = tables.insert('campaignTarget', {
    campaignId: 'campaign-1',
    data,
    externalId: 'post-1',
    id: 'target-1',
    organizationId: 'org-1',
    ...rows.target,
  });
  tables.insert('credential', {
    ...OWNER,
    accessToken: 'token',
    id: 'credential-1',
    platform: 'TWITTER',
    ...rows.credential,
  });

  const prisma = createInMemoryPrisma(tables) as PrismaMock;
  const logger = createMockLogger();
  const campaignsService = new OutreachCampaignsService(
    asPrismaService(prisma),
    logger,
  );
  const targetsService = new CampaignTargetsService(
    asPrismaService(prisma),
    logger,
  );
  const provider = {
    result: { success: true } as { error?: string; success: boolean },
    sent: [] as Row[],
    users: { ann: 'user-of-ann' } as Record<string, string>,
  };
  /** What the AI writer was asked; `beforeReply` runs while it writes. */
  const writer = { asked: [] as Row[], beforeReply: () => {} };
  const write = (options: Row) => {
    writer.asked.push(options);
    writer.beforeReply();
    return 'A written text';
  };
  const runner = createSystemWorkflowRunnerMock();
  for (const Executor of [CampaignExecutorService, DmCampaignExecutorService]) {
    new Executor(
      logger,
      campaignsService,
      targetsService,
      {
        findOne: (where: Row) => prisma.credential.findFirst({ where }),
      } as unknown as CredentialsService,
      {
        generateDm: async (options: Row) => write(options),
        generateReply: async (options: Row) => ({ text: write(options) }),
      } as unknown as ReplyGenerationService,
      {
        postReply: async (
          _credential: unknown,
          post: { id: string },
          text: string,
          sender: Row,
        ) => {
          provider.sent.push({ sender, text, to: post.id });
          return {
            ...provider.result,
            contentId: 'reply-1',
            contentUrl: 'https://x.com/genfeedai/status/reply-1',
          };
        },
        resolveTwitterUserId: async (_credential: unknown, name: string) =>
          provider.users[name] ?? null,
        sendDm: async (
          _credential: unknown,
          to: string,
          text: string,
          sender: Row,
        ) => {
          provider.sent.push({ sender, text, to });
          return provider.result;
        },
      } as unknown as BotActionExecutorService,
      runner as unknown as SystemWorkflowRunnerService,
    ).onModuleInit();
  }

  return {
    campaign,
    provider,
    run: async () =>
      (
        await runner.runWorkflow({
          actionType: workflowId,
          canonicalId: workflowId,
          inputValues: {
            request: {
              campaignId: 'campaign-1',
              organizationId: 'org-1',
              targetId: 'target-1',
            },
          },
          organizationId: 'org-1',
          source: 'test',
          trigger: WorkflowExecutionTrigger.SCHEDULED,
          userId: 'user-1',
        })
      ).result,
    target,
    writer,
  };
}

describe('sending to one target of a campaign', () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: NOW, toFake: ['Date'] });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('posts the reply once, for the owner of the campaign', async () => {
    const { campaign, provider, run, target } = createWorld('reply');
    const reply = {
      replyExternalId: 'reply-1',
      replyText: 'Hi ann',
      replyUrl: 'https://x.com/genfeedai/status/reply-1',
    };

    await expect(run()).resolves.toEqual({ ...reply, success: true });
    expect(target).toMatchObject({
      ...reply,
      processedAt: NOW,
      status: CampaignTargetStatus.REPLIED,
    });
    expect(campaign.config).toMatchObject({
      totalReplies: 1,
      totalSuccessful: 1,
    });

    await expect(run()).resolves.toMatchObject({ success: false });
    expect(provider.sent).toEqual([KINDS.reply.sent]);
  });

  it('sends the message once, for the owner of the campaign', async () => {
    const { campaign, provider, run, target } = createWorld('message');

    await expect(run()).resolves.toEqual({ success: true });
    expect(target).toMatchObject({
      data: {
        dmText: 'Hi ann',
        recipientUserId: 'user-of-ann',
        recipientUsername: 'ann',
      },
      processedAt: NOW,
      status: CampaignTargetStatus.SENT,
    });
    // One message takes one slot of the hour.
    expect(campaign.config).toMatchObject({
      rateLimits: { currentDayCount: 1, currentHourCount: 1 },
      totalDmsSent: 1,
    });

    await expect(run()).resolves.toMatchObject({ success: false });
    expect(provider.sent).toEqual([KINDS.message.sent]);
  });

  describe.each(['reply', 'message'] as const)('a %s', (kind) => {
    it.each([
      { campaignId: 'other-campaign' },
      { id: 'target-2' },
      { isDeleted: true },
      { organizationId: 'org-2' },
    ])('is not sent to a target with %j', async (row) => {
      const { provider, run, target } = createWorld(kind, { target: row });
      await expect(run()).rejects.toThrow('Campaign target target-1 not found');
      expect(provider.sent).toEqual([]);
      expect(target.status).toBe(CampaignTargetStatus.PENDING);
    });

    it.each([
      { id: 'campaign-2' },
      { isDeleted: true },
      { organizationId: 'org-2' },
    ])('is not sent for a campaign with %j', async (row) => {
      const { provider, run, target } = createWorld(kind, { campaign: row });
      await expect(run()).rejects.toThrow('Campaign campaign-1 not found');
      expect(provider.sent).toEqual([]);
      expect(target.status).toBe(CampaignTargetStatus.PENDING);
    });

    it('is refused on a platform we cannot use', async () => {
      const { provider, run, target } = createWorld(kind, {
        campaign: { platform: 'reddit' },
      });
      await expect(run()).resolves.toMatchObject({
        error: expect.any(String),
        success: false,
      });
      expect(provider.sent).toEqual([]);
      expect(target.status).toBe(CampaignTargetStatus.PENDING);
    });

    it('is written by AI when the campaign asks for that', async () => {
      const { provider, run, writer } = createWorld(kind, { config: AI });
      await expect(run()).resolves.toMatchObject({ success: true });
      expect(writer.asked).toMatchObject([
        { organizationId: 'org-1', tweetAuthor: 'ann', userId: 'user-1' },
      ]);
      expect(provider.sent).toEqual([
        { ...KINDS[kind].sent, text: 'A written text' },
      ]);
    });

    it('is not sent when others use up the hour meanwhile', async () => {
      const { campaign, provider, run, target, writer } = createWorld(kind, {
        config: AI,
      });
      writer.beforeReply = () => {
        campaign.config = { ...(campaign.config as Row), ...HOUR_USED_UP };
      };
      await expect(run()).resolves.toEqual({
        skipReason: CampaignSkipReason.RATE_LIMITED,
        success: false,
      });
      expect(provider.sent).toEqual([]);
      expect(target.status).toBe(CampaignTargetStatus.SKIPPED);
    });

    it.each([
      [
        'the campaign is paused',
        { campaign: { status: CampaignStatus.PAUSED } },
        CampaignSkipReason.CAMPAIGN_PAUSED,
      ],
      [
        'the hour is used up',
        {
          config: { ...AI, ...HOUR_USED_UP },
        },
        CampaignSkipReason.RATE_LIMITED,
      ],
    ])('is skipped when %s', async (_name, rows, skipReason) => {
      const { campaign, provider, run, target, writer } = createWorld(
        kind,
        rows,
      );
      await expect(run()).resolves.toEqual({ skipReason, success: false });
      expect(writer.asked).toEqual([]);
      expect(provider.sent).toEqual([]);
      expect(target).toMatchObject({
        skipReason,
        status: CampaignTargetStatus.SKIPPED,
      });
      expect(campaign.config).toMatchObject({ totalSkipped: 1 });
    });

    it('waits for the time it is planned for', async () => {
      const { provider, run, target } = createWorld(kind, {
        target: {
          scheduledAt: new Date(NOW.getTime() + 1),
          status: CampaignTargetStatus.SCHEDULED,
        },
      });
      await expect(run()).resolves.toMatchObject({ success: false });
      expect(provider.sent).toEqual([]);
      expect(target.status).toBe(CampaignTargetStatus.SCHEDULED);
    });

    it.each([
      [{ id: 'credential-2' }, 'Credential not found'],
      [{ brandId: 'brand-2' }, 'Credential not found'],
      [{ organizationId: 'org-2' }, 'Credential not found'],
      [{ accessToken: null }, 'Credential is missing an access token'],
    ])('fails with the account %j', async (credential, error) => {
      const { campaign, provider, run, target } = createWorld(kind, {
        credential,
        target: { retryCount: 2 },
      });
      await expect(run()).resolves.toEqual({ error, success: false });
      expect(provider.sent).toEqual([]);
      expect(target).toMatchObject({
        errorMessage: error,
        retryCount: 3,
        status: CampaignTargetStatus.FAILED,
      });
      expect(campaign.config).toMatchObject({ totalFailed: 1 });
    });

    it('fails when the platform refuses it', async () => {
      const { campaign, provider, run, target } = createWorld(kind);
      provider.result = { error: 'Try later', success: false };
      await expect(run()).resolves.toEqual({
        error: 'Try later',
        success: false,
      });
      expect(provider.sent).toHaveLength(1);
      expect(target).toMatchObject({
        errorMessage: 'Try later',
        retryCount: 1,
        status: CampaignTargetStatus.FAILED,
      });
      expect(campaign.config).toMatchObject({ totalFailed: 1 });
    });
  });

  it('posts no reply from a schedule the campaign has replaced', async () => {
    const { provider, run, target } = createWorld('reply', {
      config: { schedule: { version: 2 } },
    });
    await expect(run()).resolves.toMatchObject({ success: false });
    expect(provider.sent).toEqual([]);
    expect(target.status).toBe(CampaignTargetStatus.PENDING);
  });

  it('messages a person it knows without looking them up', async () => {
    const { provider, run } = createWorld('message', {
      target: { data: { recipientUserId: 'known', recipientUsername: 'ann' } },
    });
    await expect(run()).resolves.toEqual({ success: true });
    expect(provider.sent).toEqual([{ ...KINDS.message.sent, to: 'known' }]);
  });

  it('fails for a target without a person', async () => {
    const { provider, run, target } = createWorld('message', {
      target: { data: {} },
    });
    await expect(run()).resolves.toEqual({
      error: 'No recipient username or userId',
      success: false,
    });
    expect(provider.sent).toEqual([]);
    expect(target.status).toBe(CampaignTargetStatus.FAILED);
  });

  it.each([
    [
      'does not exist',
      (world: ReturnType<typeof createWorld>) => {
        world.provider.users = {};
      },
      { error: 'User not found: @ann', sent: 0 },
      CampaignSkipReason.USER_NOT_FOUND,
    ],
    [
      'takes no messages',
      (world: ReturnType<typeof createWorld>) => {
        world.provider.result = {
          error: 'You cannot send messages to this user',
          success: false,
        };
      },
      { error: 'You cannot send messages to this user', sent: 1 },
      CampaignSkipReason.DM_NOT_ALLOWED,
    ],
    [
      'closed their inbox',
      (world: ReturnType<typeof createWorld>) => {
        world.provider.result = {
          error: 'Direct messages are closed',
          success: false,
        };
      },
      { error: 'Direct messages are closed', sent: 1 },
      CampaignSkipReason.DM_NOT_ALLOWED,
    ],
  ])(
    'skips a person who %s',
    async (_name, prepare, { error, sent }, skipReason) => {
      const world = createWorld('message');
      prepare(world);
      await expect(world.run()).resolves.toEqual({
        error,
        skipReason,
        success: false,
      });
      expect(world.provider.sent).toHaveLength(sent);
      expect(world.target).toMatchObject({
        skipReason,
        status: CampaignTargetStatus.SKIPPED,
      });
      expect(world.campaign.config).not.toHaveProperty('totalFailed');
    },
  );
});
