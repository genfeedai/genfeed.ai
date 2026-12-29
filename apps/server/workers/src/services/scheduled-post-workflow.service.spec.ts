import { bindLearningPublicationV1 } from '@api/collections/content-learning/services/learning-artifact-binding.helper';
import {
  SCHEDULED_POST_ACTION_IDS,
  type ScheduledPostWorkflowInput,
} from '@api/collections/posts/services/scheduled-post-workflow-definition';
import type { SystemWorkflowTerminalFailureHandler } from '@api/collections/workflows/system-workflow-runner.service';
import { PUBLISH_DESTINATION_DISCONNECTED_MESSAGE } from '@api/publish-approvals/publish-destination-disconnected.constants';
import {
  BRAND_POLICY_CHECK_UNAVAILABLE_MESSAGE,
  BRAND_POLICY_TEXT_TOO_LONG_DETAIL,
} from '@api/services/brand-publish-policy/brand-policy-check.constants';
import { BrandedPublishHoldException } from '@api/services/branded-text-generation/branded-publish-hold.service';
import {
  PublishApprovalStatus,
  TargetExecutionState,
} from '@genfeedai/contracts';
import { PostRepeatSchedulerService } from '@workers/services/post-repeat-scheduler.service';
import { ScheduledPostWorkflowService } from '@workers/services/scheduled-post-workflow.service';

vi.mock(
  '@api/collections/content-learning/services/learning-artifact-binding.helper',
  () => ({ bindLearningPublicationV1: vi.fn() }),
);
const bindLearningPublication = vi.mocked(bindLearningPublicationV1);

type RegisteredActionRequest = {
  input: Record<string, unknown>;
  provenance?: { executionId: string };
};

type RegisteredAction = (request: RegisteredActionRequest) => Promise<unknown>;

function createHarness() {
  const registeredActions = new Map<string, RegisteredAction>();
  const activitiesService = {
    dispatch: vi.fn().mockResolvedValue(undefined),
    record: vi.fn().mockResolvedValue(undefined),
    findOne: vi.fn().mockResolvedValue(null),
  };
  const deliveryService = {
    failTerminalValidation: vi
      .fn()
      .mockResolvedValue({ platform: '', success: false }),
    persistRecordedAcceptedPublish: vi.fn().mockResolvedValue(null),
  };
  const discoveryService = {
    findEligiblePost: vi.fn().mockResolvedValue(null),
    findPost: vi.fn().mockResolvedValue({
      brandId: 'brand-1',
      credentialId: 'credential-1',
      description: '<p>Studio &amp; day</p><p>Second line</p>',
      id: 'post-1',
      organizationId: 'org-1',
      userId: 'user-1',
    }),
  };
  const emailMediaUrls = {
    previewUrl: vi.fn().mockReturnValue(null),
  };
  const executionGuard = {
    assertAgentPublishingScope: vi.fn().mockResolvedValue(undefined),
    assertPublishVersionPin: vi.fn().mockResolvedValue(undefined),
  };
  const publishApprovalsService = {
    claimForExecution: vi.fn().mockResolvedValue({
      executionStartedAt: '2026-10-03T10:00:00.000Z',
      isAlreadyPublished: false,
    }),
    completeExecution: vi.fn().mockResolvedValue(undefined),
  };
  const postFailureService = {
    keepScheduled: vi.fn().mockResolvedValue(true),
    notifyPublishUnverified: vi.fn().mockResolvedValue(undefined),
  };
  const prisma = {
    credential: {
      findFirst: vi.fn().mockResolvedValue({
        externalHandle: 'genfeedai',
        username: null,
      }),
    },
    brand: {
      findFirst: vi.fn().mockResolvedValue({ label: 'Shayla' }),
    },
    organization: {
      findFirst: vi.fn().mockResolvedValue({ label: 'Genfeed' }),
    },
    ingredient: {
      findFirst: vi.fn().mockResolvedValue(null),
      findMany: vi.fn().mockResolvedValue([]),
    },
    post: { updateMany: vi.fn().mockResolvedValue({ count: 1 }) },
    postIngredient: { findMany: vi.fn().mockResolvedValue([]) },
    postProviderPublishReceipt: {
      findFirst: vi.fn().mockResolvedValue(null),
    },
    postPublishFinalization: {
      findUnique: vi.fn().mockResolvedValue(null),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
    },
  };
  const repeatScheduler = {
    materializeRecurrence: vi.fn().mockResolvedValue(undefined),
    scheduleNextRepeat: vi.fn().mockResolvedValue(undefined),
  };
  const terminalFailures = new Map<
    string,
    SystemWorkflowTerminalFailureHandler
  >();
  const runner = {
    registerAction: vi.fn((actionId: string, action: RegisteredAction) => {
      registeredActions.set(actionId, action);
    }),
    terminalFailures: {
      register: vi.fn(
        (canonicalId: string, handler: SystemWorkflowTerminalFailureHandler) =>
          terminalFailures.set(canonicalId, handler),
      ),
    },
    registerWorkflow: vi.fn(),
  };
  const logger = { warn: vi.fn(), error: vi.fn() };
  const service = new ScheduledPostWorkflowService(
    activitiesService as never,
    deliveryService as never,
    discoveryService as never,
    emailMediaUrls as never,
    executionGuard as never,
    logger as never,
    postFailureService as never,
    publishApprovalsService as never,
    prisma as never,
    repeatScheduler as never,
    runner as never,
  );
  service.onModuleInit();

  return {
    activitiesService,
    deliveryService,
    discoveryService,
    emailMediaUrls,
    logger,
    postFailureService,
    prisma,
    publishApprovalsService,
    registeredActions,
    repeatScheduler,
    service,
    terminalFailures,
  };
}

