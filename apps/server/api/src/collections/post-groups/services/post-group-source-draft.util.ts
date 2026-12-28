import type { SchedulerTx } from '@api/collections/post-groups/services/post-group.types';
import { MAX_ATTACHMENT_POSTS_PER_TARGET } from '@api/collections/post-groups/services/post-group-attachment-posts.util';
import { FIRST_COMMENT_LABEL } from '@api/collections/posts/services/post-first-comment.util';
import { scopedWhere } from '@api/index';
import {
  parsePlatform,
  ReleaseAttachmentKind,
  TargetExecutionState,
} from '@genfeedai/contracts';
import type {
  CreateReleaseGroupInput,
  ReleaseAttachmentInput,
} from '@genfeedai/contracts/api-types/contracts/scheduler.contract';
import { traced } from '@libs/tracing/traced';
import { BadRequestException } from '@nestjs/common';

/**
 * A release made from a saved draft replaces it. Creating the release writes
 * new posts, so without this the draft stays in the library beside the release
 * as a second, unscheduled copy of the same content. Only a root draft of the
 * same brand that no release owns is retired; anything else is refused, so the
 * caller learns the draft was not the one it meant.
 *
 * The comments and replies saved under the draft are retired with it and
 * returned, so the release can publish them: left behind they would be drafts
 * of a deleted post, and the release would go live without them.
 */
export const retireSourceDraft = traced(
  'retireSourceDraft',
  async (
    tx: SchedulerTx,
    organizationId: string,
    brandId: string | null,
    draftPostId: string,
  ): Promise<ReleaseAttachmentInput[]> => {
    const retired = await tx.post.updateMany({
      data: { isDeleted: true },
      where: scopedWhere(organizationId, {
        ...(brandId ? { brandId } : {}),
        groupId: null,
        id: draftPostId,
        isDeleted: false,
        parentId: null,
        publishedAt: null,
        status: 'draft',
        targetExecutionState: TargetExecutionState.DRAFT,
      }),
    });
    if (retired.count !== 1) {
      throw new BadRequestException(
        `draftPostId ${draftPostId} is not a draft of this brand that is free to replace. Pass the id of an unscheduled draft post, or leave draftPostId out.`,
      );
    }

    const saved = await tx.post.findMany({
      orderBy: [{ order: 'asc' }, { createdAt: 'asc' }],
      select: {
        description: true,
        id: true,
        ingredientLinks: { select: { ingredientId: true }, take: 1 },
        label: true,
        platform: true,
      },
      // One more than a release can carry, so the limit refuses a longer thread.
      take: MAX_ATTACHMENT_POSTS_PER_TARGET + 1,
      where: scopedWhere(organizationId, { parentId: draftPostId }),
    });
    if (saved.length === 0) return [];
    if (saved.some((child) => child.ingredientLinks.length > 0)) {
      throw new BadRequestException(
        `draftPostId ${draftPostId} has a reply with its own media, which a release cannot carry. Schedule that draft in Genfeed instead.`,
      );
    }
    await tx.post.updateMany({
      data: { isDeleted: true },
      where: scopedWhere(organizationId, { parentId: draftPostId }),
    });

    const attachments: ReleaseAttachmentInput[] = [];
    for (const { description, label, platform } of saved) {
      if (!description?.trim()) continue;
      attachments.push({
        body: description,
        kind:
          label === FIRST_COMMENT_LABEL
            ? ReleaseAttachmentKind.COMMENT
            : ReleaseAttachmentKind.THREAD,
        platform: parsePlatform(platform),
      });
    }
    return attachments;
  },
);

/**
 * The release request with the follow-ups its source draft had. Comments or
 * replies written in the request itself replace the saved ones.
 */
export function withSavedFollowUps(
  input: CreateReleaseGroupInput,
  saved: ReleaseAttachmentInput[],
): CreateReleaseGroupInput {
  const own = [
    ...(input.attachments ?? []),
    ...input.targets.flatMap((target) => target.attachments ?? []),
  ];
  if (
    saved.length === 0 ||
    own.some(({ kind }) => kind !== ReleaseAttachmentKind.SIGNATURE)
  ) {
    return input;
  }
  return { ...input, attachments: [...(input.attachments ?? []), ...saved] };
}
