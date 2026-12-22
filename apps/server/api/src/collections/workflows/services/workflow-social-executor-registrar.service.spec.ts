import { runWithActionOrigin } from '@api/action-origin/action-origin.context';
import {
  IN_APP_CALLERS,
  OUTSIDE_CALLERS,
} from '@api/action-origin/youtube-app-only.testing';
import type { WorkflowEngineExecutorHelperService } from '@api/collections/workflows/services/workflow-engine-executor-helper.service';
import {
  formatReportDeliveryError,
  formatSocialReadProviderError,
  WorkflowSocialExecutorRegistrarService,
} from '@api/collections/workflows/services/workflow-social-executor-registrar.service';
import { ActivityKey } from '@genfeedai/contracts';
import {
  createExecutableActionNode,
  type INodeExecutor,
  type NodeExecutor,
  WorkflowEngine,
} from '@genfeedai/workflows/engine';
import { describe, expect, it, vi } from 'vitest';

function createLogger() {
  return {
    debug: vi.fn(),
    error: vi.fn(),
    log: vi.fn(),
    warn: vi.fn(),
  };
}

function createHelper(): WorkflowEngineExecutorHelperService {
  return {
    wrapEngineExecutor:
      (executor: INodeExecutor) =>
      async (...args: Parameters<NodeExecutor>) =>
        (
          await executor.execute({
            context: args[2],
            inputs: args[1],
            node: args[0],
          })
        ).data,
  } as unknown as WorkflowEngineExecutorHelperService;
}

function register(
  overrides: {
    twitterService?: {
      getUserTimelineByUsername?: ReturnType<typeof vi.fn>;
      resolveBrandUserAccessToken?: ReturnType<typeof vi.fn>;
      searchRecentTweets?: ReturnType<typeof vi.fn>;
    };
    activityRecorder?: {
      dispatch?: ReturnType<typeof vi.fn>;
      record?: ReturnType<typeof vi.fn>;
    };
    credentialsService?: {
      findOne?: ReturnType<typeof vi.fn>;
      resolveBrandAccount?: ReturnType<typeof vi.fn>;
    };
    socialInboxService?: {
      findCommentConversationId?: ReturnType<typeof vi.fn>;
      postWorkflowReply?: ReturnType<typeof vi.fn>;
    };
    youtubeSocialAdapter?: {
      createCommentChecker: ReturnType<typeof vi.fn>;
    };
    prisma?: {
      workflowVersion: { findFirst: ReturnType<typeof vi.fn> };
    };
  } = {},
) {
  const engine = new WorkflowEngine();
  new WorkflowSocialExecutorRegistrarService(
    createHelper(),
    createLogger() as never,
    undefined,
    overrides.youtubeSocialAdapter as never,
    overrides.socialInboxService as never,
    overrides.twitterService as never,
    overrides.credentialsService as never,
    overrides.activityRecorder as never,
    overrides.prisma as never,
  ).register(engine);
  return engine;
}

const digestContext = {
  organizationId: 'org-1',
  runId: 'run-1',
  userId: 'user-1',
  workflowId: 'wf-digest',
  workflowVersionId: 'version-1',
};

function executeAction(
  engine: WorkflowEngine,
  actionId: string,
  parameters: Record<string, unknown>,
  inputs: Map<string, unknown> = new Map(),
) {
  return engine.getExecutor('genfeedAction')?.(
    createExecutableActionNode({
      actionId,
      id: actionId,
      parameters,
    }),
    inputs,
    digestContext,
  );
}

describe('formatSocialReadProviderError', () => {
  it('keeps the out-of-credits reason when X also sends quota headers', () => {
    const error = formatSocialReadProviderError({
      code: 402,
      data: { type: 'https://api.x.com/2/problems/credits-depleted' },
      message: 'Payment Required: credits depleted',
      rateLimit: { reset: 1_797_634_919 },
    });

    expect(error.message).toBe(
      'socialRead twitter provider failed: Payment Required: credits depleted',
    );
  });

  it('names twitter and includes reset timing for 429s', () => {
    const error = formatSocialReadProviderError({
      code: 429,
      rateLimitReset: new Date('2026-08-13T08:00:00.000Z'),
    });
    expect(error.message).toBe(
      'socialRead twitter rate limited; reset at 2026-08-13T08:00:00.000Z',
    );
  });

  it('wraps non-rate-limit failures with provider identity', () => {
    expect(
      formatSocialReadProviderError(new Error('upstream 503')).message,
    ).toBe('socialRead twitter provider failed: upstream 503');
  });
});

describe('formatReportDeliveryError', () => {
  it('names the destination and reason', () => {
    expect(
      formatReportDeliveryError('notification', new Error('bus down')).message,
    ).toBe('reportDelivery notification failed: bus down');
  });
});

