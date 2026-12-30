import { runWithActionOrigin } from '@api/action-origin/action-origin.context';
import { YoutubeAppOnlyException } from '@api/action-origin/youtube-app-only.policy';
import {
  IN_APP_CALLERS,
  OUTSIDE_CALLERS,
} from '@api/action-origin/youtube-app-only.testing';
import { AuthorReplyLoopService } from '@api/services/reply-bot/author-reply-loop.service';
import {
  AUTHOR_REPLY_ACTION_IDS,
  buildAuthorReplyDraftWorkflowDefinition,
  buildAuthorReplySendWorkflowDefinition,
} from '@api/services/reply-bot/author-reply-workflow-definition';
import {
  getReplyIntentPersona,
  resolveReplyIntent,
} from '@api/services/reply-bot/reply-intent.util';
import { createSystemWorkflowRunnerMock } from '@api/shared/testing/system-workflow-runner-mock';
import { getActionDefinition } from '@genfeedai/actions';
import type {
  IReplyIntentClassification,
  IReplyIntentClassifyParams,
} from '@genfeedai/contracts/interfaces';
import { compileActionContract } from '@genfeedai/workflows/engine';
import { EncryptionUtil } from '@libs/utils/encryption/encryption.util';
import { beforeEach, describe, expect, it, vi } from 'vitest';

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

