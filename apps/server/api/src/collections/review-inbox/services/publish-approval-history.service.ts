import type {
  ReviewInboxListInput,
  ReviewInboxViewerAccess,
} from '@api/collections/review-inbox/review-inbox.types';
import { resolveAllowedBrandIds } from '@api/collections/review-inbox/utils/review-inbox-brand-scope.util';
import { PublishApprovalContractCodec } from '@api/publish-approvals/publish-approval-contract.codec';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { scopedWhere } from '@api/tenancy/scoped-where';
import { readPublishApprovalMethod } from '@genfeedai/contracts';
import type { IPublishApprovalHistoryItem } from '@genfeedai/contracts/interfaces';
import { Traced } from '@libs/tracing/traced';
import { Injectable } from '@nestjs/common';

const PUBLISH_APPROVAL_HISTORY_LIMIT = 20;
const POST_LABEL_MAX_LENGTH = 120;

/**
 * The latest publish approvals, read from the approval each publish already
 * mints, so a post an agent published on a reported yes leaves the same trace
 * as one approved in the app (#12622).
 */
@Injectable()
@Traced()
export class PublishApprovalHistoryService {
  private readonly codec = new PublishApprovalContractCodec();

  constructor(private readonly prisma: PrismaService) {}

  async listRecent(
    input: ReviewInboxListInput,
    access: ReviewInboxViewerAccess,
  ): Promise<IPublishApprovalHistoryItem[]> {
    const brandIds = resolveAllowedBrandIds(
      input.brandId ?? null,
      access.brandIds,
    );
    const rows = await this.prisma.publishApproval.findMany({
      include: {
        actorUser: { select: { email: true, firstName: true, lastName: true } },
        brand: { select: { label: true } },
        post: { select: { description: true, label: true } },
      },
      orderBy: { createdAt: 'desc' },
      take: PUBLISH_APPROVAL_HISTORY_LIMIT,
      where: {
        organizationId: input.organizationId,
        brandId: brandIds ? { in: brandIds } : undefined,
        post: { is: scopedWhere(input.organizationId) },
      },
    });

    return rows.map((row) => {
      const approval = this.codec.toInterface(row);
      const actorName = [row.actorUser.firstName, row.actorUser.lastName]
        .filter(Boolean)
        .join(' ');
      return {
        actorLabel: actorName || row.actorUser.email || null,
        approvedAt: approval.createdAt,
        brandId: row.brandId,
        brandLabel: row.brand.label,
        id: row.id,
        method: readPublishApprovalMethod(approval.provenance),
        platforms: [
          ...new Set(approval.destinations.map(({ platform }) => platform)),
        ],
        postId: row.postId,
        postLabel: (row.post.label || row.post.description).slice(
          0,
          POST_LABEL_MAX_LENGTH,
        ),
        scheduledAt:
          approval.scheduleIntent.kind === 'scheduled'
            ? approval.scheduleIntent.scheduledAt
            : null,
        status: approval.status,
      };
    });
  }
}
