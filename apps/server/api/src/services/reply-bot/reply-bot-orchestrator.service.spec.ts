import { BotActivitiesService } from '@api/collections/bot-activities/services/bot-activities.service';
import { CredentialsService } from '@api/collections/credentials/services/credentials.service';
import { MonitoredAccountsService } from '@api/collections/monitored-accounts/services/monitored-accounts.service';
import { ProcessedTweetsService } from '@api/collections/processed-tweets/services/processed-tweets.service';
import { ReplyBotConfigsService } from '@api/collections/reply-bot-configs/services/reply-bot-configs.service';
import { WorkflowExecutionQueueService } from '@api/collections/workflows/services/workflow-execution-queue.service';
import { SystemWorkflowRunnerService } from '@api/collections/workflows/system-workflow-runner.service';
import { NotFoundException } from '@api/exceptions/not-found.exception';
import { AuthorReplyLoopService } from '@api/services/reply-bot/author-reply-loop.service';
import { BotActionExecutorService } from '@api/services/reply-bot/bot-action-executor.service';
import { RateLimitService } from '@api/services/reply-bot/rate-limit.service';
import { ReplyBotOrchestratorService } from '@api/services/reply-bot/reply-bot-orchestrator.service';
import { REPLY_BOT_ACTION_IDS } from '@api/services/reply-bot/reply-bot-workflow-definition';
import { ReplyCandidatePrefilterService } from '@api/services/reply-bot/reply-candidate-prefilter.service';
import { ReplyGenerationService } from '@api/services/reply-bot/reply-generation.service';
import { ReplyIntentClassifierService } from '@api/services/reply-bot/reply-intent-classifier.service';
import { SocialMonitorService } from '@api/services/reply-bot/social-monitor.service';
import {
  BotActivitySkipReason,
  BotActivityStatus,
  ReplyBotType,
} from '@genfeedai/contracts';
import type { IReplyIntentClassification } from '@genfeedai/contracts/interfaces';
import { SystemWorkflowDispatchClass } from '@genfeedai/contracts/queue';
import { LoggerService } from '@libs/logger/logger.service';
import { Test } from '@nestjs/testing';

vi.mock('@api/services/campaign/reply-bot-credential.util', () => ({
  toReplyBotCredentialData: vi.fn(() => ({
    accessToken: 'token',
    platform: 'twitter',
    username: 'genfeed',
  })),
}));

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
    incrementCounter: vi.fn(),
  };
  const botActivitiesService = {
    create: vi.fn(),
    findIntentReviewHold: vi.fn(),
    updateStatus: vi.fn(),
  };
  const processedTweetsService = { markAsProcessed: vi.fn() };
  const botActionExecutorService = { postReply: vi.fn() };
  const credentialsService = { findOne: vi.fn() };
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
      input: Record<string, unknown>;
    }) => Promise<Record<string, unknown>>;

    return claim({ input: { request: CONTENT_REQUEST } });
  }

  beforeEach(async () => {
    const module = await Test.createTestingModule({
      providers: [
        ReplyBotOrchestratorService,
        { provide: LoggerService, useValue: { error: vi.fn() } },
        { provide: SocialMonitorService, useValue: {} },
        { provide: ReplyGenerationService, useValue: replyGenerationService },
        {
          provide: BotActionExecutorService,
          useValue: botActionExecutorService,
        },
        { provide: RateLimitService, useValue: rateLimitService },
        { provide: ReplyCandidatePrefilterService, useValue: {} },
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
      return workflowRunner.registerAction.mock.calls.find(
        ([id]) => id === actionId,
      )?.[1] as (request: {
        input: Record<string, unknown>;
      }) => Promise<Record<string, unknown>>;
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
  });

  describe('comment intent gate', () => {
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

  it('refuses to queue polling for a credential of another organization', async () => {
    credentialsService.findOne.mockResolvedValueOnce(null);

    await expect(
      service.queueOrganizationBots('org-1', 'credential-of-another-org'),
    ).rejects.toBeInstanceOf(NotFoundException);

    expect(credentialsService.findOne).toHaveBeenCalledWith({
      id: 'credential-of-another-org',
      organizationId: 'org-1',
    });
    expect(workflowQueue.queueSystemWorkflow).not.toHaveBeenCalled();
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
