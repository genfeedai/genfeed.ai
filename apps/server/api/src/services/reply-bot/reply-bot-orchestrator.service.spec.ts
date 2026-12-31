import { BotActivitiesService } from '@api/collections/bot-activities/services/bot-activities.service';
import { CredentialsService } from '@api/collections/credentials/services/credentials.service';
import { MonitoredAccountsService } from '@api/collections/monitored-accounts/services/monitored-accounts.service';
import { ProcessedTweetsService } from '@api/collections/processed-tweets/services/processed-tweets.service';
import { ReplyBotConfigsService } from '@api/collections/reply-bot-configs/services/reply-bot-configs.service';
import { WorkflowExecutionQueueService } from '@api/collections/workflows/services/workflow-execution-queue.service';
import { SystemWorkflowRunnerService } from '@api/collections/workflows/system-workflow-runner.service';
import { toReplyBotCredentialData } from '@api/services/campaign/reply-bot-credential.util';
import { AuthorReplyLoopService } from '@api/services/reply-bot/author-reply-loop.service';
import { BotActionExecutorService } from '@api/services/reply-bot/bot-action-executor.service';
import { RateLimitService } from '@api/services/reply-bot/rate-limit.service';
import { ReplyBotOrchestratorService } from '@api/services/reply-bot/reply-bot-orchestrator.service';
import { REPLY_BOT_ACTION_IDS } from '@api/services/reply-bot/reply-bot-workflow-definition';
import { ReplyCandidatePrefilterService } from '@api/services/reply-bot/reply-candidate-prefilter.service';
import { ReplyGenerationService } from '@api/services/reply-bot/reply-generation.service';
import { ReplyIntentClassifierService } from '@api/services/reply-bot/reply-intent-classifier.service';
import { SocialMonitorService } from '@api/services/reply-bot/social-monitor.service';
import { getActionDefinition } from '@genfeedai/actions';
import {
  BotActivitySkipReason,
  BotActivityStatus,
  type ReplyBotPlatform,
  ReplyBotType,
} from '@genfeedai/contracts';
import type { IReplyIntentClassification } from '@genfeedai/contracts/interfaces';
import { SystemWorkflowDispatchClass } from '@genfeedai/contracts/queue';
import { compileActionContract } from '@genfeedai/workflows/engine';
import { LoggerService } from '@libs/logger/logger.service';
import { asPrismaService } from '@libs/prisma/prisma.mock';
import { Test } from '@nestjs/testing';

vi.mock('@api/services/campaign/reply-bot-credential.util', () => ({
  toReplyBotCredentialData: vi.fn(() => ({
    accessToken: 'token',
    brandId: 'brand-1',
    platform: 'twitter',
    username: 'genfeed',
  })),
}));

const PROVENANCE = {
  nodeId: 'node',
  runId: 'run',
  workflowId: 'workflow',
  workflowVersionId: 'version',
};

function contractFor(actionId: string) {
  const action = getActionDefinition(actionId);
  if (!action) throw new Error(`Missing action ${actionId}`);
  return compileActionContract(actionId, {
    inputSchema: action.inputSchema as Readonly<Record<string, unknown>>,
    outputSchema: action.outputSchema as Readonly<Record<string, unknown>>,
  });
}