describe('AuthorReplyLoopService', () => {
  const prisma = {
    contentPerformance: {
      create: vi.fn(),
      findFirst: vi.fn(),
      update: vi.fn(),
    },
    credential: { findMany: vi.fn() },
    processedTweet: { findMany: vi.fn().mockResolvedValue([]) },
  };
  const logger = { log: vi.fn(), warn: vi.fn() };
  const socialMonitorService = {
    getContentComments: vi.fn(),
    getUserTimeline: vi.fn(),
  };
  const replyGenerationService = {
    generateReply: vi.fn().mockResolvedValue('Solid take — here is why.'),
  };
  const systemWorkflowRunner = createSystemWorkflowRunnerMock({
    definitions: [
      buildAuthorReplyDraftWorkflowDefinition(),
      buildAuthorReplySendWorkflowDefinition(),
    ],
  });
  const executeWorkflowDefinition =
    systemWorkflowRunner.runWorkflow.getMockImplementation();
  const replyBotConfigsService = {
    create: vi.fn(),
    find: vi.fn(),
    patch: vi.fn(),
  };
  const credentialsService = {
    findOne: vi.fn(),
  };
  const processedTweetsService = {
    markAsProcessed: vi.fn(),
  };
  /** Stands in for `off` mode: the regex answer, acted on as today. */
  const replyIntentClassifierService = {
    classify: vi.fn(
      async (
        params: IReplyIntentClassifyParams,
      ): Promise<IReplyIntentClassification> => {
        const intent = resolveReplyIntent(params.commentText, params.override);
        return {
          intent,
          isAutoSkip: getReplyIntentPersona(intent).shouldSkipAuto,
          isNeedsReview: false,
          source: params.override ? 'human' : 'regex',
        };
      },
    ),
  };
  const xActivitySubscriptionService = {
    ensureSubscriptionForUser: vi.fn().mockResolvedValue({
      message: 'X_ACTIVITY_WEBHOOK_ENABLED is off — subscription skipped',
      mode: 'skipped',
    }),
  };

  let service: AuthorReplyLoopService;

  beforeEach(() => {
    vi.clearAllMocks();
    if (executeWorkflowDefinition) {
      systemWorkflowRunner.runWorkflow.mockImplementation(
        executeWorkflowDefinition,
      );
    }
    service = new AuthorReplyLoopService(
      prisma as never,
      logger as never,
      socialMonitorService as never,
      replyGenerationService as never,
      systemWorkflowRunner as never,
      replyBotConfigsService as never,
      credentialsService as never,
      processedTweetsService as never,
      xActivitySubscriptionService as never,
      replyIntentClassifierService as never,
    );
    service.onModuleInit();
  });

  it('creates a comment_responder config when none exists', async () => {
    replyBotConfigsService.find.mockResolvedValue([]);
    prisma.credential.findMany.mockResolvedValue([{ id: 'cred-1' }]);
    replyBotConfigsService.create.mockResolvedValue({
      id: 'bot-1',
      isActive: true,
    });

    const result = await service.ensureAuthorResponder({
      brandId: 'brand-1',
      organizationId: 'org-1',
      userId: 'user-1',
    });

    expect(replyBotConfigsService.create).toHaveBeenCalledWith(
      expect.objectContaining({
        brandId: 'brand-1',
        credentialId: 'cred-1',
        filters: expect.objectContaining({ maxAgeHours: 24 }),
        isActive: true,
        type: 'comment_responder',
      }),
    );
    expect(result).toEqual(
      expect.objectContaining({
        botConfigId: 'bot-1',
        created: true,
        isActive: true,
        maxAgeHours: 24,
        platform: 'twitter',
        xActivity: expect.objectContaining({ mode: 'skipped' }),
      }),
    );
  });

  it('never sends a stored X token it cannot decrypt', async () => {
    replyBotConfigsService.find.mockResolvedValue([]);
    prisma.credential.findMany.mockResolvedValue([{ id: 'cred-1' }]);
    replyBotConfigsService.create.mockResolvedValue({
      id: 'bot-1',
      isActive: true,
    });
    credentialsService.findOne.mockResolvedValue({
      accessToken: 'plain-token',
      externalId: 'x-user-1',
      id: 'cred-1',
    });

    const result = await service.ensureAuthorResponder({
      brandId: 'brand-1',
      organizationId: 'org-1',
      userId: 'user-1',
    });

    expect(result.xActivity).toEqual({
      message: expect.stringContaining('not in the supported encrypted format'),
      mode: 'skipped',
    });
    expect(
      xActivitySubscriptionService.ensureSubscriptionForUser,
    ).not.toHaveBeenCalled();
  });

  it('lists unreplied comments on brand posts', async () => {
    replyBotConfigsService.find.mockResolvedValue([
      {
        brandId: 'brand-1',
        config: { credentialId: 'cred-1' },
        id: 'bot-1',
        platform: 'twitter',
        type: 'comment_responder',
      },
    ]);
    credentialsService.findOne.mockResolvedValue({
      accessToken: 'enc',
      id: 'cred-1',
      username: 'brandx',
    });
    socialMonitorService.getUserTimeline.mockResolvedValue([
      {
        contentUrl: 'https://x.com/brandx/status/p1',
        createdAt: new Date(),
        id: 'p1',
        text: 'Parent post',
      },
    ]);
    socialMonitorService.getContentComments.mockResolvedValue([
      {
        authorId: 'u2',
        authorUsername: 'reader',
        contentUrl: 'https://x.com/reader/status/c1',
        createdAt: new Date(),
        id: 'c1',
        text: 'Great point',
      },
    ]);

    // EncryptionUtil will try to decrypt — mock credential with empty token handling
    // by stubbing username path only; decrypt may throw on bad token.
    // Use findTwitterCredential path: set accessToken that decrypt can handle
    // For unit test, spy by loading credential that returns already-shaped data:
    // AuthorReplyLoop decrypts — we need EncryptionUtil. Use empty and mock differently.

    // Simpler: mock load via findOne with tokens that EncryptionUtil can process
    // EncryptionUtil.decrypt('') may return ''
    credentialsService.findOne.mockResolvedValue({
      accessToken: '',
      username: 'brandx',
    });

    const inbox = await service.getInbox({
      brandId: 'brand-1',
      organizationId: 'org-1',
    });

    expect(inbox.items).toHaveLength(1);
    expect(inbox.items[0]).toMatchObject({
      commentId: 'c1',
      intent: 'thanks',
      parentPostId: 'p1',
    });
  });

  it('returns an empty inbox when the brand has no connected account', async () => {
    replyBotConfigsService.find.mockResolvedValue([]);
    prisma.credential.findMany.mockResolvedValue([]);

    await expect(
      service.getInbox({
        brandId: 'brand-1',
        organizationId: 'org-1',
      }),
    ).resolves.toEqual({
      hours: 24,
      items: [],
      platform: 'twitter',
    });
    expect(socialMonitorService.getUserTimeline).not.toHaveBeenCalled();
  });

  it('records author closed loops on content performance', async () => {
    prisma.contentPerformance.findFirst.mockResolvedValue({
      data: { authorClosedLoops: 1 },
      id: 'perf-1',
    });
    prisma.contentPerformance.update.mockResolvedValue({});

    await service.recordAuthorClosedLoop({
      brandId: 'brand-1',
      commentId: 'c1',
      organizationId: 'org-1',
      parentPostId: 'p1',
      replyContentId: 'r1',
    });

    expect(prisma.contentPerformance.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          data: expect.objectContaining({
            authorClosedLoops: 2,
            lastAuthorReplyCommentId: 'c1',
          }),
        }),
        where: {
          id: 'perf-1',
          isDeleted: false,
          organizationId: 'org-1',
        },
      }),
    );
  });

  it('drafts with youtube platform pack', async () => {
    const result = await service.draftReply({
      brandId: 'brand-1',
      commentAuthor: 'viewer',
      commentId: 'c1',
      commentText: 'Great video!',
      organizationId: 'org-1',
      platform: 'youtube',
      userId: 'user-1',
    });

    expect(replyGenerationService.generateReply).toHaveBeenCalledWith(
      expect.objectContaining({
        platform: 'youtube',
      }),
    );
    expect(result.draft).toContain('Solid take');
    expect(result.harnessApplied).toBe(true);
  });

  it('reports the default style and not an applied harness when the brand rules could not be read', async () => {
    replyGenerationService.generateReply.mockResolvedValueOnce({
      notice: "Written with Genfeed's default style.",
      text: 'A default reply',
    });

    const result = await service.draftReply({
      brandId: 'brand-1',
      commentAuthor: 'viewer',
      commentId: 'c1',
      commentText: 'Great video!',
      organizationId: 'org-1',
      platform: 'youtube',
      userId: 'user-1',
    });

    expect(result.draft).toBe('A default reply');
    expect(result.harnessApplied).toBe(false);
    expect(result.notice).toContain("Genfeed's default style");
  });

  it('sends X replies via OAuth2 brand credential and executor', async () => {
    replyBotConfigsService.find.mockResolvedValue([
      {
        brandId: 'brand-1',
        config: { credentialId: 'x-cred' },
        id: 'bot-x',
        platform: 'twitter',
        type: 'comment_responder',
      },
    ]);
    credentialsService.findOne.mockResolvedValue({
      accessToken: '',
      id: 'x-cred',
      username: 'brandx',
    });
    // `sendReply` returns the workflow result verbatim, so the stub carries the
    // public `AuthorReplySendResult` contract, not the internal send state.
    systemWorkflowRunner.runWorkflow.mockResolvedValue({
      provenance: {
        executionId: 'execution-1',
        workflowId: 'workflow-1',
        workflowLabel: 'Author Reply Loop',
      },
      result: {
        commentId: 'c1',
        contentId: 'x-reply-1',
        contentUrl: 'https://x.com/brandx/status/x-reply-1',
        replyText: 'Thanks!',
        success: true,
      },
    });

    const result = await service.sendReply({
      brandId: 'brand-1',
      commentAuthor: 'reader',
      commentAuthorId: 'u2',
      commentId: 'c1',
      commentText: 'Great point',
      organizationId: 'org-1',
      parentPostId: 'p1',
      replyText: 'Thanks!',
      userId: 'user-1',
    });

    expect(systemWorkflowRunner.runWorkflow).toHaveBeenCalledWith(
      expect.objectContaining({
        canonicalId: 'author-reply.send-reply',
        inputValues: {
          request: expect.objectContaining({
            replyText: 'Thanks!',
          }),
        },
        organizationId: 'org-1',
        userId: 'user-1',
      }),
    );
    expect(result.success).toBe(true);
    expect(result.contentId).toBe('x-reply-1');
  });

  it('drafts a reply through the action contracts', async () => {
    const checked: string[] = [];
    for (const [actionId, execute] of systemWorkflowRunner.executors) {
      systemWorkflowRunner.executors.set(actionId, async (request) => {
        const output = await execute(request);
        contractFor(actionId).validateOutput(output, PROVENANCE);
        checked.push(actionId);
        return output;
      });
    }

    await service.draftReply({
      brandId: 'brand-1',
      commentAuthor: 'fan',
      commentId: 'c1',
      commentText: 'How did you do this?',
      organizationId: 'org-1',
      userId: 'user-1',
    });

    expect(checked).toContain(AUTHOR_REPLY_ACTION_IDS.FINALIZE_DRAFT);
  });

  it('sends a reply for the person who asked for it', async () => {
    credentialsService.findOne.mockResolvedValue({
      accessToken: EncryptionUtil.encrypt('token'),
      id: 'x-cred',
    });
    replyBotConfigsService.find.mockResolvedValue([
      {
        brandId: 'brand-1',
        config: { credentialId: 'x-cred' },
        id: 'bot-x',
        platform: 'twitter',
        type: 'comment_responder',
      },
    ]);
    const botActionExecutor = {
      postReply: vi.fn().mockResolvedValue({ success: true }),
    };
    new AuthorReplyLoopService(
      prisma as never,
      logger as never,
      socialMonitorService as never,
      replyGenerationService as never,
      systemWorkflowRunner as never,
      replyBotConfigsService as never,
      credentialsService as never,
      processedTweetsService as never,
      xActivitySubscriptionService as never,
      replyIntentClassifierService as never,
      undefined,
      botActionExecutor as never,
    ).onModuleInit();
    const send = [...systemWorkflowRunner.registerAction.mock.calls]
      .reverse()
      .find(([actionId]) => actionId === AUTHOR_REPLY_ACTION_IDS.SEND)?.[1] as (
      action: unknown,
    ) => Promise<unknown>;

    await send({
      input: {
        state: {
          credentialId: 'x-cred',
          platform: 'twitter',
          replyText: 'Thanks!',
          request: {
            brandId: 'brand-1',
            commentAuthor: 'reader',
            commentId: 'c1',
            commentText: 'Great point',
            organizationId: 'org-1',
            parentPostId: 'p1',
            userId: 'user-1',
          },
        },
      },
    });

    expect(botActionExecutor.postReply.mock.calls[0]?.[1]).toMatchObject({
      id: 'c1',
      rootContentId: 'p1',
    });
    expect(botActionExecutor.postReply.mock.calls[0]?.[3]).toEqual({
      actorUserId: 'user-1',
      brandId: 'brand-1',
      organizationId: 'org-1',
    });
  });

  it('sends YouTube replies via YouTube credential and executor', async () => {
    replyBotConfigsService.find.mockResolvedValue([
      {
        brandId: 'brand-1',
        config: { credentialId: 'yt-cred' },
        id: 'bot-yt',
        platform: 'youtube',
        type: 'comment_responder',
      },
    ]);
    credentialsService.findOne.mockResolvedValue({
      accessToken: '',
      id: 'yt-cred',
      username: 'channel',
    });
    systemWorkflowRunner.runWorkflow.mockResolvedValue({
      provenance: {
        executionId: 'execution-1',
        workflowId: 'workflow-1',
        workflowLabel: 'Author Reply Loop',
      },
      result: {
        commentId: 'c1',
        contentId: 'yt-reply-1',
        replyText: 'Thanks for watching!',
        success: true,
      },
    });

    const result = await service.sendReply({
      brandId: 'brand-1',
      commentAuthor: 'viewer',
      commentAuthorId: 'ch-2',
      commentId: 'c1',
      commentText: 'Great video!',
      organizationId: 'org-1',
      parentPostId: 'video-1',
      platform: 'youtube',
      replyText: 'Thanks for watching!',
      userId: 'user-1',
    });

    expect(systemWorkflowRunner.runWorkflow).toHaveBeenCalledWith(
      expect.objectContaining({
        canonicalId: 'author-reply.send-reply',
        inputValues: {
          request: expect.objectContaining({
            replyText: 'Thanks for watching!',
          }),
        },
      }),
    );
    expect(result.success).toBe(true);
    expect(result.contentId).toBe('yt-reply-1');
  });

  it('rejects YouTube send without a YouTube credential', async () => {
    replyBotConfigsService.find.mockResolvedValue([]);
    prisma.credential.findMany.mockResolvedValue([]);

    await expect(
      service.sendReply({
        brandId: 'brand-1',
        commentAuthor: 'viewer',
        commentId: 'c1',
        commentText: 'Great video!',
        organizationId: 'org-1',
        parentPostId: 'video-1',
        platform: 'youtube',
        replyText: 'Thanks!',
        userId: 'user-1',
      }),
    ).rejects.toThrow(/YouTube credential/i);
  });

  it('refuses to guess an account when the brand holds several on the platform', async () => {
    replyBotConfigsService.find.mockResolvedValue([]);
    // Two live X accounts and nothing in the config saying which one speaks:
    // replying as the wrong brand account is worse than not replying.
    prisma.credential.findMany.mockResolvedValue([
      { id: 'cred-1' },
      { id: 'cred-2' },
    ]);

    await expect(
      service.ensureAuthorResponder({
        brandId: 'brand-1',
        organizationId: 'org-1',
        userId: 'user-1',
      }),
    ).rejects.toThrow(/X\/Twitter credential/i);

    expect(replyBotConfigsService.create).not.toHaveBeenCalled();
    expect(logger.warn).toHaveBeenCalledWith(
      expect.stringContaining('refusing to guess'),
      expect.objectContaining({ brandId: 'brand-1', organizationId: 'org-1' }),
    );
  });

  it('keeps credential material out of the send workflow input', async () => {
    replyBotConfigsService.find.mockResolvedValue([
      {
        brandId: 'brand-1',
        config: { credentialId: 'x-cred-2' },
        id: 'bot-1',
        platform: 'twitter',
        type: 'comment_responder',
      },
    ]);
    credentialsService.findOne.mockResolvedValue({
      accessToken: '',
      id: 'x-cred-2',
      platform: 'twitter',
      username: 'brandx_labs',
    });
    systemWorkflowRunner.runWorkflow.mockResolvedValue({
      provenance: {
        executionId: 'execution-1',
        workflowId: 'workflow-1',
        workflowLabel: 'Author Reply Loop',
      },
      result: {
        replyContentId: 'x-reply-2',
        replyContentUrl: 'https://x.com/brandx_labs/status/x-reply-2',
        replySent: true,
      },
    });

    await service.sendReply({
      brandId: 'brand-1',
      commentAuthor: 'viewer',
      commentId: 'c1',
      commentText: 'Nice one',
      organizationId: 'org-1',
      parentPostId: 'p1',
      platform: 'twitter',
      replyText: 'Thanks!',
      userId: 'user-1',
    });

    expect(systemWorkflowRunner.runWorkflow).toHaveBeenCalledWith(
      expect.objectContaining({
        canonicalId: 'author-reply.send-reply',
        inputValues: {
          request: expect.not.objectContaining({
            accessToken: expect.anything(),
          }),
        },
      }),
    );
    expect(prisma.credential.findMany).not.toHaveBeenCalled();
  });

  describe('findActiveResponder', () => {
    it('returns the scalar userId FK', async () => {
      replyBotConfigsService.find.mockResolvedValue([
        {
          id: 'bot-1',
          isActive: true,
          platform: 'twitter',
          type: 'comment_responder',
          userId: 'user-1',
        },
      ]);

      await expect(
        service.findActiveResponder('org-1', 'brand-1'),
      ).resolves.toEqual({ botConfigId: 'bot-1', userId: 'user-1' });
    });

    it('does not fall back to the Document user alias', async () => {
      replyBotConfigsService.find.mockResolvedValue([
        {
          isActive: true,
          platform: 'twitter',
          type: 'comment_responder',
          user: 'user-1',
        },
      ]);

      await expect(
        service.findActiveResponder('org-1', 'brand-1'),
      ).resolves.toBeUndefined();
    });

    const responder = (userId: string, isActive: boolean) => ({
      id: `bot-of-${userId}`,
      isActive,
      platform: 'twitter',
      type: 'comment_responder',
      userId,
    });

    it('returns nobody while the bot is switched off', async () => {
      replyBotConfigsService.find.mockResolvedValue([
        responder('user-1', false),
      ]);

      await expect(
        service.findActiveResponder('org-1', 'brand-1'),
      ).resolves.toBeUndefined();
    });

    it('finds the active bot behind one that is switched off', async () => {
      replyBotConfigsService.find.mockResolvedValue([
        responder('user-1', false),
        responder('user-2', true),
      ]);

      await expect(
        service.findActiveResponder('org-1', 'brand-1'),
      ).resolves.toEqual({ botConfigId: 'bot-of-user-2', userId: 'user-2' });
    });
  });

  describe('YouTube stays inside the Genfeed app', () => {
    const draftParams = (platform: 'twitter' | 'youtube') => ({
      brandId: 'brand-1',
      commentAuthor: 'fan',
      commentId: 'comment-1',
      commentText: 'Great video',
      organizationId: 'org-1',
      platform,
      userId: 'user-1',
    });
    const sendParams = (platform: 'twitter' | 'youtube') => ({
      ...draftParams(platform),
      parentPostId: 'post-1',
      replyText: 'Thanks',
    });

    describe.each(OUTSIDE_CALLERS)('for %s', (_name, context) => {
      it('refuses the YouTube responder', async () => {
        await expect(
          runWithActionOrigin(context, () =>
            service.ensureAuthorResponder({
              brandId: 'brand-1',
              organizationId: 'org-1',
              platform: 'youtube',
              userId: 'user-1',
            }),
          ),
        ).rejects.toBeInstanceOf(YoutubeAppOnlyException);
        expect(replyBotConfigsService.create).not.toHaveBeenCalled();
      });

      it('refuses the YouTube inbox', async () => {
        await expect(
          runWithActionOrigin(context, () =>
            service.getInbox({
              brandId: 'brand-1',
              organizationId: 'org-1',
              platform: 'youtube',
            }),
          ),
        ).rejects.toBeInstanceOf(YoutubeAppOnlyException);
        expect(socialMonitorService.getContentComments).not.toHaveBeenCalled();
      });

      it('refuses to draft a YouTube reply', async () => {
        await expect(
          runWithActionOrigin(context, () =>
            service.draftReply(draftParams('youtube')),
          ),
        ).rejects.toBeInstanceOf(YoutubeAppOnlyException);
        expect(systemWorkflowRunner.runWorkflow).not.toHaveBeenCalled();
      });

      it('refuses to send a YouTube reply', async () => {
        await expect(
          runWithActionOrigin(context, () =>
            service.sendReply(sendParams('youtube')),
          ),
        ).rejects.toBeInstanceOf(YoutubeAppOnlyException);
        expect(systemWorkflowRunner.runWorkflow).not.toHaveBeenCalled();
      });

      it('still drafts a reply on another platform', async () => {
        await runWithActionOrigin(context, () =>
          service.draftReply(draftParams('twitter')),
        );

        expect(systemWorkflowRunner.runWorkflow).toHaveBeenCalled();
      });
    });

    describe.each(IN_APP_CALLERS)('for %s', (_name, context) => {
      it('still drafts a YouTube reply', async () => {
        await runWithActionOrigin(context, () =>
          service.draftReply(draftParams('youtube')),
        );

        expect(systemWorkflowRunner.runWorkflow).toHaveBeenCalled();
      });

      it('still sends a YouTube reply', async () => {
        systemWorkflowRunner.runWorkflow.mockResolvedValue({
          provenance: {
            executionId: 'execution-1',
            workflowId: 'workflow-1',
            workflowLabel: 'Author Reply Loop',
          },
          result: {
            commentId: 'comment-1',
            replyText: 'Thanks',
            success: true,
          },
        });

        await runWithActionOrigin(context, () =>
          service.sendReply(sendParams('youtube')),
        );

        expect(systemWorkflowRunner.runWorkflow).toHaveBeenCalled();
      });
    });
  });
});