async function finalize(
  registeredActions: Map<string, RegisteredAction>,
  executionState: TargetExecutionState,
  deliveryOverrides: Record<string, unknown> = {},
) {
  const action = registeredActions.get(SCHEDULED_POST_ACTION_IDS.FINALIZE);
  if (!action) {
    throw new Error('Scheduled post finalize action was not registered');
  }
  const request: ScheduledPostWorkflowInput = {
    approvalId: 'approval-1',
    operationId: 'operation-1',
    organizationId: 'org-1',
    postId: 'post-1',
    source: 'tiktok_app',
    userId: 'user-1',
    versionPinId: 'pin-1',
  };

  return action({
    input: {
      claim: {
        executionStartedAt: '2026-08-31T10:00:00.000Z',
        isAlreadyPublished: false,
        publishedResult: {},
      },
      delivery: {
        executionState,
        externalId: 'tiktok-upload-1',
        platform: 'tiktok',
        success: true,
        url: '',
        ...deliveryOverrides,
      },
      request,
    },
  });
}

describe('ScheduledPostWorkflowService', () => {
  afterEach(() => {
    vi.clearAllMocks();
  });

  it('does not announce or repeat a successful TikTok app handoff that is still publishing', async () => {
    const harness = createHarness();

    await finalize(harness.registeredActions, TargetExecutionState.PUBLISHING);

    expect(
      harness.publishApprovalsService.completeExecution,
    ).toHaveBeenCalledWith(
      expect.objectContaining({
        approvalId: 'approval-1',
        isSuccessful: true,
      }),
    );
    expect(harness.activitiesService.record).not.toHaveBeenCalled();
    expect(harness.repeatScheduler.scheduleNextRepeat).not.toHaveBeenCalled();
  });

  it('announces and repeats a successful public publish', async () => {
    const harness = createHarness();

    await finalize(harness.registeredActions, TargetExecutionState.PUBLISHED);

    expect(harness.activitiesService.record).toHaveBeenCalledOnce();
    expect(harness.repeatScheduler.scheduleNextRepeat).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'post-1' }),
      'ScheduledPostWorkflowService.finalize',
      { rethrowFailures: true },
    );
  });

  it('sends the operator one card per confirmed publish, naming the account', async () => {
    const harness = createHarness();

    await finalize(harness.registeredActions, TargetExecutionState.PUBLISHED, {
      platform: 'instagram',
      url: 'https://www.instagram.com/p/abc/',
    });

    expect(harness.activitiesService.dispatch).toHaveBeenCalledOnce();
    const [input] = harness.activitiesService.dispatch.mock.calls[0] ?? [];
    expect(input).toMatchObject({
      deduplicationKey: 'message.post-published/post-1',
      organizationId: 'org-1',
      topic: 'operator.alerts',
    });
    expect(input.messages).toEqual([
      {
        destination: null,
        message: {
          action: 'post_published',
          payload: {
            accountHandle: '@genfeedai',
            brandLabel: 'Shayla',
            caption: 'Studio & day\n\nSecond line',
            organizationLabel: 'Genfeed',
            platform: 'instagram',
            postId: 'post-1',
            url: 'https://www.instagram.com/p/abc/',
          },
          type: 'discord',
        },
      },
    ]);
  });

  describe('operator card picture', () => {
    const PREVIEW = 'https://api.genfeed.ai/v1/email-media/token';

    async function publishedPayload(harness: ReturnType<typeof createHarness>) {
      await finalize(
        harness.registeredActions,
        TargetExecutionState.PUBLISHED,
        {
          platform: 'instagram',
          url: 'https://www.instagram.com/p/abc/',
        },
      );
      const [input] = harness.activitiesService.dispatch.mock.calls[0] ?? [];
      return input.messages[0].message.payload;
    }

    it('shows the first attached media, a video by its cover', async () => {
      const harness = createHarness();
      const ingredient = { category: 'VIDEO', id: 'vid-1' };
      harness.prisma.postIngredient.findMany.mockResolvedValue([
        { ingredientId: 'vid-0' },
        { ingredientId: 'vid-1' },
      ]);
      // The first link is deleted or audio, so only the second comes back.
      harness.prisma.ingredient.findMany.mockResolvedValue([ingredient]);
      harness.emailMediaUrls.previewUrl.mockReturnValue(PREVIEW);

      const payload = await publishedPayload(harness);

      expect(payload.imageUrl).toBe(PREVIEW);
      expect(harness.emailMediaUrls.previewUrl).toHaveBeenCalledWith(
        ingredient,
        'org-1',
      );
    });

    it('falls back to the post entity media when no gallery is linked', async () => {
      const harness = createHarness();
      harness.discoveryService.findPost.mockResolvedValue({
        brandId: 'brand-1',
        credentialId: 'credential-1',
        description: 'Hello',
        entityIngredientId: 'img-9',
        id: 'post-1',
        organizationId: 'org-1',
        userId: 'user-1',
      });
      harness.prisma.ingredient.findFirst.mockResolvedValue({
        category: 'IMAGE',
        id: 'img-9',
      });
      harness.emailMediaUrls.previewUrl.mockReturnValue(PREVIEW);

      const payload = await publishedPayload(harness);

      expect(payload.imageUrl).toBe(PREVIEW);
      expect(harness.prisma.ingredient.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            id: 'img-9',
            organizationId: 'org-1',
          }),
        }),
      );
    });

    it('sends a text post without a picture', async () => {
      const harness = createHarness();

      const payload = await publishedPayload(harness);

      expect(payload.imageUrl).toBeUndefined();
      expect(harness.emailMediaUrls.previewUrl).not.toHaveBeenCalled();
    });

    it('still sends the card when the media lookup fails', async () => {
      const harness = createHarness();
      harness.prisma.postIngredient.findMany.mockRejectedValue(
        new Error('db down'),
      );

      const payload = await publishedPayload(harness);

      expect(payload.imageUrl).toBeUndefined();
      expect(payload.platform).toBe('instagram');
      expect(harness.logger.warn).toHaveBeenCalled();
    });
  });

  it('still repeats the post when the operator card cannot be recorded', async () => {
    const harness = createHarness();
    harness.activitiesService.dispatch.mockRejectedValue(new Error('db down'));

    await finalize(harness.registeredActions, TargetExecutionState.PUBLISHED);

    expect(harness.logger.error).toHaveBeenCalled();
    expect(harness.repeatScheduler.scheduleNextRepeat).toHaveBeenCalled();
  });

  it('sends no operator card while a TikTok handoff is still publishing or for a provider draft', async () => {
    const harness = createHarness();

    await finalize(harness.registeredActions, TargetExecutionState.PUBLISHING);
    await finalize(harness.registeredActions, TargetExecutionState.PUBLISHED, {
      isProviderDraft: true,
    });

    expect(harness.activitiesService.dispatch).not.toHaveBeenCalled();
  });

  it('does not announce or repeat a published provider draft', async () => {
    const harness = createHarness();

    await finalize(harness.registeredActions, TargetExecutionState.PUBLISHED, {
      isProviderDraft: true,
    });

    expect(harness.activitiesService.record).not.toHaveBeenCalled();
    expect(harness.repeatScheduler.scheduleNextRepeat).not.toHaveBeenCalled();
  });

  it('completes a persisted finalization stage by stage', async () => {
    const harness = createHarness();
    harness.prisma.postPublishFinalization.findUnique.mockResolvedValue({
      activityCompletedAt: null,
      completedAt: null,
      id: 'finalization-1',
      recurrenceCompletedAt: null,
      result: {
        executionState: TargetExecutionState.PUBLISHED,
        externalId: 'tiktok-post-1',
        isProviderDraft: false,
        platform: 'tiktok',
        success: true,
        url: 'https://tiktok.example/post-1',
      },
      source: 'CronTiktokStatusService.applyStatusTransition',
    });

    await expect(
      harness.service.processPendingPublishedFinalization({
        brandId: 'brand-1',
        id: 'post-1',
        organizationId: 'org-1',
        userId: 'user-1',
      } as never),
    ).resolves.toBe(true);

    expect(harness.activitiesService.record).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'post-published:post-1' }),
    );
    expect(harness.repeatScheduler.scheduleNextRepeat).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'post-1' }),
      'CronTiktokStatusService.applyStatusTransition',
      { rethrowFailures: true },
    );
    expect(
      harness.prisma.postPublishFinalization.updateMany,
    ).toHaveBeenCalledTimes(3);
  });

  it.each([false, true])(
    'reuses the repeat after finalization acknowledgement failed (successor published: %s)',
    async (successorPublished) => {
      const harness = createHarness();
      const post = {
        id: 'post-1',
        organizationId: 'org-1',
        userId: 'user-1',
        brandId: 'brand-1',
        credentialId: 'credential-1',
        platform: 'tiktok',
        isRepeat: true,
        repeatFrequency: 'daily',
        repeatInterval: 1,
        repeatCount: 0,
        maxRepeats: 5,
        scheduledDate: new Date('2026-09-01T10:00:00.000Z'),
        timezone: 'UTC',
      };
      const occurrences: Array<Record<string, unknown>> = [];
      const posts = {
        findOne: vi.fn(
          async (where: Record<string, unknown>) =>
            occurrences.find((row) => {
              const key = where.targetIdempotencyKey;
              return typeof key === 'string'
                ? row.targetIdempotencyKey === key
                : typeof key === 'object' &&
                    key !== null &&
                    'startsWith' in key &&
                    String(row.targetIdempotencyKey).startsWith(
                      String(key.startsWith),
                    );
            }) ?? null,
        ),
        create: vi.fn(async (data: Record<string, unknown>) => {
          const created = { ...data, id: `repeat-${occurrences.length + 1}` };
          occurrences.push(created);
          return created;
        }),
        patch: vi.fn(async (_id: string, data: { repeatCount: number }) => {
          post.repeatCount = data.repeatCount;
        }),
      };
      const scheduler = new PostRepeatSchedulerService(
        { log: vi.fn(), warn: vi.fn(), error: vi.fn() } as never,
        posts as never,
        {
          createForCurrentPost: vi
            .fn()
            .mockResolvedValue({ id: 'repeat-approval' }),
          readApproverId: vi.fn().mockResolvedValue(null),
        } as never,
        {} as never,
        { shouldMaterialize: vi.fn().mockResolvedValue(false) } as never,
      );
      harness.repeatScheduler.scheduleNextRepeat.mockImplementation(
        (
          ...args: Parameters<PostRepeatSchedulerService['scheduleNextRepeat']>
        ) => scheduler.scheduleNextRepeat(...args),
      );
      harness.prisma.postPublishFinalization.findUnique.mockResolvedValue({
        activityCompletedAt: new Date(),
        completedAt: null,
        id: 'finalization-1',
        recurrenceCompletedAt: null,
        result: {
          executionState: TargetExecutionState.PUBLISHED,
          success: true,
          platform: 'tiktok',
        },
        source: 'TikTok finalization',
      });
      harness.prisma.postPublishFinalization.updateMany.mockRejectedValueOnce(
        new Error('acknowledgement unavailable'),
      );

      await expect(
        harness.service.processPendingPublishedFinalization({
          ...post,
        } as never),
      ).rejects.toThrow('acknowledgement unavailable');
      expect(post.repeatCount).toBe(1);
      const [occurrence] = occurrences;
      if (!occurrence) {
        throw new Error('The first finalization did not create a repeat.');
      }
      if (successorPublished) {
        occurrence.repeatCount = 2;
        occurrence.targetExecutionState = TargetExecutionState.PUBLISHED;
      }
      await expect(
        harness.service.processPendingPublishedFinalization({
          ...post,
        } as never),
      ).resolves.toBe(true);

      expect(posts.create).toHaveBeenCalledOnce();
      expect(post.repeatCount).toBe(1);
      expect(occurrence).toEqual(
        expect.objectContaining({
          scheduledDate: new Date('2026-09-02T10:00:00.000Z'),
          repeatCount: successorPublished ? 2 : 1,
        }),
      );
    },
  );

  it('records retry metadata without repeating a completed activity stage', async () => {
    const harness = createHarness();
    harness.prisma.postPublishFinalization.findUnique.mockResolvedValue({
      activityCompletedAt: new Date('2026-09-04T12:00:00.000Z'),
      completedAt: null,
      id: 'finalization-1',
      recurrenceCompletedAt: null,
      result: {
        executionState: TargetExecutionState.PUBLISHED,
        externalId: 'tiktok-post-1',
        isProviderDraft: false,
        platform: 'tiktok',
        success: true,
        url: 'https://tiktok.example/post-1',
      },
      source: 'CronTiktokStatusService.applyStatusTransition',
    });
    harness.repeatScheduler.scheduleNextRepeat.mockRejectedValueOnce(
      new Error('repeat unavailable'),
    );

    await expect(
      harness.service.processPendingPublishedFinalization({
        id: 'post-1',
        organizationId: 'org-1',
      } as never),
    ).rejects.toThrow('repeat unavailable');

    expect(harness.activitiesService.record).not.toHaveBeenCalled();
    expect(
      harness.prisma.postPublishFinalization.updateMany,
    ).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ attempts: { increment: 1 } }),
      }),
    );
  });
});

