import { PostsService } from '@api/collections/posts/services/posts.service';
import { SystemWorkflowRunnerService } from '@api/collections/workflows/system-workflow-runner.service';
import { PublishApprovalsService } from '@api/index';
import {
  CredentialPlatform,
  PostCategory,
  PostStatus,
  PostVisibility,
  TargetExecutionState,
} from '@genfeedai/contracts';
import { LoggerService } from '@libs/logger/logger.service';
import { Test, TestingModule } from '@nestjs/testing';
import { PostRepeatSchedulerService } from '@workers/services/post-repeat-scheduler.service';
import { ReleaseRecurrenceMaterializerService } from '@workers/services/release-recurrence-materializer.service';

describe('PostRepeatSchedulerService', () => {
  let service: PostRepeatSchedulerService;
  let loggerService: {
    error: ReturnType<typeof vi.fn>;
    log: ReturnType<typeof vi.fn>;
    warn: ReturnType<typeof vi.fn>;
  };
  let postsService: {
    create: ReturnType<typeof vi.fn>;
    findOne: ReturnType<typeof vi.fn>;
    patch: ReturnType<typeof vi.fn>;
  };
  let publishApprovalsService: {
    createForCurrentPost: ReturnType<typeof vi.fn>;
    readApproverId: ReturnType<typeof vi.fn>;
  };
  let releaseRecurrenceMaterializerService: {
    materializeNext: ReturnType<typeof vi.fn>;
    shouldMaterialize: ReturnType<typeof vi.fn>;
  };
  let systemWorkflowRunner: {
    registerAction: ReturnType<typeof vi.fn>;
    registerWorkflow: ReturnType<typeof vi.fn>;
    runWorkflow: ReturnType<typeof vi.fn>;
  };

  const basePost = {
    brandId: 'brand-1',
    category: PostCategory.TEXT,
    children: [],
    credentialId: 'credential-1',
    description: 'Repeat me',
    id: 'post-1',
    ingredients: ['ingredient-1'],
    isRepeat: true,
    label: 'Repeated post',
    maxRepeats: 5,
    organizationId: 'organization-1',
    platform: CredentialPlatform.TWITTER,
    repeatCount: 0,
    repeatFrequency: 'daily',
    repeatInterval: 1,
    scheduledDate: new Date(2026, 6, 20, 10),
    status: PostStatus.PUBLIC,
    tags: ['repeat'],
    timezone: 'America/New_York',
    userId: 'user-1',
  };

  beforeEach(async () => {
    publishApprovalsService = {
      createForCurrentPost: vi.fn().mockResolvedValue({
        artifactVersionPinId: 'pin-2',
        id: 'approval-2',
        operationId: 'operation-2',
      }),
      readApproverId: vi.fn().mockResolvedValue(undefined),
    };
    releaseRecurrenceMaterializerService = {
      materializeNext: vi.fn().mockResolvedValue({
        occurrenceId: 'release-2',
        status: 'created',
      }),
      shouldMaterialize: vi.fn().mockResolvedValue(false),
    };
    systemWorkflowRunner = {
      registerAction: vi.fn(),
      registerWorkflow: vi.fn(),
      runWorkflow: vi.fn().mockResolvedValue({
        provenance: { executionId: 'execution-1' },
        result: { occurrenceId: 'release-2', status: 'created' },
      }),
    };
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        PostRepeatSchedulerService,
        {
          provide: LoggerService,
          useValue: {
            error: vi.fn(),
            log: vi.fn(),
            warn: vi.fn(),
          },
        },
        {
          provide: PostsService,
          useValue: {
            create: vi.fn().mockResolvedValue({ id: 'post-2' }),
            findOne: vi.fn().mockResolvedValue(null),
            patch: vi.fn().mockResolvedValue(undefined),
          },
        },
        {
          provide: PublishApprovalsService,
          useValue: publishApprovalsService,
        },
        {
          provide: SystemWorkflowRunnerService,
          useValue: systemWorkflowRunner,
        },
        {
          provide: ReleaseRecurrenceMaterializerService,
          useValue: releaseRecurrenceMaterializerService,
        },
      ],
    }).compile();

    service = module.get(PostRepeatSchedulerService);
    loggerService = module.get(LoggerService);
    postsService = module.get(PostsService);
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  it.each([
    {
      expectedDate: new Date(2026, 6, 22, 10),
      frequency: 'daily',
      interval: 2,
    },
    {
      expectedDate: new Date(2026, 6, 22, 10),
      frequency: 'weekly',
      interval: 1,
      repeatDaysOfWeek: [3],
    },
    {
      expectedDate: new Date(2026, 7, 3, 10),
      frequency: 'weekly',
      interval: 2,
    },
    {
      expectedDate: new Date(2026, 8, 20, 10),
      frequency: 'monthly',
      interval: 2,
    },
    {
      expectedDate: new Date(2027, 6, 20, 10),
      frequency: 'yearly',
      interval: 1,
    },
  ])(
    'schedules the next $frequency repeat with the existing date semantics',
    async ({ expectedDate, frequency, interval, repeatDaysOfWeek }) => {
      await service.scheduleNextRepeat(
        {
          ...basePost,
          repeatDaysOfWeek,
          repeatFrequency: frequency,
          repeatInterval: interval,
        } as never,
        'CronPostsService publish',
      );

      expect(postsService.patch).toHaveBeenCalledWith('post-1', {
        repeatCount: 1,
      });
      expect(postsService.create).toHaveBeenCalledWith(
        expect.objectContaining({
          brandId: 'brand-1',
          credentialId: 'credential-1',
          organizationId: 'organization-1',
          repeatCount: 1,
          repeatFrequency: frequency,
          scheduledDate: expectedDate,
          timezone: 'America/New_York',
          userId: 'user-1',
        }),
      );
      expect(publishApprovalsService.createForCurrentPost).toHaveBeenCalledWith(
        {
          actorUserId: 'user-1',
          mode: 'scheduled',
          organizationId: 'organization-1',
          postId: 'post-2',
          provenance: {
            occurrenceIndex: 1,
            sourcePostId: 'post-1',
            surface: 'legacy-repeat',
          },
        },
      );
    },
  );

  it('approves a repeat in the name of whoever approved its source', async () => {
    publishApprovalsService.readApproverId.mockResolvedValue('approver-1');

    await service.scheduleNextRepeat(basePost as never, 'TikTok finalization');

    expect(publishApprovalsService.createForCurrentPost).toHaveBeenCalledWith(
      expect.objectContaining({ actorUserId: 'approver-1' }),
    );
  });

  it('keeps campaign membership on a standalone repeat and its children', async () => {
    await service.scheduleNextRepeat(
      {
        ...basePost,
        campaignId: 'campaign-1',
        children: [{ id: 'child-1', description: 'Reply', ingredients: [] }],
      } as never,
      'TikTok finalization',
    );

    expect(postsService.create).toHaveBeenCalledTimes(2);
    for (const [input] of postsService.create.mock.calls) {
      expect(input.campaignId).toBe('campaign-1');
    }
  });

  it('creates a version-bound publish approval for occurrence #2+', async () => {
    await service.scheduleNextRepeat(
      {
        ...basePost,
        repeatCount: 1,
      } as never,
      'CronPostsService publish',
    );

    expect(postsService.create).toHaveBeenCalledWith(
      expect.objectContaining({
        isRepeat: true,
        repeatCount: 2,
        targetExecutionState: TargetExecutionState.SCHEDULED,
        visibility: PostVisibility.PUBLIC,
      }),
    );
    expect(publishApprovalsService.createForCurrentPost).toHaveBeenCalledWith({
      actorUserId: 'user-1',
      mode: 'scheduled',
      organizationId: 'organization-1',
      postId: 'post-2',
      provenance: {
        occurrenceIndex: 2,
        sourcePostId: 'post-1',
        surface: 'legacy-repeat',
      },
    });
    expect(loggerService.log).toHaveBeenCalledWith(
      expect.stringContaining('scheduled next repeat post'),
      expect.objectContaining({
        newPostId: 'post-2',
        originalPostId: 'post-1',
        repeatCount: 2,
      }),
    );
  });

  it('increments the completed post and stops when repeats are exhausted', async () => {
    await service.scheduleNextRepeat(
      {
        ...basePost,
        maxRepeats: 3,
        repeatCount: 2,
      } as never,
      'CronPostsService publish',
    );

    expect(postsService.patch).toHaveBeenCalledWith('post-1', {
      repeatCount: 3,
    });
    expect(postsService.create).not.toHaveBeenCalled();
    expect(publishApprovalsService.createForCurrentPost).not.toHaveBeenCalled();
    expect(loggerService.log).toHaveBeenCalledWith(
      expect.stringContaining('maximum repeats reached'),
      expect.objectContaining({ repeatCount: 3 }),
    );
  });

  it('increments the completed post and stops after the repeat end date', async () => {
    await service.scheduleNextRepeat(
      {
        ...basePost,
        repeatEndDate: new Date('2000-01-01T00:00:00.000Z'),
      } as never,
      'CronPostsService publish',
    );

    expect(postsService.patch).toHaveBeenCalledWith('post-1', {
      repeatCount: 1,
    });
    expect(postsService.create).not.toHaveBeenCalled();
    expect(publishApprovalsService.createForCurrentPost).not.toHaveBeenCalled();
    expect(loggerService.log).toHaveBeenCalledWith(
      expect.stringContaining('repeat end date reached'),
      expect.objectContaining({ postId: 'post-1' }),
    );
  });

  it('preserves the no-op behavior for an invalid recurrence frequency', async () => {
    await service.scheduleNextRepeat(
      {
        ...basePost,
        repeatFrequency: 'invalid',
      } as never,
      'CronPostsService publish',
    );

    expect(postsService.patch).toHaveBeenCalledWith('post-1', {
      repeatCount: 1,
    });
    expect(postsService.create).not.toHaveBeenCalled();
    expect(publishApprovalsService.createForCurrentPost).not.toHaveBeenCalled();
    expect(loggerService.warn).toHaveBeenCalledWith(
      expect.stringContaining('unable to calculate next schedule date'),
      expect.objectContaining({ postId: 'post-1' }),
    );
  });

  it('clones thread children and isolates a child-clone failure', async () => {
    postsService.create
      .mockResolvedValueOnce({ id: 'post-2' } as never)
      .mockRejectedValueOnce(new Error('child one failed'))
      .mockResolvedValueOnce({ id: 'child-2' } as never);

    await service.scheduleNextRepeat(
      {
        ...basePost,
        agentContextSource: 'explicit',
        agentContextVersion: 1,
        agentThreadId: 'thread-1',
        children: [
          {
            category: PostCategory.TEXT,
            description: 'First child',
            id: 'child-1',
            ingredients: [{ id: 'ingredient-2' }],
            order: 1,
          },
          {
            category: PostCategory.TEXT,
            description: 'Second child',
            id: 'child-2',
            ingredients: ['ingredient-3'],
            order: 2,
          },
        ],
      } as never,
      'CronPostsService publish',
    );

    expect(postsService.create).toHaveBeenCalledTimes(3);
    expect(postsService.create).toHaveBeenLastCalledWith(
      expect.objectContaining({
        agentThreadId: 'thread-1',
        ingredients: ['ingredient-3'],
        parentId: 'post-2',
        scheduledDate: new Date(2026, 6, 21, 10),
      }),
    );
    expect(loggerService.error).toHaveBeenCalledWith(
      expect.stringContaining('failed to clone child for repeat'),
      expect.objectContaining({
        error: 'child one failed',
        originalChildId: 'child-1',
      }),
    );
  });

  it('contains repeat-counter persistence failures after creating the occurrence', async () => {
    postsService.patch.mockRejectedValueOnce(new Error('database unavailable'));

    await expect(
      service.scheduleNextRepeat(basePost as never, 'CronPostsService publish'),
    ).resolves.toBeUndefined();

    expect(postsService.create).toHaveBeenCalledOnce();
    expect(publishApprovalsService.createForCurrentPost).toHaveBeenCalledOnce();
    expect(loggerService.error).toHaveBeenCalledWith(
      expect.stringContaining('failed to schedule next repeat'),
      expect.objectContaining({ postId: 'post-1' }),
    );
  });

  it('contains publish-approval failures without throwing from scheduleNextRepeat', async () => {
    publishApprovalsService.createForCurrentPost.mockRejectedValueOnce(
      new Error('version pin unavailable'),
    );

    await expect(
      service.scheduleNextRepeat(basePost as never, 'CronPostsService publish'),
    ).resolves.toBeUndefined();

    expect(postsService.create).toHaveBeenCalled();
    expect(publishApprovalsService.createForCurrentPost).toHaveBeenCalled();
    expect(loggerService.error).toHaveBeenCalledWith(
      expect.stringContaining('failed to schedule next repeat'),
      expect.objectContaining({ postId: 'post-1' }),
    );
  });

  it('retries the same deterministic occurrence after a partial failure', async () => {
    publishApprovalsService.createForCurrentPost
      .mockRejectedValueOnce(new Error('version pin unavailable'))
      .mockResolvedValueOnce({
        artifactVersionPinId: 'pin-2',
        id: 'approval-2',
        operationId: 'operation-2',
      });
    postsService.findOne
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({
        id: 'post-2',
        targetIdempotencyKey: 'legacy-repeat:post-1:1',
        scheduledDate: new Date(2026, 6, 21, 10),
      });

    await expect(
      service.scheduleNextRepeat(basePost as never, 'TikTok finalization', {
        rethrowFailures: true,
      }),
    ).rejects.toThrow('version pin unavailable');
    await expect(
      service.scheduleNextRepeat(basePost as never, 'TikTok finalization', {
        rethrowFailures: true,
      }),
    ).resolves.toBeUndefined();

    expect(postsService.create).toHaveBeenCalledOnce();
    expect(postsService.create).toHaveBeenCalledWith(
      expect.objectContaining({
        originalPostId: 'post-1',
        targetIdempotencyKey: 'legacy-repeat:post-1:1',
      }),
    );
    expect(postsService.patch).toHaveBeenCalledOnce();
    expect(postsService.patch).toHaveBeenCalledWith('post-1', {
      repeatCount: 1,
    });
  });

  it('refuses to schedule a bare occurrence without organization or user identity', async () => {
    await service.scheduleNextRepeat(
      {
        ...basePost,
        organizationId: undefined,
        userId: undefined,
      } as never,
      'CronPostsService publish',
    );

    expect(postsService.create).not.toHaveBeenCalled();
    expect(publishApprovalsService.createForCurrentPost).not.toHaveBeenCalled();
    expect(loggerService.error).toHaveBeenCalledWith(
      expect.stringContaining('failed to schedule next repeat'),
      expect.objectContaining({ postId: 'post-1' }),
    );
  });

  it('materializes a terminal grouped recurrence through a system workflow', async () => {
    releaseRecurrenceMaterializerService.shouldMaterialize.mockResolvedValue(
      true,
    );

    await service.materializeRecurrence({
      groupId: 'release-1',
      id: 'post-1',
      organizationId: 'organization-1',
      userId: 'user-1',
    } as never);

    expect(systemWorkflowRunner.runWorkflow).toHaveBeenCalledWith(
      expect.objectContaining({
        actionType: 'evergreen.release.expand',
        canonicalId: 'evergreen.release.expand',
        organizationId: 'organization-1',
      }),
    );
    expect(
      releaseRecurrenceMaterializerService.materializeNext,
    ).not.toHaveBeenCalled();
  });
});
