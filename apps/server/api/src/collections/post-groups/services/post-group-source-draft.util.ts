import type { SchedulerTx } from '@api/collections/post-groups/services/post-group.types';
import { scopedWhere } from '@api/index';
import { TargetExecutionState } from '@genfeedai/contracts';
import { traced } from '@libs/tracing/traced';
import { BadRequestException } from '@nestjs/common';

/**
 * A release made from a saved draft replaces it. Creating the release writes
 * new posts, so without this the draft stays in the library beside the release
 * as a second, unscheduled copy of the same content. Only a root draft of the
 * same brand that no release owns is retired; anything else is refused, so the
 * caller learns the draft was not the one it meant.
 */
export const retireSourceDraft = traced(
  'retireSourceDraft',
  async (
    tx: SchedulerTx,
    organizationId: string,
    brandId: string | null,
    draftPostId: string,
  ): Promise<void> => {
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
  },
);