describe('learning publication binding after approval completion', () => {
  afterEach(() => {
    vi.clearAllMocks();
  });
  it('binds after the approval completes as published', async () => {
    const harness = createHarness();
    await finalize(harness.registeredActions, TargetExecutionState.PUBLISHED);
    expect(bindLearningPublication).toHaveBeenCalledExactlyOnceWith(
      harness.prisma,
      'org-1',
      'post-1',
    );
    expect(bindLearningPublication.mock.invocationCallOrder[0]).toBeGreaterThan(
      harness.publishApprovalsService.completeExecution.mock
        .invocationCallOrder[0],
    );
  });
  it('does not bind a failed delivery', async () => {
    const harness = createHarness();
    await finalize(harness.registeredActions, TargetExecutionState.FAILED, {
      success: false,
      error: 'provider failed',
    });
    expect(bindLearningPublication).not.toHaveBeenCalled();
  });
  it('keeps finalizing when learning binding rejects', async () => {
    const harness = createHarness();
    bindLearningPublication.mockRejectedValueOnce(new Error('learning down'));
    await finalize(harness.registeredActions, TargetExecutionState.PUBLISHED);
    expect(harness.logger.warn).toHaveBeenCalledWith(
      'Learning publication binding skipped',
      expect.objectContaining({ postId: 'post-1' }),
    );
    expect(harness.activitiesService.record).toHaveBeenCalledOnce();
  });
});

