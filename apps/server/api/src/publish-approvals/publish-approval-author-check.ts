import type { PublishApprovalContractCodec } from '@api/publish-approvals/publish-approval-contract.codec';
import { PUBLISH_APPROVER_ROLES } from '@api/publish-approvals/publish-approver-roles';
import type { ServerPrisma } from '@api/server.dependencies';
import { scopedWhere } from '@api/tenancy/scoped-where';
import { traced } from '@libs/tracing/traced';
import { ForbiddenException } from '@nestjs/common';

/**
 * Refuses an approval by the post's own author when someone else in the
 * organization could approve it (#8602). A workspace where the author is the
 * only owner, admin or creator keeps working: there is no one else to ask. A
 * post that does not exist is left to the approval itself to report.
 */
export const assertApproverIsNotAuthor = traced(
  'assertApproverIsNotAuthor',
  async (
    prisma: Pick<ServerPrisma, 'member' | 'post'>,
    codec: Pick<PublishApprovalContractCodec, 'parseCreateInput'>,
    params: { actorUserId: string; body: unknown; organizationId: string },
  ): Promise<void> => {
    const { postId } = codec.parseCreateInput(params.body);
    const post = await prisma.post.findFirst({
      select: { userId: true },
      where: scopedWhere(params.organizationId, {
        id: postId,
        isDeleted: false,
      }),
    });
    if (!post || post.userId !== params.actorUserId) {
      return;
    }

    const otherApprover = await prisma.member.findFirst({
      select: { id: true },
      where: scopedWhere(params.organizationId, {
        isActive: true,
        isDeleted: false,
        role: { key: { in: [...PUBLISH_APPROVER_ROLES] } },
        userId: { not: params.actorUserId },
      }),
    });
    if (otherApprover) {
      throw new ForbiddenException(
        'The author of a post cannot approve it; ask another owner, admin or creator.',
      );
    }
  },
);
