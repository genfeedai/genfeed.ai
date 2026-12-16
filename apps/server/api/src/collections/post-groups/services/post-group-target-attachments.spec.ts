import type {
  SchedulerPostGroup,
  SchedulerPostTarget,
  SchedulerTx,
} from '@api/collections/post-groups/services/post-group.types';
import { createPostTable } from '@api/collections/post-groups/services/post-group-attachment-sync.testing';
import { PostGroupContractService } from '@api/collections/post-groups/services/post-group-contract.service';
import type { PostGroupPersistenceService } from '@api/collections/post-groups/services/post-group-persistence.service';
import {
  type PostGroupTargetOperationDependencies,
  updatePostGroupTarget,
} from '@api/collections/post-groups/services/post-group-target.operations';
import {
  CredentialPlatform,
  PostVisibility,
  ReleaseAttachmentKind,
  TargetExecutionState,
} from '@genfeedai/contracts';
import { asPrismaService } from '@libs/prisma/prisma.mock';
import { BadRequestException, ConflictException } from '@nestjs/common';
import { vi } from 'vitest';

const OLD_COMMENT = {
  body: 'https://genfeed.ai/christmas',
  kind: ReleaseAttachmentKind.COMMENT,
};

/** A release with one X channel whose own comment is already queued. */
function build(
  options: {
    releaseAttachments?: unknown[];
    state?: TargetExecutionState;
  } = {},
) {
  const targetExecutionState = options.state ?? TargetExecutionState.SCHEDULED;
  const target = {
    brandId: 'brand-1',
    credentialId: 'credential-1',
    groupId: 'release-1',
    id: 'target-1',
    isDeleted: false,
    order: 0,
    organizationId: 'org-1',
    platform: CredentialPlatform.TWITTER,
    targetAttachments: [OLD_COMMENT],
    targetExecutionState,
    timezone: 'UTC',
    visibility: PostVisibility.PUBLIC,
  };
  const table = createPostTable([
    target,
    {
      description: OLD_COMMENT.body,
      id: 'old-comment',
      isDeleted: false,
      label: 'Launch comment',
      order: 0,
      organizationId: 'org-1',
      parentId: 'target-1',
      targetExecutionState,
      timezone: 'UTC',
      visibility: PostVisibility.PUBLIC,
    },
  ]);
  const contractService = new PostGroupContractService();
  // Channel content rules have their own suite.
  vi.spyOn(contractService, 'validateTargetUpdate').mockReturnValue(undefined);
  const invalidatePost = vi.fn().mockResolvedValue(undefined);
  const dependencies = {
    contractService,
    persistenceService: {
      getGroupOrThrow: async () =>
        ({
          attachments: options.releaseAttachments ?? [],
          id: 'release-1',
          title: 'Launch',
        }) as unknown as SchedulerPostGroup,
      getTargetOrThrow: async () =>
        ({ ...target }) as unknown as SchedulerPostTarget,
      hydrateWithDerivedStatus: async () => ({ id: 'release-1', targets: [] }),
    } as unknown as PostGroupPersistenceService,
    postLifecycleService: {},
    prisma: asPrismaService({
      $transaction: vi.fn((fn: (tx: SchedulerTx) => unknown) =>
        fn(table as unknown as SchedulerTx),
      ),
      postGroup: { findFirst: vi.fn().mockResolvedValue({ id: 'release-1' }) },
    }),
    publishApprovalsService: {
      createForCurrentPost: vi.fn().mockResolvedValue({ id: 'approval-2' }),
      invalidatePost,
    },
  } as unknown as PostGroupTargetOperationDependencies;

  return {
    invalidatePost,
    queuedReplies: () =>
      table.rows
        .filter((row) => row.parentId === 'target-1' && !row.isDeleted)
        .map((row) => row.description),
    target,
    update: (attachments: unknown[]) =>
      updatePostGroupTarget(
        {
          body: { attachments },
          groupId: 'release-1',
          organizationId: 'org-1',
          targetId: 'target-1',
          userId: 'user-1',
        },
        dependencies,
      ),
  };
}

describe("editing one channel's replies", () => {
  it('replaces the stored and the queued replies, and approves the new version', async () => {
    const { invalidatePost, queuedReplies, target, update } = build();
    const next = {
      body: 'Make yours: genfeed.ai/christmas',
      kind: ReleaseAttachmentKind.COMMENT,
    };

    await update([next]);

    expect(target.targetAttachments).toEqual([expect.objectContaining(next)]);
    expect(queuedReplies()).toEqual([next.body]);
    expect(invalidatePost).toHaveBeenCalled();
  });

  it('clears them with an empty list', async () => {
    const { queuedReplies, target, update } = build();

    await update([]);

    expect(target.targetAttachments).toEqual([]);
    expect(queuedReplies()).toEqual([]);
  });

  it('refuses a reply that repeats the link of a release-wide one', async () => {
    const { update } = build({
      releaseAttachments: [
        {
          body: 'Make yours: genfeed.ai/christmas',
          kind: ReleaseAttachmentKind.THREAD,
        },
      ],
    });

    await expect(update([OLD_COMMENT])).rejects.toThrow(BadRequestException);
  });

  it('refuses to change the replies of a published post', async () => {
    const { queuedReplies, target, update } = build({
      state: TargetExecutionState.PUBLISHED,
    });

    await expect(update([])).rejects.toThrow(ConflictException);
    expect(target.targetAttachments).toEqual([OLD_COMMENT]);
    expect(queuedReplies()).toEqual([OLD_COMMENT.body]);
  });
});