describe('immutable outbox selection', () => {
  it('treats an already-completed outbox as present without legacy side effects', async () => {
    const h = createHarness();
    h.prisma.postPublishFinalization.findUnique.mockResolvedValue({
      id: 'final-1',
      completedAt: new Date(),
    });
    await finalize(h.registeredActions, TargetExecutionState.PUBLISHED);
    expect(h.publishApprovalsService.completeExecution).toHaveBeenCalledOnce();
    expect(h.prisma.postPublishFinalization.findUnique).toHaveBeenCalledWith({
      where: {
        organizationId_postId: { organizationId: 'org-1', postId: 'post-1' },
      },
      select: { id: true },
    });
    expect(h.activitiesService.record).not.toHaveBeenCalled();
    expect(h.repeatScheduler.scheduleNextRepeat).not.toHaveBeenCalled();
  });
});

describe('failure compensation', () => {
  const request: ScheduledPostWorkflowInput = {
    approvalId: 'approval-1',
    operationId: 'operation-1',
    organizationId: 'org-1',
    postId: 'post-1',
    source: 'scheduled_sweep',
    userId: 'user-1',
    versionPinId: 'pin-1',
  };

  function fail(
    registeredActions: Map<string, RegisteredAction>,
    workflowError = 'Nodes failed: claim-publish: Publish failed',
  ) {
    const action = registeredActions.get(SCHEDULED_POST_ACTION_IDS.FAIL);
    if (!action) {
      throw new Error('Scheduled post fail action was not registered');
    }
    return action({ input: { request, workflowError } });
  }

  function eligiblePost(approval: {
    id: string;
    operationId?: string;
    status: string;
  }) {
    return {
      id: 'post-1',
      organizationId: 'org-1',
      publishApproval: { operationId: 'operation-1', ...approval },
      targetExecutionState: TargetExecutionState.PUBLISHING,
    };
  }

  it('fails the post when the failed run still owns its approval', async () => {
    const h = createHarness();
    const post = eligiblePost({
      id: 'approval-1',
      status: PublishApprovalStatus.EXECUTING,
    });
    h.discoveryService.findEligiblePost.mockResolvedValue(post);

    await fail(h.registeredActions);

    expect(h.deliveryService.failTerminalValidation).toHaveBeenCalledWith(
      post,
      expect.any(Error),
    );
  });

  it.each([
    {
      name: 'the reason without the internal step name',
      stored:
        'This post is held because the brand Policy check is unavailable.',
      workflowError:
        'Nodes failed: claim-publish: This post is held because the brand Policy check is unavailable.',
    },
    {
      name: 'a plain message in place of database client text',
      stored: 'Scheduled publish workflow failed before finalization.',
      workflowError:
        'Nodes failed: claim-publish: Invalid `prisma.post.findFirst()` invocation',
    },
  ])('stores $name', async ({ stored, workflowError }) => {
    const h = createHarness();
    h.discoveryService.findEligiblePost.mockResolvedValue(
      eligiblePost({
        id: 'approval-1',
        status: PublishApprovalStatus.EXECUTING,
      }),
    );

    await fail(h.registeredActions, workflowError);

    const [, error] = h.deliveryService.failTerminalValidation.mock.calls[0];
    expect(error.message).toBe(stored);
  });

  it.each([
    {
      detail: 'The Policy judge could not check this.',
      isKept: true,
      name: 'keeps a post scheduled when its Policy check could not run',
    },
    {
      detail: BRAND_POLICY_TEXT_TOO_LONG_DETAIL,
      isKept: false,
      name: 'fails a draft the Policy check can never read',
    },
  ])('$name', async ({ detail, isKept }) => {
    const h = createHarness();
    h.discoveryService.findEligiblePost.mockResolvedValue({
      ...eligiblePost({
        id: 'approval-1',
        status: PublishApprovalStatus.QUEUED,
      }),
      scheduledDate: new Date(Date.now() - 60_000),
      targetExecutionState: TargetExecutionState.SCHEDULED,
    });
    const { message } = new BrandedPublishHoldException({
      brandId: 'brand-1',
      reason: 'policy_violation',
      violations: [{ detail, rule: 'policy_judge_unavailable' }],
    });

    const result = await fail(
      h.registeredActions,
      `Nodes failed: claim-publish: ${message}`,
    );

    expect(h.postFailureService.keepScheduled).toHaveBeenCalledTimes(
      isKept ? 1 : 0,
    );
    expect(h.deliveryService.failTerminalValidation).toHaveBeenCalledTimes(
      isKept ? 0 : 1,
    );
    if (isKept)
      expect(result).toMatchObject({
        executionState: TargetExecutionState.SCHEDULED,
        success: false,
      });
  });

  it('leaves a held post alone when another approval owns it', async () => {
    const h = createHarness();
    h.discoveryService.findEligiblePost.mockResolvedValue(
      eligiblePost({
        id: 'approval-2',
        status: PublishApprovalStatus.APPROVED,
      }),
    );

    await fail(
      h.registeredActions,
      `Nodes failed: claim-publish: ${BRAND_POLICY_CHECK_UNAVAILABLE_MESSAGE}`,
    );

    expect(h.postFailureService.keepScheduled).not.toHaveBeenCalled();
    expect(h.deliveryService.failTerminalValidation).not.toHaveBeenCalled();
  });

  it('fails the owned post from the last resort when the failure graph also failed (#6655)', async () => {
    const h = createHarness();
    const post = eligiblePost({
      id: 'approval-1',
      status: PublishApprovalStatus.EXECUTING,
    });
    h.discoveryService.findEligiblePost.mockResolvedValue(post);

    await h.terminalFailures.get('scheduled-post.publish')?.({
      inputValues: { request },
      organizationId: 'org-1',
      workflowError: 'Action contract input validation failed',
    });

    expect(h.deliveryService.failTerminalValidation).toHaveBeenCalledWith(
      post,
      new Error('Action contract input validation failed'),
    );
    await expect(
      h.terminalFailures.get('scheduled-post.publish')?.({
        inputValues: { request },
        organizationId: 'org-2',
        workflowError: 'failed',
      }),
    ).rejects.toThrow('does not belong to its tenant');
  });

  it('leaves the post alone when Publish Now superseded the failed run', async () => {
    const h = createHarness();
    h.discoveryService.findEligiblePost.mockResolvedValue(
      eligiblePost({
        id: 'approval-2',
        status: PublishApprovalStatus.PUBLISHED,
      }),
    );

    const result = await fail(h.registeredActions);

    expect(result).toEqual({ reason: 'not_eligible', skipped: true });
    expect(h.deliveryService.failTerminalValidation).not.toHaveBeenCalled();
  });

  it('tells the owner to reconnect when the refused claim cleared the approval of a disconnected account', async () => {
    const h = createHarness();
    const post = {
      ...eligiblePost({ id: 'approval-1', status: 'unused' }),
      publishApproval: null,
      targetExecutionState: TargetExecutionState.SCHEDULED,
    };
    h.discoveryService.findEligiblePost.mockResolvedValue(post);

    await fail(
      h.registeredActions,
      `Nodes failed: claim-publish: ${PUBLISH_DESTINATION_DISCONNECTED_MESSAGE}`,
    );

    expect(h.deliveryService.failTerminalValidation).toHaveBeenCalledWith(
      post,
      new Error(PUBLISH_DESTINATION_DISCONNECTED_MESSAGE),
    );
  });

  it.each([
    {
      approval: null,
      name: 'its approval was cleared for another reason',
      workflowError:
        'Nodes failed: claim-publish: Publish approval is not queued.',
    },
    {
      approval: { id: 'approval-2', status: PublishApprovalStatus.APPROVED },
      name: 'a newer approval replaced the one of a disconnected account',
      workflowError: `Nodes failed: claim-publish: ${PUBLISH_DESTINATION_DISCONNECTED_MESSAGE}`,
    },
  ])(
    'leaves the post alone when $name',
    async ({ approval, workflowError }) => {
      const h = createHarness();
      h.discoveryService.findEligiblePost.mockResolvedValue({
        ...eligiblePost({ id: 'approval-1', status: 'unused' }),
        publishApproval: approval,
      });

      const result = await fail(h.registeredActions, workflowError);

      expect(result).toEqual({ reason: 'not_eligible', skipped: true });
      expect(h.deliveryService.failTerminalValidation).not.toHaveBeenCalled();
    },
  );

  it('leaves the post alone when its approval was given again since', async () => {
    const h = createHarness();
    h.discoveryService.findEligiblePost.mockResolvedValue(
      eligiblePost({
        id: 'approval-1',
        operationId: 'operation-2',
        status: PublishApprovalStatus.APPROVED,
      }),
    );

    const result = await fail(h.registeredActions);

    expect(result).toEqual({ reason: 'not_eligible', skipped: true });
    expect(h.deliveryService.failTerminalValidation).not.toHaveBeenCalled();
  });

  it('leaves the post alone when its approval already published', async () => {
    const h = createHarness();
    h.discoveryService.findEligiblePost.mockResolvedValue(
      eligiblePost({
        id: 'approval-1',
        status: PublishApprovalStatus.PUBLISHED,
      }),
    );

    const result = await fail(h.registeredActions);

    expect(result).toEqual({ reason: 'not_eligible', skipped: true });
    expect(h.deliveryService.failTerminalValidation).not.toHaveBeenCalled();
  });
});

