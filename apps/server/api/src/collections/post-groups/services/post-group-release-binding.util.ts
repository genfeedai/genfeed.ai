import type { SchedulerTx } from '@api/collections/post-groups/services/post-group.types';
import { NotFoundException } from '@api/exceptions/not-found.exception';
import type { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { scopedWhere } from '@api/tenancy/scoped-where';
import {
  CredentialPlatform,
  PostCategory,
  TargetExecutionState,
} from '@genfeedai/contracts';
import { withInstagramPlacement } from '@genfeedai/contracts/api-types/contracts/instagram-publishing.contract';
import type { Prisma } from '@genfeedai/prisma';
import { traced } from '@libs/tracing/traced';

/** Aborts the binding transaction when another caller bound the root first. */
export class ReleaseBindingLostError extends Error {
  constructor() {
    super('Post was bound to a release by a concurrent request');
    this.name = 'ReleaseBindingLostError';
  }
}

export function buildReleaseMedia(post: {
  category: string;
  ingredients: readonly { id: string }[];
}): { assetId: string; kind: 'image' | 'video'; order: number }[] {
  const kind =
    post.category === PostCategory.VIDEO || post.category === PostCategory.REEL
      ? 'video'
      : 'image';
  return post.ingredients.map((ingredient, order) => ({
    assetId: ingredient.id,
    kind,
    order,
  }));
}

/**
 * Gives an Instagram draft the placement Instagram requires. A draft written
 * outside the composer (onboarding, the agent, the API) has none, and nothing
 * on its page asks for one. An approval covers the settings, so an approved
 * post keeps the ones it was approved with.
 */
export const ensureInstagramPlacement = traced(
  'ensureInstagramPlacement',
  async (
    db: Pick<PrismaService, 'post'>,
    organizationId: string,
    post: {
      category: string;
      id: string;
      ingredients: readonly { id: string }[];
      platform: string | null;
      targetSettings: Prisma.JsonValue;
    },
  ): Promise<void> => {
    if (post.platform !== CredentialPlatform.INSTAGRAM) return;
    const settings = (post.targetSettings ?? {}) as Prisma.JsonObject;
    const media = buildReleaseMedia(post);
    const placed = withInstagramPlacement(
      settings,
      media.length === 1 && media[0]?.kind === 'video',
    );
    if (placed === settings) return;
    await db.post.updateMany({
      data: { targetSettings: placed as Prisma.InputJsonObject },
      where: scopedWhere(organizationId, {
        id: post.id,
        publishApprovalId: null,
        targetExecutionState: TargetExecutionState.DRAFT,
      }),
    });
  },
);

/**
 * Compare-and-set on the groupId the caller read: if a concurrent caller bound
 * the root first this throws, so the surrounding transaction rolls back and
 * the group created for the loser never survives as an orphan release.
 */
export async function bindPostToRelease(
  tx: SchedulerTx,
  organizationId: string,
  post: { groupId?: string | null; id: string },
  groupId: string,
): Promise<void> {
  const bound = await tx.post.updateMany({
    data: { groupId },
    where: scopedWhere(organizationId, {
      groupId: post.groupId ?? null,
      id: post.id,
    }),
  });
  if (bound.count === 0) {
    throw new ReleaseBindingLostError();
  }
}

/** The release the winning caller bound to the post. */
export async function findBoundGroupId(
  db: Pick<PrismaService, 'post'>,
  organizationId: string,
  postId: string,
): Promise<string> {
  const winner = await db.post.findFirst({
    select: { groupId: true },
    where: scopedWhere(organizationId, { id: postId }),
  });
  if (!winner?.groupId) {
    throw new NotFoundException('Post', postId);
  }
  return winner.groupId;
}