describe('ReplyBotOrchestratorService workflow boundary', () => {
  const workflowRunner = {
    registerAction: vi.fn(),
    registerWorkflow: vi.fn(),
    runWorkflow: vi.fn(),
  };
  const workflowQueue = {
    queueSystemWorkflow: vi.fn(),
  };
  const replyBotConfigsService = { findOneById: vi.fn() };
  const rateLimitService = {
    checkRateLimit: vi.fn(),
    isWithinSchedule: vi.fn(),
    incrementCounter: vi.fn(),
    releaseCooldown: async () => undefined,
    reserveCooldown: async () => ({ allowed: true }),
  };
  const botActivitiesService = {
    create: vi.fn(),
    findIntentReviewHold: vi.fn(),
    updateStatus: vi.fn(),
  };
  const processedTweetsService = { markAsProcessed: vi.fn() };
  const botActionExecutorService = { postReply: vi.fn(), sendDm: vi.fn() };
  const credentialsService = { findOne: vi.fn() };
  const socialMonitorService = {
    filterUnprocessedContent: vi.fn(async (content: unknown) => content),
    getContentComments: vi.fn(),
    getUserMentions: vi.fn(),
    getUserTimeline: vi.fn(),
  };
  const credential = { findMany: vi.fn() };
  const replyIntentClassifierService = { classify: vi.fn() };
  const replyGenerationService = { generateReply: vi.fn() };
  let service: ReplyBotOrchestratorService;

  const CONTENT_REQUEST = {
    botConfigId: 'bot-1',
    content: {
      authorId: 'author-1',
      authorUsername: 'reader',
      createdAt: new Date().toISOString(),
      id: 'comment-1',
      replyContext: 'How we ship weekly',
      text: 'this is mid garbage cope harder',
    },
    credentialId: 'credential-1',
    organizationId: 'org-1',
  };

  /** Drives the claim action the way the workflow runner would. */
  async function claimContent(
    classification: IReplyIntentClassification,
    organizationId = 'org-1',
  ): Promise<Record<string, unknown>> {
    replyBotConfigsService.findOneById.mockResolvedValue({
      brandId: 'brand-1',
      id: 'bot-1',
      type: ReplyBotType.COMMENT_RESPONDER,
      userId: 'user-1',
    });
    rateLimitService.checkRateLimit.mockResolvedValue({ allowed: true });
    botActivitiesService.create.mockResolvedValue({ id: 'activity-1' });
    replyIntentClassifierService.classify.mockResolvedValue(classification);
    service.onModuleInit();
    const claim = workflowRunner.registerAction.mock.calls.find(
      ([actionId]) => actionId === REPLY_BOT_ACTION_IDS.CLAIM_CONTENT,
    )?.[1] as (request: {
      context: { organizationId: string };
      input: Record<string, unknown>;
    }) => Promise<Record<string, unknown>>;

    return claim({
      context: { organizationId },
      input: { request: CONTENT_REQUEST },
    });
  }

  beforeEach(async () => {
    const module = await Test.createTestingModule({
      providers: [
        ReplyBotOrchestratorService,
        { provide: LoggerService, useValue: { error: vi.fn() } },
        { provide: SocialMonitorService, useValue: socialMonitorService },
        { provide: ReplyGenerationService, useValue: replyGenerationService },
        {
          provide: BotActionExecutorService,
          useValue: botActionExecutorService,
        },
        { provide: RateLimitService, useValue: rateLimitService },
        {
          provide: ReplyCandidatePrefilterService,
          useValue: new ReplyCandidatePrefilterService(
            asPrismaService({ credential }),
          ),
        },
        { provide: ReplyBotConfigsService, useValue: replyBotConfigsService },
        { provide: MonitoredAccountsService, useValue: {} },
        { provide: BotActivitiesService, useValue: botActivitiesService },
        { provide: ProcessedTweetsService, useValue: processedTweetsService },
        { provide: CredentialsService, useValue: credentialsService },
        { provide: SystemWorkflowRunnerService, useValue: workflowRunner },
        { provide: WorkflowExecutionQueueService, useValue: workflowQueue },
        { provide: AuthorReplyLoopService, useValue: {} },
        {
          provide: ReplyIntentClassifierService,
          useValue: replyIntentClassifierService,
        },
      ],
    }).compile();
    service = module.get(ReplyBotOrchestratorService);
    vi.clearAllMocks();
    botActivitiesService.findIntentReviewHold.mockResolvedValue(null);
  });

  it('refuses to work for an organization other than the one of its run', async () => {
    await expect(
      claimContent({ intent: 'question' } as never, 'org-2'),
    ).rejects.toThrow('own organization');
  });

  describe('mentions by the accounts of the organization', () => {
    /** One run of a bot that answers who mentions the brand. */
    async function fetchCandidates() {
      replyBotConfigsService.findOneById.mockResolvedValue({
        id: 'bot-1',
        type: ReplyBotType.REPLY_GUY,
        userId: 'user-1',
      });
      rateLimitService.isWithinSchedule.mockReturnValue(true);
      credentialsService.findOne.mockResolvedValue({
        id: 'credential-1',
        platform: 'twitter',
        username: 'brand',
      });
      socialMonitorService.getUserMentions.mockResolvedValue(
        ['sister', 'customer'].map((name) => ({
          authorId: `id-${name}`,
          authorUsername: name,
          contentType: 'tweet',
          contentUrl: `https://x.com/${name}/status/${name}`,
          createdAt: new Date(),
          id: `tweet-${name}`,
          text: 'How do you plan a release week?',
        })),
      );
      service.onModuleInit();
      const fetch = workflowRunner.registerAction.mock.calls.find(
        ([id]) => id === REPLY_BOT_ACTION_IDS.FETCH_CANDIDATES,
      )?.[1] as (request: unknown) => Promise<{
        fetchError?: string;
        items: { content: { authorUsername: string } }[];
      }>;
      const { fetchError, items } = await fetch({
        context: { organizationId: 'org-1' },
        input: {
          request: {
            botConfigId: 'bot-1',
            credentialId: 'credential-1',
            organizationId: 'org-1',
          },
        },
      });
      return {
        answered: items.map((item) => item.content.authorUsername),
        fetchError,
      };
    }

    it('answers the customer and not the other brand', async () => {
      credential.findMany.mockResolvedValue([{ externalHandle: '@Sister' }]);

      expect(await fetchCandidates()).toEqual({ answered: ['customer'] });
    });

    it('answers no one while the accounts cannot be read, then catches up', async () => {
      credential.findMany.mockRejectedValueOnce(new Error('no database'));
      expect(await fetchCandidates()).toEqual({
        answered: [],
        fetchError: 'no database',
      });

      credential.findMany.mockResolvedValue([{ externalHandle: '@Sister' }]);
      expect(await fetchCandidates()).toEqual({ answered: ['customer'] });
    });
  });

  it.each([
    ['instagram', 'https://www.instagram.com/p/abc/'],
    ['tiktok', 'https://www.tiktok.com/@brand/video/1'],
    ['twitter', 'post-1'],
  ])('reads comments on %s from %s', async (platform, target) => {
    replyBotConfigsService.findOneById.mockResolvedValue({
      id: 'bot-1',
      type: ReplyBotType.COMMENT_RESPONDER,
      userId: 'user-1',
    });
    rateLimitService.isWithinSchedule.mockReturnValue(true);
    credentialsService.findOne.mockResolvedValue({ id: 'credential-1' });
    vi.mocked(toReplyBotCredentialData).mockReturnValueOnce({
      accessToken: 'token',
      platform: platform as ReplyBotPlatform,
      username: 'brand',
    });
    socialMonitorService.getUserTimeline.mockResolvedValue([
      { contentUrl: target, id: 'post-1' },
    ]);
    socialMonitorService.getContentComments.mockResolvedValue([]);
    service.onModuleInit();
    const fetch = workflowRunner.registerAction.mock.calls.find(
      ([id]) => id === REPLY_BOT_ACTION_IDS.FETCH_CANDIDATES,
    )?.[1] as (request: unknown) => Promise<unknown>;

    await fetch({
      context: { organizationId: 'org-1' },
      input: {
        request: {
          botConfigId: 'bot-1',
          credentialId: 'credential-1',
          organizationId: 'org-1',
        },
      },
    });

    expect(socialMonitorService.getContentComments).toHaveBeenCalledWith(
      platform,
      target,
      expect.anything(),
    );
  });

  describe('X replies to accounts that never contacted the brand', () => {
    const DRAFTED_STATE = {
      ...CONTENT_REQUEST,
      activityId: 'activity-1',
      dmDelayMs: 0,
      dmItems: [],
      replySent: false,
      replyText: 'Sharp take, the weekly cadence matters most.',
      skipped: false,
    };

    function action(actionId: string) {
      service.onModuleInit();
      const registered = workflowRunner.registerAction.mock.calls.find(
        ([id]) => id === actionId,
      )?.[1] as (request: {
        context: { organizationId: string };
        input: Record<string, unknown>;
      }) => Promise<Record<string, unknown>>;
      return (request: { input: Record<string, unknown> }) =>
        registered({ context: { organizationId: 'org-1' }, ...request });
    }

    beforeEach(() => {
      credentialsService.findOne.mockResolvedValue({ id: 'credential-1' });
    });

    it('drafts an account-monitor reply instead of posting it', async () => {
      replyBotConfigsService.findOneById.mockResolvedValue({
        id: 'bot-1',
        type: ReplyBotType.ACCOUNT_MONITOR,
        userId: 'user-1',
      });

      const state = await action(REPLY_BOT_ACTION_IDS.SEND_REPLY)({
        input: { state: DRAFTED_STATE },
      });

      expect(botActionExecutorService.postReply).not.toHaveBeenCalled();
      expect(state).toMatchObject({ isAwaitingApproval: true });
    });

    it('files the draft for approval and closes the target out', async () => {
      replyBotConfigsService.findOneById.mockResolvedValue({
        id: 'bot-1',
        type: ReplyBotType.ACCOUNT_MONITOR,
        userId: 'user-1',
      });
      const result = await action(REPLY_BOT_ACTION_IDS.FINALIZE_CONTENT)({
        input: { state: { ...DRAFTED_STATE, isAwaitingApproval: true } },
      });

      expect(botActivitiesService.updateStatus).toHaveBeenCalledWith(
        'activity-1',
        'org-1',
        {
          draftReplyText: DRAFTED_STATE.replyText,
          status: BotActivityStatus.AWAITING_APPROVAL,
        },
      );
      expect(processedTweetsService.markAsProcessed).toHaveBeenCalledWith(
        'comment-1',
        'org-1',
        ReplyBotType.ACCOUNT_MONITOR,
        'bot-1',
      );
      expect(result).toEqual({
        dmSent: false,
        replySent: false,
        skipped: false,
      });
    });

    it('holds a reply written from the default packs for approval and never posts it', async () => {
      replyBotConfigsService.findOneById.mockResolvedValue({
        brandId: 'brand-1',
        id: 'bot-1',
        type: ReplyBotType.REPLY_GUY,
        userId: 'user-1',
      });
      replyGenerationService.generateReply.mockResolvedValue({
        notice: 'Written with the default style.',
        text: 'A default reply',
      });

      const drafted = await action(REPLY_BOT_ACTION_IDS.GENERATE_REPLY)({
        input: { state: { ...CONTENT_REQUEST, activityId: 'activity-1' } },
      });
      const sent = await action(REPLY_BOT_ACTION_IDS.SEND_REPLY)({
        input: { state: drafted },
      });

      expect(drafted).toMatchObject({
        isAwaitingApproval: true,
        replyText: 'A default reply',
        reviewNote: 'Written with the default style.',
      });
      expect(botActionExecutorService.postReply).not.toHaveBeenCalled();
      expect(sent).toMatchObject({ isAwaitingApproval: true });
    });

    it('does not hold a reply that applied the brand rules', async () => {
      replyBotConfigsService.findOneById.mockResolvedValue({
        brandId: 'brand-1',
        id: 'bot-1',
        type: ReplyBotType.REPLY_GUY,
        userId: 'user-1',
      });
      replyGenerationService.generateReply.mockResolvedValue({
        text: 'A brand reply',
      });

      const drafted = await action(REPLY_BOT_ACTION_IDS.GENERATE_REPLY)({
        input: { state: { ...CONTENT_REQUEST, activityId: 'activity-1' } },
      });

      expect(drafted.isAwaitingApproval).toBeUndefined();
      expect(drafted.reviewNote).toBeUndefined();
    });

    it('files the review note with the draft awaiting approval', async () => {
      replyBotConfigsService.findOneById.mockResolvedValue({
        id: 'bot-1',
        type: ReplyBotType.REPLY_GUY,
        userId: 'user-1',
      });

      await action(REPLY_BOT_ACTION_IDS.FINALIZE_CONTENT)({
        input: {
          state: {
            ...DRAFTED_STATE,
            isAwaitingApproval: true,
            reviewNote: 'Written with the default style.',
          },
        },
      });

      expect(botActivitiesService.updateStatus).toHaveBeenCalledWith(
        'activity-1',
        'org-1',
        {
          draftReplyText: DRAFTED_STATE.replyText,
          reviewNote: 'Written with the default style.',
          status: BotActivityStatus.AWAITING_APPROVAL,
        },
      );
    });

    it('links the activity to the comment the posted reply was stored as', async () => {
      replyBotConfigsService.findOneById.mockResolvedValue({
        id: 'bot-1',
        type: ReplyBotType.REPLY_GUY,
        userId: 'user-1',
      });
      botActionExecutorService.postReply.mockResolvedValue({
        contentId: 'reply-1',
        socialMessageId: 'message-1',
        success: true,
      });

      const sent = await action(REPLY_BOT_ACTION_IDS.SEND_REPLY)({
        input: { state: DRAFTED_STATE },
      });
      await action(REPLY_BOT_ACTION_IDS.FINALIZE_CONTENT)({
        input: { state: sent },
      });

      expect(botActivitiesService.updateStatus).toHaveBeenCalledWith(
        'activity-1',
        'org-1',
        expect.objectContaining({
          replyTweetId: 'reply-1',
          socialMessageId: 'message-1',
        }),
      );
    });

    it('queues and sends the DM of a comment reply within the contracts', async () => {
      replyBotConfigsService.findOneById.mockResolvedValue({
        actionType: 'reply_and_dm',
        id: 'bot-1',
        type: ReplyBotType.REPLY_GUY,
        userId: 'user-1',
      });
      botActionExecutorService.postReply.mockResolvedValue({
        contentId: 'reply-1',
        success: true,
      });
      botActionExecutorService.sendDm.mockResolvedValue({ success: true });

      const sent = await action(REPLY_BOT_ACTION_IDS.SEND_REPLY)({
        input: {
          state: {
            ...DRAFTED_STATE,
            content: { ...CONTENT_REQUEST.content, inReplyToId: 'post-1' },
            dmText: 'hello',
          },
        },
      });
      contractFor(REPLY_BOT_ACTION_IDS.SEND_REPLY).validateOutput(
        sent,
        PROVENANCE,
      );
      const [request] = sent.dmItems as Array<Record<string, unknown>>;
      expect(request).toMatchObject({ commentId: 'comment-1' });

      const dm = await action(REPLY_BOT_ACTION_IDS.SEND_DM)({
        input: { request },
      });
      expect(() =>
        contractFor(REPLY_BOT_ACTION_IDS.SEND_DM).validateOutput(
          dm,
          PROVENANCE,
        ),
      ).not.toThrow();
    });

    it('still posts when someone mentioned the brand', async () => {
      replyBotConfigsService.findOneById.mockResolvedValue({
        id: 'bot-1',
        type: ReplyBotType.REPLY_GUY,
        userId: 'user-1',
      });
      botActionExecutorService.postReply.mockResolvedValue({
        contentId: 'reply-1',
        success: true,
      });

      const state = await action(REPLY_BOT_ACTION_IDS.SEND_REPLY)({
        input: { state: DRAFTED_STATE },
      });

      expect(botActionExecutorService.postReply).toHaveBeenCalledTimes(1);
      expect(state).toMatchObject({ replySent: true });
    });

    it('sends replies and direct messages for the person who owns the rule', async () => {
      replyBotConfigsService.findOneById.mockResolvedValue({
        id: 'bot-1',
        type: ReplyBotType.REPLY_GUY,
        userId: 'user-1',
      });
      botActionExecutorService.postReply.mockResolvedValue({ success: true });
      botActionExecutorService.sendDm.mockResolvedValue({ success: true });
      const sender = {
        actorUserId: 'user-1',
        brandId: 'brand-1',
        organizationId: 'org-1',
      };

      await action(REPLY_BOT_ACTION_IDS.SEND_REPLY)({
        input: { state: DRAFTED_STATE },
      });
      await action(REPLY_BOT_ACTION_IDS.SEND_DM)({
        input: {
          request: {
            ...CONTENT_REQUEST,
            activityId: 'activity-1',
            dmText: 'hello',
            recipientId: 'author-1',
          },
        },
      });

      expect(botActionExecutorService.postReply.mock.calls[0]?.[3]).toEqual(
        sender,
      );
      expect(botActionExecutorService.sendDm.mock.calls[0]?.[3]).toEqual(
        sender,
      );
    });
  });

  describe('comment intent gate', () => {
    it('hands the next action a claim its contract accepts', async () => {
      const state = await claimContent({
        confidence: 0.93,
        intent: 'question',
        isAutoSkip: false,
        isNeedsReview: false,
        source: 'decision',
      });

      expect(() =>
        contractFor(REPLY_BOT_ACTION_IDS.CLAIM_CONTENT).validateOutput(
          state,
          PROVENANCE,
        ),
      ).not.toThrow();
    });

    it('records the decided intent and its confidence on the activity', async () => {
      await claimContent({
        confidence: 0.93,
        intent: 'question',
        isAutoSkip: false,
        isNeedsReview: false,
        source: 'decision',
      });

      expect(botActivitiesService.create).toHaveBeenCalledWith(
        expect.objectContaining({
          intent: 'question',
          intentConfidence: 0.93,
          intentSource: 'decision',
          isIntentNeedsReview: false,
        }),
      );
    });

    it('auto-skips a confident troll and closes the comment out', async () => {
      const state = await claimContent({
        confidence: 0.96,
        intent: 'troll',
        isAutoSkip: true,
        isNeedsReview: false,
        source: 'decision',
      });

      expect(state).toMatchObject({
        skipReason: BotActivitySkipReason.FILTERED_OUT,
        skipped: true,
      });
      expect(processedTweetsService.markAsProcessed).toHaveBeenCalledOnce();
    });

    it('queues an uncertain comment for review without closing it out', async () => {
      const state = await claimContent({
        confidence: 0.5,
        intent: 'troll',
        isAutoSkip: false,
        isNeedsReview: true,
        source: 'regex',
      });

      expect(state).toMatchObject({
        skipReason: BotActivitySkipReason.NEEDS_REVIEW,
        skipped: true,
      });
      expect(botActivitiesService.updateStatus).toHaveBeenCalledWith(
        'activity-1',
        'org-1',
        expect.objectContaining({ status: BotActivityStatus.SKIPPED }),
      );
      // Still unprocessed, so the comment reaches a person in the inbox.
      expect(processedTweetsService.markAsProcessed).not.toHaveBeenCalled();
    });

    it('never decides a comment already queued for a person again', async () => {
      const state = await claimContent({
        confidence: 0.99,
        intent: 'troll',
        isAutoSkip: true,
        isNeedsReview: false,
        source: 'decision',
      });
      vi.clearAllMocks();
      botActivitiesService.findIntentReviewHold.mockResolvedValue({
        id: 'activity-9',
        intent: 'troll',
        isIntentNeedsReview: true,
      });
      const held = await claimContent({
        confidence: 0.99,
        intent: 'troll',
        isAutoSkip: true,
        isNeedsReview: false,
        source: 'decision',
      });

      // The first poll is unremarkable; the second finds the hold and stops
      // before spending a decision or writing another activity row.
      expect(state).toMatchObject({ skipped: true });
      expect(held).toMatchObject({
        intent: 'troll',
        skipReason: BotActivitySkipReason.NEEDS_REVIEW,
        skipped: true,
      });
      expect(replyIntentClassifierService.classify).not.toHaveBeenCalled();
      expect(botActivitiesService.create).not.toHaveBeenCalled();
      expect(processedTweetsService.markAsProcessed).not.toHaveBeenCalled();
    });
  });

  it('registers every reusable action and all child workflows', () => {
    service.onModuleInit();

    expect(workflowRunner.registerWorkflow).toHaveBeenCalledTimes(5);
    expect(workflowRunner.registerAction).toHaveBeenCalledTimes(
      Object.keys(REPLY_BOT_ACTION_IDS).length,
    );
  });

  it('passes only organization and credential identifiers into polling', async () => {
    workflowRunner.runWorkflow.mockResolvedValueOnce({
      result: [],
    });

    await service.processOrganizationBots('org-1', 'credential-1');

    expect(workflowRunner.runWorkflow).toHaveBeenCalledWith(
      expect.objectContaining({
        inputValues: {
          request: {
            credentialId: 'credential-1',
            organizationId: 'org-1',
          },
        },
      }),
    );
  });

  it('queues manual polling as the organization workflow', async () => {
    workflowQueue.queueSystemWorkflow.mockResolvedValueOnce('job-1');

    await expect(
      service.queueOrganizationBots('org-1', 'credential-1'),
    ).resolves.toBe('job-1');

    expect(workflowQueue.queueSystemWorkflow).toHaveBeenCalledWith(
      expect.objectContaining({
        inputValues: {
          request: {
            credentialId: 'credential-1',
            organizationId: 'org-1',
          },
        },
      }),
      expect.stringMatching(/^reply-bot-poll-org-1-credential-1-/),
      { dispatchClass: SystemWorkflowDispatchClass.INTERACTIVE },
    );
  });

  it('routes a single bot through its child workflow', async () => {
    workflowRunner.runWorkflow.mockResolvedValueOnce({
      result: { botConfigId: 'bot-1' },
    });

    await service.processSingleBot('bot-1', 'org-1', 'credential-1');

    expect(workflowRunner.runWorkflow).toHaveBeenCalledWith(
      expect.objectContaining({
        inputValues: {
          request: {
            botConfigId: 'bot-1',
            credentialId: 'credential-1',
            organizationId: 'org-1',
          },
        },
      }),
    );
  });

  it('routes dry-run generation through a workflow without a provider credential', async () => {
    workflowRunner.runWorkflow.mockResolvedValueOnce({
      result: { replyText: 'draft' },
    });

    await service.testReplyGeneration('bot-1', 'org-1', {
      author: 'alice',
      content: 'hello',
    });

    expect(workflowRunner.runWorkflow).toHaveBeenCalledWith(
      expect.objectContaining({
        inputValues: {
          request: {
            botConfigId: 'bot-1',
            organizationId: 'org-1',
            testContent: { author: 'alice', content: 'hello' },
          },
        },
      }),
    );
  });
});