describe('claim', () => {
  const request: ScheduledPostWorkflowInput = {
    approvalId: 'approval-1',
    operationId: 'operation-1',
    organizationId: 'org-1',
    postId: 'post-1',
    source: 'publish_now',
    userId: 'user-1',
    versionPinId: 'pin-1',
  };

  function claim(registeredActions: Map<string, RegisteredAction>) {
    const action = registeredActions.get(SCHEDULED_POST_ACTION_IDS.CLAIM);
    if (!action) {
      throw new Error('Scheduled post claim action was not registered');
    }
    return action({
      input: { request },
      provenance: { executionId: 'execution-7' },
    });
  }

  function claimablePost(h: ReturnType<typeof createHarness>) {
    h.discoveryService.findEligiblePost.mockResolvedValue({
      id: 'post-1',
      organizationId: 'org-1',
      publishApproval: {
        id: 'approval-1',
        status: PublishApprovalStatus.QUEUED,
      },
    });
  }

  it('links the post to the claiming execution so delivery can persist PUBLISHED', async () => {
    const h = createHarness();
    claimablePost(h);

    await claim(h.registeredActions);

    expect(h.prisma.post.updateMany).toHaveBeenCalledWith({
      data: { workflowExecutionId: 'execution-7' },
      where: { id: 'post-1', isDeleted: false, organizationId: 'org-1' },
    });
  });

  it('does not relink a post whose approval already published', async () => {
    const h = createHarness();
    claimablePost(h);
    h.publishApprovalsService.claimForExecution.mockResolvedValue({
      executionStartedAt: null,
      isAlreadyPublished: true,
    });

    await claim(h.registeredActions);

    expect(h.prisma.post.updateMany).not.toHaveBeenCalled();
  });
});

