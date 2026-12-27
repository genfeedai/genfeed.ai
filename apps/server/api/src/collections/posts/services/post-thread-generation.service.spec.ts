vi.mock('@api/collections/templates/services/templates.service', () => ({
  TemplatesService: class {},
}));

import { TweetTone } from '@api/collections/posts/dto/generate-tweets.dto';
import type { PostDocument } from '@api/collections/posts/post.schema';
import { PostThreadGenerationService } from '@api/collections/posts/services/post-thread-generation.service';
import { PostsService } from '@api/collections/posts/services/posts.service';
import { TemplatesService } from '@api/collections/templates/services/templates.service';
import { ActivityRecorderService } from '@api/services/activity-recording/activity-recorder.service';
import { HarnessGenerationService } from '@api/services/harness/harness-generation.service';
import { ReplicateService } from '@api/services/integrations/replicate/services/replicate.service';
import { NotificationsPublisherService } from '@api/services/notifications/publisher/notifications-publisher.service';
import { PromptBuilderService } from '@api/services/prompt-builder/prompt-builder.service';
import {
  ActivityKey,
  PostStatus,
  Status,
  TargetExecutionState,
} from '@genfeedai/contracts';
import { testId } from '@helpers/testing/test-id.helper';
import { LoggerService } from '@libs/logger/logger.service';
import { ServiceUnavailableException } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';

const extraChildPostId = testId('post', 4);