describe('WorkflowSocialExecutorRegistrarService (#2664)', () => {
  it('registers socialRead and reportDelivery even when providers are missing', () => {
    const engine = register();
    expect(engine.getRegisteredActionIds()).toEqual(
      expect.arrayContaining(['socialRead', 'reportDelivery']),
    );
  });

  it('fails closed when TwitterService is not wired', async () => {
    const engine = register();
    await expect(
      executeAction(engine, 'socialRead', {
        mode: 'timeline',
        username: 'genfeed',
      }),
    ).rejects.toThrow(/provider not configured/i);
  });

  it('maps a timeline fetch onto the structured socialRead output', async () => {
    const getUserTimelineByUsername = vi.fn().mockResolvedValue([
      {
        authorName: 'Genfeed',
        authorUsername: 'genfeed',
        createdAt: new Date('2026-08-12T07:00:00.000Z'),
        id: '1',
        metrics: { comments: 1, likes: 4, shares: 2 },
        text: 'morning update',
      },
    ]);
    const engine = register({
      twitterService: {
        getUserTimelineByUsername,
        resolveBrandUserAccessToken: vi.fn().mockResolvedValue(null),
        searchRecentTweets: vi.fn(),
      },
    });

    const result = await executeAction(engine, 'socialRead', {
      mode: 'timeline',
      username: 'genfeed',
    });

    expect(getUserTimelineByUsername).toHaveBeenCalledWith(
      'genfeed',
      expect.objectContaining({ maxResults: 20 }),
    );
    expect(result).toEqual(
      expect.objectContaining({
        count: 1,
        mode: 'timeline',
        platform: 'twitter',
      }),
    );
    const posts = JSON.parse((result as { posts: string }).posts) as Array<
      Record<string, unknown>
    >;
    expect(posts[0]).toEqual(
      expect.objectContaining({
        authorUsername: 'genfeed',
        likes: 4,
        text: 'morning update',
      }),
    );
  });

  it('surfaces twitter rate limits with provider identity and reset time', async () => {
    const engine = register({
      twitterService: {
        getUserTimelineByUsername: vi.fn().mockRejectedValue({
          code: 429,
          rateLimitReset: new Date('2026-08-13T08:00:00.000Z'),
        }),
        resolveBrandUserAccessToken: vi.fn(),
        searchRecentTweets: vi.fn(),
      },
    });

    await expect(
      executeAction(engine, 'socialRead', {
        mode: 'timeline',
        username: 'genfeed',
      }),
    ).rejects.toThrow(
      'socialRead twitter rate limited; reset at 2026-08-13T08:00:00.000Z',
    );
  });

  it('delivers an in-app report and records destination', async () => {
    const record = vi.fn().mockResolvedValue({ id: 'activity-1' });
    const engine = register({
      activityRecorder: { dispatch: vi.fn(), record },
    });

    const result = await executeAction(
      engine,
      'reportDelivery',
      { channel: 'notification', subject: 'Morning X digest' },
      new Map([['content', 'Morning digest body']]),
    );

    expect(record).toHaveBeenCalledWith(
      expect.objectContaining({
        data: { body: 'Morning digest body' },
        key: ActivityKey.WORKFLOW_REPORT_DELIVERED,
        organizationId: 'org-1',
        userId: 'user-1',
        value: 'Morning X digest',
      }),
    );
    expect(result).toEqual(
      expect.objectContaining({
        delivered: true,
        destination: 'notification',
      }),
    );
  });

  it('fails closed when notification delivery throws, naming the destination', async () => {
    const engine = register({
      activityRecorder: {
        dispatch: vi.fn(),
        record: vi.fn().mockRejectedValue(new Error('bus down')),
      },
    });

    await expect(
      executeAction(
        engine,
        'reportDelivery',
        { channel: 'notification' },
        new Map([['content', 'Digest']]),
      ),
    ).rejects.toThrow('reportDelivery notification failed: bus down');
  });
});