describe('finalize of a claim that found the approval already published (#10385)', () => {
  const publishedResult = {
    executionState: TargetExecutionState.PUBLISHED,
    externalId: null,
    platform: 'twitter',
    success: true,
    url: '',
  };

  function finalizeAlreadyPublished(h: ReturnType<typeof createHarness>) {
    const action = h.registeredActions.get(SCHEDULED_POST_ACTION_IDS.FINALIZE);
    if (!action) throw new Error('finalize was not registered');
    return action({
      input: {
        claim: {
          executionStartedAt: null,
          isAlreadyPublished: true,
          publishedResult,
        },
        delivery: publishedResult,
        request: {
          approvalId: 'approval-1',
          operationId: 'operation-1',
          organizationId: 'org-1',
          postId: 'post-1',
          source: 'scheduled_sweep',
          userId: 'user-1',
          versionPinId: 'pin-1',
        },
      },
      provenance: { executionId: 'execution-2' },
    });
  }

  function duePost(
    h: ReturnType<typeof createHarness>,
    overrides: Record<string, unknown> = {},
  ) {
    h.discoveryService.findPost.mockResolvedValue({
      id: 'post-1',
      organizationId: 'org-1',
      publishApproval: { id: 'approval-1' },
      targetExecutionState: TargetExecutionState.SCHEDULED,
      ...overrides,
    });
  }

  afterEach(() => {
    vi.clearAllMocks();
  });

  it('returns the failed result when it closes a post with no provider id', async () => {
    const h = createHarness();
    duePost(h);
    const failed = {
      error: 'not confirmed',
      executionState: TargetExecutionState.FAILED,
      platform: '',
      success: false,
      url: '',
    };
    h.deliveryService.failTerminalValidation.mockResolvedValue(failed);

    expect(await finalizeAlreadyPublished(h)).toEqual(failed);
  });

  it('applies a provider result the post never took instead of failing it', async () => {
    const h = createHarness();
    duePost(h, { targetExecutionState: TargetExecutionState.PUBLISHING });
    const accepted = {
      executionState: TargetExecutionState.PUBLISHING,
      externalId: 'publish-id-1',
      platform: 'tiktok',
      success: true,
      url: '',
    };
    h.deliveryService.persistRecordedAcceptedPublish.mockResolvedValue(
      accepted,
    );

    expect(await finalizeAlreadyPublished(h)).toEqual(accepted);
    expect(
      h.deliveryService.persistRecordedAcceptedPublish,
    ).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'post-1' }),
      'scheduled_sweep',
      'execution-2',
    );
    expect(h.deliveryService.failTerminalValidation).not.toHaveBeenCalled();
  });

  it('keeps the published result for a post the provider accepted', async () => {
    const h = createHarness();
    duePost(h, {
      externalId: 'provider-id',
      targetExecutionState: TargetExecutionState.PUBLISHING,
    });

    expect(await finalizeAlreadyPublished(h)).toEqual(publishedResult);
    expect(h.deliveryService.failTerminalValidation).not.toHaveBeenCalled();
  });

  it('leaves a post alone that was rescheduled under another approval', async () => {
    const h = createHarness();
    duePost(h, { publishApproval: { id: 'approval-2' } });

    expect(await finalizeAlreadyPublished(h)).toEqual(publishedResult);
    expect(h.deliveryService.failTerminalValidation).not.toHaveBeenCalled();
  });

  it('dates a post ahead when an earlier provider attempt keeps it publishing', async () => {
    const h = createHarness();
    duePost(h, { targetExecutionState: TargetExecutionState.PUBLISHING });
    const kept = {
      executionState: TargetExecutionState.PUBLISHING,
      platform: '',
      success: false,
    };
    h.deliveryService.failTerminalValidation.mockResolvedValue(kept);
    const before = Date.now();

    expect(await finalizeAlreadyPublished(h)).toEqual(kept);

    const [update] = h.prisma.post.updateMany.mock.calls[0] ?? [];
    expect(update.data.lastAttemptAt.getTime()).toBeGreaterThan(before);
    expect(update.data.targetError.code).toBe('publish_outcome_unconfirmed');
  });

  it('leaves the post alone when the close failed it', async () => {
    const h = createHarness();
    duePost(h);

    await finalizeAlreadyPublished(h);

    expect(h.prisma.post.updateMany).not.toHaveBeenCalled();
  });
});