describe('PostThreadGenerationService', () => {
  let service: PostThreadGenerationService;

  const identity = {
    brandId: testId('brand'),
    organizationId: testId('org'),
    userId: testId('user'),
  };
  const originalPost = {
    id: testId('post', 1),
    description: 'Original tweet content',
  } as PostDocument;
  const childPosts = [
    { brandId: identity.brandId, id: testId('post', 2) },
    { brandId: identity.brandId, id: testId('post', 3) },
  ] as PostDocument[];
  const activity = { id: testId('activity') };

  const activitiesService = {
    record: vi.fn().mockResolvedValue(activity),
    update: vi.fn().mockResolvedValue(activity),
  };
  const loggerService = {
    error: vi.fn(),
    warn: vi.fn(),
  };
  const BRIEF = 'BRAND BRIEF: dry, concrete, no hashtags.';
  const harnessService = {
    formatBrief: vi.fn(),
    resolveTextBrief: vi.fn(),
  };
  const postsService = {
    patch: vi
      .fn()
      .mockImplementation((id: string, patch: unknown) =>
        Promise.resolve({ id, ...(patch as Record<string, unknown>) }),
      ),
  };
  const promptBuilderService = {
    buildPrompt: vi.fn().mockResolvedValue({ input: { prompt: 'thread' } }),
  };
  const replicateService = {
    generateTextCompletionSync: vi
      .fn()
      .mockResolvedValue(JSON.stringify(['Reply one', 'Reply two'])),
  };
  const templatesService = {
    getRenderedPrompt: vi.fn().mockResolvedValue('Expand this thread'),
  };
  const websocketService = {
    emit: vi.fn().mockResolvedValue(undefined),
  };

  const dispatch = { modelKey: 'openai/saved' };

  beforeEach(async () => {
    vi.clearAllMocks();
    activitiesService.record.mockResolvedValue(activity);
    activitiesService.update.mockResolvedValue(activity);
    postsService.patch.mockImplementation((id: string, patch: unknown) =>
      Promise.resolve({ id, ...(patch as Record<string, unknown>) }),
    );
    promptBuilderService.buildPrompt.mockResolvedValue({
      input: { prompt: 'thread' },
    });
    replicateService.generateTextCompletionSync.mockResolvedValue(
      JSON.stringify(['Reply one', 'Reply two']),
    );
    templatesService.getRenderedPrompt.mockResolvedValue('Expand this thread');
    websocketService.emit.mockResolvedValue(undefined);
    harnessService.resolveTextBrief.mockResolvedValue({ id: 'brief' });
    harnessService.formatBrief.mockReturnValue(BRIEF);

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        PostThreadGenerationService,
        { provide: ActivityRecorderService, useValue: activitiesService },
        { provide: HarnessGenerationService, useValue: harnessService },
        { provide: LoggerService, useValue: loggerService },
        { provide: PostsService, useValue: postsService },
        { provide: PromptBuilderService, useValue: promptBuilderService },
        { provide: ReplicateService, useValue: replicateService },
        { provide: TemplatesService, useValue: templatesService },
        {
          provide: NotificationsPublisherService,
          useValue: websocketService,
        },
      ],
    }).compile();

    service = module.get(PostThreadGenerationService);
  });

  it('drafts thread replies without saving posts or emitting updates', async () => {
    const replies = await service.draftThread(
      originalPost,
      { count: 3, tone: TweetTone.CASUAL },
      identity,
      dispatch,
    );

    expect(replies).toEqual({ posts: ['Reply one', 'Reply two'] });
    expect(postsService.patch).not.toHaveBeenCalled();
    expect(websocketService.emit).not.toHaveBeenCalled();
    expect(activitiesService.record).not.toHaveBeenCalled();
  });

  it('writes the replies against the brand brief for an X thread', async () => {
    await service.draftThread(
      { ...originalPost, brandId: 'brand-of-post' } as PostDocument,
      { count: 3 },
      identity,
      dispatch,
    );

    expect(harnessService.resolveTextBrief).toHaveBeenCalledWith(
      expect.objectContaining({
        brandId: 'brand-of-post',
        contentType: 'thread',
        organizationId: identity.organizationId,
        platform: 'twitter',
        topic: 'Original tweet content',
      }),
    );
    const prompt = promptBuilderService.buildPrompt.mock.calls[0]?.[1]
      ?.prompt as string;
    expect(prompt).toContain('Expand this thread');
    expect(prompt).toContain(BRIEF);
  });

  describe('when the brand rules could not be read', () => {
    const FALLBACK_NOTICE = "Written with Genfeed's default style";

    beforeEach(() => {
      harnessService.resolveTextBrief.mockResolvedValue({
        receipts: { brandOs: 'none', fallback: 'default_packs' },
      });
    });

    it('writes the replies from the default packs and says so on the draft', async () => {
      const drafted = await service.draftThread(
        originalPost,
        { count: 3 },
        identity,
        dispatch,
      );

      const prompt = promptBuilderService.buildPrompt.mock.calls[0]?.[1]
        ?.prompt as string;
      expect(prompt).toContain(BRIEF);
      expect(drafted.posts).toEqual(['Reply one', 'Reply two']);
      expect(drafted.notice).toContain(FALLBACK_NOTICE);
    });

    it('marks every saved reply as needing review', async () => {
      await service.expandThread(
        originalPost,
        childPosts,
        { count: 3, tone: TweetTone.PROFESSIONAL },
        identity,
        dispatch,
      );

      for (const [, patch] of postsService.patch.mock.calls) {
        expect(patch).toMatchObject({ brandedReceiptState: 'needs_review' });
      }
      expect(websocketService.emit).toHaveBeenCalledWith(
        expect.any(String),
        expect.objectContaining({
          notice: expect.stringContaining(FALLBACK_NOTICE),
          status: Status.COMPLETED,
        }),
        {
          brandId: identity.brandId,
          organizationId: identity.organizationId,
        },
      );
    });

    it('does not mark replies written from the brand rules', async () => {
      harnessService.resolveTextBrief.mockResolvedValue({ id: 'brief' });

      await service.expandThread(
        originalPost,
        childPosts,
        { count: 3, tone: TweetTone.PROFESSIONAL },
        identity,
        dispatch,
      );

      for (const [, patch] of postsService.patch.mock.calls) {
        expect(patch).not.toHaveProperty('brandedReceiptState');
      }
    });
  });

  it('fails with a retryable 503, and spends nothing, when the brief is unavailable', async () => {
    harnessService.formatBrief.mockReturnValue('   ');

    await expect(
      service.draftThread(originalPost, { count: 3 }, identity, dispatch),
    ).rejects.toThrow(ServiceUnavailableException);
    expect(replicateService.generateTextCompletionSync).not.toHaveBeenCalled();
  });

  it('drops invalid draft replies instead of returning empty slots', async () => {
    replicateService.generateTextCompletionSync.mockResolvedValueOnce(
      JSON.stringify(['Reply one', 'x'.repeat(400)]),
    );

    const replies = await service.draftThread(
      originalPost,
      { count: 3 },
      identity,
      dispatch,
    );

    expect(replies).toEqual({ posts: ['Reply one'] });
  });

  it('completes generated children in order with one summary activity and websocket evidence', async () => {
    await service.expandThread(
      originalPost,
      childPosts,
      { count: 3, tone: TweetTone.PROFESSIONAL },
      identity,
      dispatch,
    );

    expect(postsService.patch).toHaveBeenNthCalledWith(
      1,
      childPosts[0].id,
      expect.objectContaining({
        description: 'Reply one',
        label: 'Reply one',
        targetExecutionState: TargetExecutionState.DRAFT,
      }),
      expect.any(Array),
    );
    expect(postsService.patch).toHaveBeenNthCalledWith(
      2,
      childPosts[1].id,
      expect.objectContaining({
        description: 'Reply two',
        label: 'Reply two',
        targetExecutionState: TargetExecutionState.DRAFT,
      }),
      expect.any(Array),
    );
    expect(websocketService.emit).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({ status: Status.COMPLETED }),
      {
        brandId: identity.brandId,
        organizationId: identity.organizationId,
      },
    );
    // The replies are part of the original post: only the run's own activity is
    // recorded, so no per-reply toast links to a reply on its own.
    expect(activitiesService.record).toHaveBeenCalledTimes(1);
    expect(activitiesService.update).toHaveBeenCalledWith(
      expect.objectContaining({ id: activity.id }),
      expect.objectContaining({ key: ActivityKey.POST_GENERATED }),
    );
    const completion = activitiesService.update.mock.calls.at(-1)?.[1];
    expect(JSON.parse(completion.value)).toMatchObject({
      completedCount: 2,
      totalCount: 2,
      resultId: String(originalPost.id),
    });
  });

  // #5375: BYOK — the key the controller captured synchronously from
  // request.creditsConfig before this fire-and-forget dispatch must reach
  // the actual completion call.
  it('forwards a resolved BYOK key to the completion call', async () => {
    await service.expandThread(
      originalPost,
      childPosts,
      { count: 3, tone: TweetTone.PROFESSIONAL },
      identity,
      { ...dispatch, byokApiKey: 'org-openrouter-key' },
    );

    expect(replicateService.generateTextCompletionSync).toHaveBeenCalledWith(
      dispatch.modelKey,
      expect.any(Object),
      'org-openrouter-key',
    );
  });

  it('dispatches with no key override when the guard did not bypass', async () => {
    await service.expandThread(
      originalPost,
      childPosts,
      { count: 3, tone: TweetTone.PROFESSIONAL },
      identity,
      dispatch,
    );

    expect(replicateService.generateTextCompletionSync).toHaveBeenCalledWith(
      expect.any(String),
      expect.any(Object),
      undefined,
    );
  });

  it('fails only unresolved children when the provider returns too few replies', async () => {
    replicateService.generateTextCompletionSync.mockResolvedValueOnce(
      JSON.stringify(['Only reply']),
    );

    await service.expandThread(
      originalPost,
      childPosts,
      { count: 3, tone: TweetTone.PROFESSIONAL },
      identity,
      dispatch,
    );

    expect(postsService.patch).toHaveBeenCalledWith(
      childPosts[0].id,
      expect.objectContaining({
        targetExecutionState: TargetExecutionState.DRAFT,
      }),
      expect.any(Array),
    );
    expect(postsService.patch).toHaveBeenCalledWith(childPosts[1].id, {
      targetExecutionState: TargetExecutionState.FAILED,
    });
  });

  it('continues the thread when one generated child cannot be updated', async () => {
    postsService.patch
      .mockRejectedValueOnce(new Error('first child unavailable'))
      .mockResolvedValueOnce({
        id: childPosts[0].id,
        status: PostStatus.FAILED,
      })
      .mockResolvedValueOnce({
        id: childPosts[1].id,
        status: PostStatus.DRAFT,
      });

    await service.expandThread(
      originalPost,
      childPosts,
      { count: 3, tone: TweetTone.PROFESSIONAL },
      identity,
      dispatch,
    );

    expect(postsService.patch).toHaveBeenCalledWith(childPosts[0].id, {
      targetExecutionState: TargetExecutionState.FAILED,
    });
    expect(postsService.patch).toHaveBeenCalledWith(
      childPosts[1].id,
      expect.objectContaining({
        targetExecutionState: TargetExecutionState.DRAFT,
      }),
      expect.any(Array),
    );
    expect(websocketService.emit).toHaveBeenCalledWith(
      expect.stringContaining(String(childPosts[1].id)),
      expect.objectContaining({ status: Status.COMPLETED }),
      {
        brandId: identity.brandId,
        organizationId: identity.organizationId,
      },
    );
  });

  it('continues failed-child cleanup when one status patch rejects', async () => {
    const cleanupChildren = [
      ...childPosts,
      { id: extraChildPostId } as PostDocument,
    ];
    replicateService.generateTextCompletionSync.mockResolvedValueOnce(
      JSON.stringify(['Only reply']),
    );
    postsService.patch
      .mockResolvedValueOnce({
        id: cleanupChildren[0].id,
        status: PostStatus.DRAFT,
      })
      .mockRejectedValueOnce(new Error('failed status unavailable'))
      .mockResolvedValueOnce({
        id: cleanupChildren[2].id,
        status: PostStatus.FAILED,
      });

    await service.expandThread(
      originalPost,
      cleanupChildren,
      { count: 4, tone: TweetTone.PROFESSIONAL },
      identity,
      dispatch,
    );

    expect(postsService.patch).toHaveBeenCalledWith(cleanupChildren[1].id, {
      targetExecutionState: TargetExecutionState.FAILED,
    });
    expect(postsService.patch).toHaveBeenCalledWith(cleanupChildren[2].id, {
      targetExecutionState: TargetExecutionState.FAILED,
    });
    expect(loggerService.error).toHaveBeenCalledWith(
      `Failed to update post ${cleanupChildren[1].id} to FAILED status`,
      expect.any(Error),
    );
  });

  it('rejects thread replies over the X weighted-character limit', async () => {
    const overLimitReply = 'a'.repeat(300);
    replicateService.generateTextCompletionSync.mockResolvedValueOnce(
      JSON.stringify([overLimitReply, overLimitReply]),
    );

    await service.expandThread(
      originalPost,
      childPosts,
      { count: 3, tone: TweetTone.PROFESSIONAL },
      identity,
      dispatch,
    );

    expect(postsService.patch).not.toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({
        targetExecutionState: TargetExecutionState.DRAFT,
      }),
      expect.any(Array),
    );
    expect(postsService.patch).toHaveBeenCalledWith(childPosts[0].id, {
      targetExecutionState: TargetExecutionState.FAILED,
    });
    expect(postsService.patch).toHaveBeenCalledWith(childPosts[1].id, {
      targetExecutionState: TargetExecutionState.FAILED,
    });
  });

  it('preserves child positions when an intermediate reply is invalid', async () => {
    const positionedChildren = [
      ...childPosts,
      { id: extraChildPostId } as PostDocument,
    ];
    replicateService.generateTextCompletionSync.mockResolvedValueOnce(
      JSON.stringify(['Reply one', 'a'.repeat(300), 'Reply three']),
    );

    await service.expandThread(
      originalPost,
      positionedChildren,
      { count: 4, tone: TweetTone.PROFESSIONAL },
      identity,
      dispatch,
    );

    expect(postsService.patch).toHaveBeenNthCalledWith(
      1,
      positionedChildren[0].id,
      expect.objectContaining({
        description: 'Reply one',
        targetExecutionState: TargetExecutionState.DRAFT,
      }),
      expect.any(Array),
    );
    expect(postsService.patch).toHaveBeenNthCalledWith(
      2,
      positionedChildren[1].id,
      { targetExecutionState: TargetExecutionState.FAILED },
    );
    expect(postsService.patch).toHaveBeenNthCalledWith(
      3,
      positionedChildren[2].id,
      expect.objectContaining({
        description: 'Reply three',
        targetExecutionState: TargetExecutionState.DRAFT,
      }),
      expect.any(Array),
    );
  });

  it('rejects non-string JSON replies without shifting later children', async () => {
    replicateService.generateTextCompletionSync.mockResolvedValueOnce(
      JSON.stringify([{ text: 'malformed' }, 'Reply two']),
    );

    await service.expandThread(
      originalPost,
      childPosts,
      { count: 3, tone: TweetTone.PROFESSIONAL },
      identity,
      dispatch,
    );

    expect(postsService.patch).toHaveBeenNthCalledWith(1, childPosts[0].id, {
      targetExecutionState: TargetExecutionState.FAILED,
    });
    expect(postsService.patch).toHaveBeenNthCalledWith(
      2,
      childPosts[1].id,
      expect.objectContaining({
        description: 'Reply two',
        targetExecutionState: TargetExecutionState.DRAFT,
      }),
      expect.any(Array),
    );
  });

  it('marks every child failed when activity creation throws', async () => {
    activitiesService.record.mockRejectedValueOnce(
      new Error('activity store down'),
    );

    await service.expandThread(
      originalPost,
      childPosts,
      { count: 3, tone: TweetTone.PROFESSIONAL },
      identity,
      dispatch,
    );

    expect(activitiesService.update).not.toHaveBeenCalled();
    expect(postsService.patch).toHaveBeenCalledWith(childPosts[0].id, {
      targetExecutionState: TargetExecutionState.FAILED,
    });
    expect(postsService.patch).toHaveBeenCalledWith(childPosts[1].id, {
      targetExecutionState: TargetExecutionState.FAILED,
    });
  });

  it('continues child cleanup when the failure activity cannot be updated', async () => {
    replicateService.generateTextCompletionSync.mockRejectedValueOnce(
      new Error('provider unavailable'),
    );
    activitiesService.update.mockRejectedValueOnce(
      new Error('activity update unavailable'),
    );

    await service.expandThread(
      originalPost,
      childPosts,
      { count: 3, tone: TweetTone.PROFESSIONAL },
      identity,
      dispatch,
    );

    expect(postsService.patch).toHaveBeenCalledWith(childPosts[0].id, {
      targetExecutionState: TargetExecutionState.FAILED,
    });
    expect(postsService.patch).toHaveBeenCalledWith(childPosts[1].id, {
      targetExecutionState: TargetExecutionState.FAILED,
    });
    expect(loggerService.error).toHaveBeenCalledWith(
      'Failed to mark activity as failed during thread expansion cleanup',
      expect.any(Error),
    );
  });
});
