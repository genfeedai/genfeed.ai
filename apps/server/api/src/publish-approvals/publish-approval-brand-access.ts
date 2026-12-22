import { BrandAccessService } from '@api/authorization/brand-access/brand-access.service';
import type { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { scopedWhere } from '@api/tenancy/scoped-where';
import { isCloudDeployment } from '@genfeedai/config';
import type { Prisma } from '@genfeedai/prisma';
import { traced } from '@libs/tracing/traced';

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