describe('WorkflowSocialExecutorRegistrarService workflow comment replies', () => {
  function executeReply(
    engine: WorkflowEngine,
    parameters: Record<string, unknown>,
  ) {
    return engine.getExecutor('genfeedAction')?.(
      createExecutableActionNode({
        actionId: 'postReply',
        id: 'reply-node',
        parameters,
      }),
      new Map(),
      { ...digestContext, executionId: 'execution-1' },
    );
  }

  function createReplyHarness(createdOrigin: string | null) {
    const socialInboxService = {
      findCommentConversationId: vi.fn().mockResolvedValue('conversation-1'),
      postWorkflowReply: vi.fn().mockResolvedValue({
        message: {
          externalMessageId: 'reply-1',
          id: 'message-1',
          sourceUrl: 'https://youtube.com/watch?v=video-1',
        },
        status: 'sent',
      }),
    };
    const prisma = {
      workflowVersion: {
        findFirst: vi
          .fn()
          .mockResolvedValue(createdOrigin === null ? null : { createdOrigin }),
      },
    };
    const engine = register({ prisma, socialInboxService });
    return { engine, prisma, socialInboxService };
  }

  it.each([
    ['ui', true],
    ['mcp', false],
    ['agent', false],
    [null, false],
  ])(
    'treats a YouTube reply from a version saved via %s as member consent: %s',
    async (createdOrigin, hasMemberConsent) => {
      const { engine, prisma, socialInboxService } =
        createReplyHarness(createdOrigin);

      await executeReply(engine, {
        brandId: 'brand-1',
        conversationId: 'conversation-1',
        platform: 'youtube',
        postId: 'comment-1',
        text: 'Guide: https://genfeed.ai/gtm',
      });

      expect(prisma.workflowVersion.findFirst).toHaveBeenCalledWith({
        select: { createdOrigin: true },
        where: {
          id: 'version-1',
          organizationId: 'org-1',
          workflowId: 'wf-digest',
        },
      });
      expect(socialInboxService.postWorkflowReply).toHaveBeenCalledWith(
        expect.objectContaining({ organizationId: 'org-1' }),
        'conversation-1',
        expect.objectContaining({
          hasMemberConsent,
          isAutoSendEnabled: true,
        }),
      );
    },
  );

  it('does not look up consent outside YouTube', async () => {
    const { engine, prisma, socialInboxService } = createReplyHarness('mcp');

    await executeReply(engine, {
      brandId: 'brand-1',
      conversationId: 'conversation-1',
      platform: 'instagram',
      postId: 'comment-1',
      text: 'Guide',
    });

    expect(prisma.workflowVersion.findFirst).not.toHaveBeenCalled();
    expect(socialInboxService.postWorkflowReply).toHaveBeenCalledWith(
      expect.anything(),
      'conversation-1',
      expect.objectContaining({ hasMemberConsent: false }),
    );
  });

  it('passes Auto-send off through to the inbox', async () => {
    const { engine, socialInboxService } = createReplyHarness('ui');

    await executeReply(engine, {
      brandId: 'brand-1',
      conversationId: 'conversation-1',
      isAutoSendEnabled: false,
      platform: 'youtube',
      postId: 'comment-1',
      text: 'Guide',
    });

    expect(socialInboxService.postWorkflowReply).toHaveBeenCalledWith(
      expect.anything(),
      'conversation-1',
      expect.objectContaining({ isAutoSendEnabled: false }),
    );
  });

  it('answers a polled YouTube comment through the inbox conversation it was filed in', async () => {
    const { engine, socialInboxService } = createReplyHarness('ui');

    const result = await executeReply(engine, {
      brandId: 'brand-1',
      platform: 'youtube',
      postId: 'comment-1',
      text: 'Guide',
    });

    expect(socialInboxService.findCommentConversationId).toHaveBeenCalledWith(
      { brandId: 'brand-1', organizationId: 'org-1', userId: 'user-1' },
      'youtube',
      'comment-1',
    );
    expect(socialInboxService.postWorkflowReply).toHaveBeenCalledWith(
      expect.anything(),
      'conversation-1',
      expect.anything(),
    );
    expect(result).toMatchObject({ replyId: 'reply-1', status: 'sent' });
  });

  it('skips a polled YouTube comment the inbox has not filed yet', async () => {
    const { engine, socialInboxService } = createReplyHarness('ui');
    socialInboxService.findCommentConversationId.mockResolvedValueOnce(null);

    const result = await executeReply(engine, {
      brandId: 'brand-1',
      platform: 'youtube',
      postId: 'comment-1',
      text: 'Guide',
    });

    expect(socialInboxService.postWorkflowReply).not.toHaveBeenCalled();
    expect(result).toMatchObject({
      reason: 'comment_not_in_inbox',
      status: 'skipped',
    });
  });
});

describe('WorkflowSocialExecutorRegistrarService YouTube comment trigger', () => {
  const checkComments = async () => {
    const engine = register({
      youtubeSocialAdapter: {
        createCommentChecker: vi.fn(() => async () => ({
          commentId: 'comment-1',
          platform: 'youtube',
          text: 'private comment',
        })),
      },
    });
    return engine.getExecutor('commentTrigger')?.(
      {
        config: { platform: 'youtube' },
        id: 'trigger',
        inputs: [],
        label: 'New comment',
        type: 'commentTrigger',
      },
      new Map(),
      digestContext,
    );
  };

  it.each(OUTSIDE_CALLERS)(
    'refuses to read comments for %s',
    async (_name, context) => {
      await expect(
        runWithActionOrigin(context, checkComments),
      ).rejects.toMatchObject({ status: 403 });
    },
  );

  it.each(IN_APP_CALLERS)('reads comments for %s', async (_name, context) => {
    await expect(
      runWithActionOrigin(context, checkComments),
    ).resolves.toMatchObject({ commentId: 'comment-1' });
  });
});
