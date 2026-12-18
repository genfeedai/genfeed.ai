import type { ApprovalPost } from '@api/publish-approvals/publish-approval-contract.codec';
import { findApprovalPostOrThrow } from '@api/publish-approvals/publish-approval-lookup';
import type { IPublishApprovalMediaPreparer } from '@api/services/channel-video/channel-video.types';
import type { IPublishApprovalDestination } from '@genfeedai/contracts/interfaces';
import type { Prisma } from '@genfeedai/prisma';
import { traced } from '@libs/tracing/traced';

/**
 * Swaps in the media converted for the post's channel before the approval pins
 * the post's content, and returns the post as it then stands.
 */
export const prepareApprovalMedia = traced(
  'prepareApprovalMedia',
  async (params: {
    client: Pick<Prisma.TransactionClient, 'post'>;
    destinations: readonly IPublishApprovalDestination[];
    post: ApprovalPost;
    preparer: IPublishApprovalMediaPreparer | undefined;
    request: { actorUserId: string; transaction?: Prisma.TransactionClient };
  }): Promise<ApprovalPost> => {
    const { post } = params;
    const [destination] = params.destinations;
    if (!params.preparer || !destination) {
      return post;
    }
    const isChanged = await params.preparer.preparePostMedia({
      actorUserId: params.request.actorUserId,
      assetIds: post.ingredients.map(({ id }) => id),
      brandId: post.brandId,
      credentialId: destination.credentialId,
      organizationId: post.organizationId,
      platform: destination.platform,
      postId: post.id,
      transaction: params.request.transaction,
    });
    return isChanged
      ? findApprovalPostOrThrow(
          params.client.post,
          post.organizationId,
          post.id,
        )
      : post;
  },
);
