import { BrandAccessService } from '@api/authorization/brand-access/brand-access.service';
import type { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { scopedWhere } from '@api/tenancy/scoped-where';
import { isCloudDeployment } from '@genfeedai/config';
import type { Prisma } from '@genfeedai/prisma';
import { traced } from '@libs/tracing/traced';
import { ForbiddenException } from '@nestjs/common';

/**
 * Refuses publishing to a brand the actor is not assigned to today (hosted
 * only). Someone who is no longer a member is left to the organization
 * authorization check that runs before a publish.
 */
export const assertActorPublishesBrand = traced(
  'assertActorPublishesBrand',
  async (
    prisma: Prisma.TransactionClient,
    scope: { actorUserId: string; brandId: string; organizationId: string },
  ): Promise<void> => {
    if (!isCloudDeployment()) return;
    const member = await prisma.member.findFirst({
      select: { id: true },
      where: scopedWhere(scope.organizationId, {
        isActive: true,
        userId: scope.actorUserId,
      }),
    });
    if (!member) return;
    await new BrandAccessService(
      prisma as unknown as PrismaService,
    ).assertDistribution(
      { organizationId: scope.organizationId, userId: scope.actorUserId },
      scope.brandId,
      prisma,
    );
  },
);

/**
 * Judged at send time for a reply or direct message that goes out without a
 * publish approval (hosted only): the person it is sent for must be a member
 * assigned the brand. A send with no such person or no brand is refused unless
 * that member reaches every brand.
 */
export const assertSenderPublishesBrand = traced(
  'assertSenderPublishesBrand',
  async (
    prisma: PrismaService | undefined,
    scope: {
      actorUserId: string | null | undefined;
      brandId: string | null | undefined;
      organizationId: string;
    },
  ): Promise<void> => {
    if (!isCloudDeployment()) return;
    if (!prisma) throw new ForbiddenException('Brand access denied');
    await new BrandAccessService(prisma).assertDistribution(
      {
        organizationId: scope.organizationId,
        userId: scope.actorUserId ?? '',
      },
      scope.brandId ?? '',
    );
  },
);

/**
 * Judged when a delivery claims an approval: its approver must still belong to
 * the organization and, hosted, still be assigned the brand. A refusal
 * invalidates the approval.
 */
export const assertApproverStillAuthorized = traced(
  'assertApproverStillAuthorized',
  async (
    prisma: Pick<PrismaService, 'member' | 'organization'>,
    approval: { actorUserId: string; brandId: string; organizationId: string },
    invalidate: (reason: string) => Promise<void>,
  ): Promise<void> => {
    const [member, organization] = await Promise.all([
      prisma.member.findFirst({
        select: { id: true },
        where: scopedWhere(approval.organizationId, {
          isActive: true,
          userId: approval.actorUserId,
        }),
      }),
      prisma.organization.findFirst({
        select: { userId: true },
        where: { id: approval.organizationId, isDeleted: false },
      }),
    ]);
    if (!member && organization?.userId !== approval.actorUserId) {
      await invalidate(
        'The approving actor is no longer authorized for the organization.',
      );
      throw new ForbiddenException(
        'Publish approver is no longer authorized for the organization.',
      );
    }
    try {
      await assertActorPublishesBrand(
        prisma as unknown as Prisma.TransactionClient,
        approval,
      );
    } catch (error: unknown) {
      if (error instanceof ForbiddenException) {
        await invalidate(
          'The approving actor is no longer assigned to this brand.',
        );
      }
      throw error;
    }
  },
);

/** Who approved the latest publish of a post: whose schedule a repeat of it is. */
export const readPublishApproverId = traced(
  'readPublishApproverId',
  async (
    prisma: Pick<Prisma.TransactionClient, 'publishApproval'>,
    organizationId: string,
    postId: string,
  ): Promise<string | undefined> => {
    const approval = await prisma.publishApproval.findFirst({
      orderBy: { createdAt: 'desc' },
      select: { actorUserId: true },
      where: { organizationId, postId },
    });
    return approval?.actorUserId;
  },
);
