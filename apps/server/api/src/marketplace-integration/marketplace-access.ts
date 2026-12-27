import { isHeldToAssignedBrands } from '@api/authorization/brand-access/held-to-assigned-brands.util';
import type { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { scopedWhere } from '@api/tenancy/scoped-where';
import { MemberRole } from '@genfeedai/contracts';
import { ForbiddenException } from '@nestjs/common';

export function managesMarketplace(role: string) {
  return role === MemberRole.OWNER || role === MemberRole.ADMIN;
}

/** Also used for the absent requester, who is not covered by the caller's guards. */
export async function marketplaceAccess(
  prisma: Pick<PrismaService, 'member'>,
  organizationId: string,
  userId: string,
) {
  if (!userId) throw new ForbiddenException('Active membership required');
  const member = await prisma.member.findFirst({
    where: scopedWhere(organizationId, { isActive: true, userId }),
    select: {
      brands: {
        where: scopedWhere(organizationId),
        select: { id: true },
        take: 1,
      },
      organization: {
        select: {
          isDeleted: true,
          settings: { select: { isMarketplaceMemberPurchaseEnabled: true } },
        },
      },
      role: { select: { key: true, isDeleted: true } },
      user: {
        select: {
          banned: true,
          isDeleted: true,
          name: true,
          firstName: true,
          handle: true,
        },
      },
    },
  });
  if (
    !member ||
    member.organization.isDeleted ||
    member.role.isDeleted ||
    member.user.isDeleted ||
    member.user.banned ||
    (!member.brands.length && isHeldToAssignedBrands(member.role.key, 0))
  ) {
    throw new ForbiddenException(
      'An active workspace membership with access is required.',
    );
  }
  const canManage = managesMarketplace(member.role.key);
  // Match the global read-only guard for the requester as well as the caller.
  if (
    !canManage &&
    member.role.key !== MemberRole.CREATOR &&
    member.role.key !== MemberRole.USER
  ) {
    throw new ForbiddenException(
      'This role cannot add marketplace items to the workspace.',
    );
  }
  const membersCanBuy =
    member.organization.settings?.isMarketplaceMemberPurchaseEnabled === true;
  return {
    canBuy: canManage || membersCanBuy,
    canManage,
    name:
      member.user.name?.trim() ||
      member.user.firstName?.trim() ||
      member.user.handle,
  };
}
