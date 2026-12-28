import { TargetExecutionState } from '@genfeedai/contracts';
import { BadRequestException } from '@nestjs/common';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  bindScheduledPublishApprovals,
  isScheduledPublishDueNow,
  needsScheduledPublishApproval,
} from './post-schedule-approval.util';

describe('post-schedule-approval.util', () => {
  const publishApprovalsService = {
    createForCurrentPost: vi.fn(),
    markQueued: vi.fn(),
  };
  const scheduledPostWorkflowQueue = {
    enqueue: vi.fn(),
  };
  const logger = { error: vi.fn() };
  const postLifecycleService = { transition: vi.fn() };

  beforeEach(() => {
    vi.clearAllMocks();
    publishApprovalsService.createForCurrentPost.mockResolvedValue({
      artifactVersionPinId: 'pin-1',
      id: 'approval-1',
      operationId: 'op-1',
    });
  });

  it('treats scheduled and publishing as publishable', () => {
    expect(needsScheduledPublishApproval(TargetExecutionState.SCHEDULED)).toBe(
      true,
    );
    expect(needsScheduledPublishApproval(TargetExecutionState.PUBLISHING)).toBe(
      true,
    );
    expect(needsScheduledPublishApproval(TargetExecutionState.DRAFT)).toBe(
      false,
    );
  });

  it('treats missing or past dates as due now', () => {
    expect(isScheduledPublishDueNow(undefined)).toBe(true);
    expect(isScheduledPublishDueNow(new Date('2000-01-01T00:00:00.000Z'))).toBe(
      true,
    );
    expect(
      isScheduledPublishDueNow(
        new Date(Date.now() + 60 * 60 * 1000).toISOString(),
      ),
    ).toBe(false);
  });

  it('skips thread children and drafts', async () => {
    await bindScheduledPublishApprovals({
      logger,
      postLifecycleService,
      posts: [
        {
          id: 'child-1',
          organizationId: 'org-1',
          parentId: 'root-1',
          targetExecutionState: TargetExecutionState.SCHEDULED,
          userId: 'user-1',
        },
      ],
      publishApprovalsService,
    });
    await bindScheduledPublishApprovals({
      logger,
      postLifecycleService,
      posts: [
        {
          id: 'draft-1',
          organizationId: 'org-1',
          targetExecutionState: TargetExecutionState.DRAFT,
          userId: 'user-1',
        },
      ],
      publishApprovalsService,
    });
    expect(publishApprovalsService.createForCurrentPost).not.toHaveBeenCalled();
  });

  it('fails closed without an approval service or actor', async () => {
    await expect(
      bindScheduledPublishApprovals({
        logger,
        postLifecycleService,
        posts: [
          {
            id: 'post-1',
            organizationId: 'org-1',
            targetExecutionState: TargetExecutionState.SCHEDULED,
            userId: 'user-1',
          },
        ],
      }),
    ).rejects.toThrow('publish approval service');
    await expect(
      bindScheduledPublishApprovals({
        logger,
        postLifecycleService,
        posts: [
          {
            id: 'post-1',
            organizationId: 'org-1',
            targetExecutionState: TargetExecutionState.SCHEDULED,
          },
        ],
        publishApprovalsService,
      }),
    ).rejects.toThrow('actor user id');
  });

  it('requests an owner alert with the problem that still needs a person', async () => {
    publishApprovalsService.createForCurrentPost.mockRejectedValueOnce(
      new BadRequestException({
        detail: 'Height 1920px exceeds maximum.',
        diagnostics: [
          {
            severity: 'error',
            property: 'height',
            code: 'media_height_above_maximum',
          },
          {
            severity: 'error',
            property: 'duration',
            code: 'media_duration_above_maximum',
          },
        ],
      }),
    );
    const reason = 'The video is too long for this channel.';
    await expect(
      bindScheduledPublishApprovals({
        actorUserId: 'editor',
        logger,
        postLifecycleService,
        publishApprovalsService,
        posts: [
          {
            id: 'video',
            organizationId: 'org',
            targetExecutionState: TargetExecutionState.SCHEDULED,
            userId: 'owner',
          },
        ],
      }),
    ).rejects.toMatchObject({
      refusedTargets: [{ targetId: 'video', reason }],
    });
    expect(postLifecycleService.transition).toHaveBeenCalledWith(
      expect.objectContaining({
        postId: 'video',
        nextState: TargetExecutionState.PAUSED,
        notifyFailure: true,
        error: expect.objectContaining({
          message: reason,
          code: 'schedule_approval_refused',
        }),
      }),
    );
  });

  it('mints a future approval without enqueueing', async () => {
    await bindScheduledPublishApprovals({
      logger,
      postLifecycleService,
      posts: [
        {
          id: 'post-1',
          organizationId: 'org-1',
          scheduledDate: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
          targetExecutionState: TargetExecutionState.SCHEDULED,
          userId: 'user-1',
        },
      ],
      scheduledPostWorkflowQueue,
      publishApprovalsService,
    });

    expect(publishApprovalsService.createForCurrentPost).toHaveBeenCalledWith({
      actorUserId: 'user-1',
      mode: 'scheduled',
      organizationId: 'org-1',
      postId: 'post-1',
      provenance: { surface: 'posts-service' },
    });
    expect(scheduledPostWorkflowQueue.enqueue).not.toHaveBeenCalled();
  });

  it('mints and enqueues due-now scheduled posts', async () => {
    await bindScheduledPublishApprovals({
      actorUserId: 'actor-1',
      logger,
      postLifecycleService,
      posts: [
        {
          id: 'post-1',
          organizationId: 'org-1',
          scheduledDate: new Date().toISOString(),
          targetExecutionState: TargetExecutionState.SCHEDULED,
        },
      ],
      scheduledPostWorkflowQueue,
      provenanceSurface: 'persona-publisher',
      publishApprovalsService,
    });

    expect(publishApprovalsService.createForCurrentPost).toHaveBeenCalledWith(
      expect.objectContaining({
        actorUserId: 'actor-1',
        mode: 'immediate',
        provenance: { surface: 'persona-publisher' },
      }),
    );
    expect(publishApprovalsService.markQueued).not.toHaveBeenCalled();
    expect(scheduledPostWorkflowQueue.enqueue).toHaveBeenCalledWith({
      approvalId: 'approval-1',
      operationId: 'op-1',
      organizationId: 'org-1',
      postId: 'post-1',
      source: 'publish_now',
      userId: 'actor-1',
      versionPinId: 'pin-1',
    });
  });

  it('pauses only the refused post, approves the rest and reports the refusal', async () => {
    const refusal = new Error('The video is over the channel limit');
    publishApprovalsService.createForCurrentPost.mockImplementation(
      async ({ postId }: { postId: string }) => {
        if (postId === 'refused') throw refusal;
        return {
          artifactVersionPinId: 'pin-1',
          id: 'approval-1',
          operationId: 'op-1',
        };
      },
    );

    await expect(
      bindScheduledPublishApprovals({
        actorUserId: 'actor-1',
        logger,
        postLifecycleService,
        posts: ['refused', 'accepted'].map((id) => ({
          id,
          organizationId: 'org-1',
          scheduledDate: new Date().toISOString(),
          targetExecutionState: TargetExecutionState.SCHEDULED,
        })),
        publishApprovalsService,
        scheduledPostWorkflowQueue,
      }),
    ).rejects.toBe(refusal);

    expect(postLifecycleService.transition).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        guard: { priorExecutionStates: [TargetExecutionState.SCHEDULED] },
        nextState: TargetExecutionState.PAUSED,
        organizationId: 'org-1',
        postId: 'refused',
        reason: 'Scheduling was refused: The video is over the channel limit',
      }),
    );
    expect(scheduledPostWorkflowQueue.enqueue).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ postId: 'accepted' }),
    );
  });

  it('reports the refusal when pausing fails too', async () => {
    const refusal = new Error('refused');
    publishApprovalsService.createForCurrentPost.mockRejectedValue(refusal);
    postLifecycleService.transition.mockRejectedValueOnce(new Error('db down'));

    await expect(
      bindScheduledPublishApprovals({
        actorUserId: 'actor-1',
        logger,
        postLifecycleService,
        posts: [
          {
            id: 'post-1',
            organizationId: 'org-1',
            targetExecutionState: TargetExecutionState.SCHEDULED,
          },
        ],
        publishApprovalsService,
      }),
    ).rejects.toBe(refusal);
    expect(logger.error).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({ error: 'db down', postId: 'post-1' }),
    );
  });
});
