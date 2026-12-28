import { scopedWhere } from '@api/index';
import {
  BillingAccountMemberRole,
  BillingAccountStatus,
  billingAccountRoleSatisfies,
  MemberRole,
  parseBillingAccountMemberRole,
} from '@genfeedai/contracts';
import type { IBillingAccountCapabilities } from '@genfeedai/contracts/interfaces';
import type { Prisma } from '@genfeedai/prisma';
import { traced } from '@libs/tracing/traced';

export const findBillingRole = traced(
  'findBillingRole',
  async (
    prisma: Pick<Prisma.TransactionClient, 'billingAccountMember'>,
    billingAccountId: string,
    userId: string,
  ): Promise<BillingAccountMemberRole | null> => {
    const member = await prisma.billingAccountMember.findFirst({
      where: { billingAccountId, isDeleted: false, userId },
      select: { role: true },
    });
    return parseBillingAccountMemberRole(member?.role);
  },
);

export const isOwnerOrAdmin = traced(
  'isOwnerOrAdmin',
  async (
    prisma: Pick<Prisma.TransactionClient, 'member'>,
    organizationId: string,
    userId: string,
  ): Promise<boolean> => {
    const member = await prisma.member.findFirst({
      select: { role: { select: { key: true } } },
      where: scopedWhere(organizationId, { isActive: true, userId }),
    });
    const roleKey = member?.role.key;
    return roleKey === MemberRole.OWNER || roleKey === MemberRole.ADMIN;
  },
);

/** Owners and admins of the workspace may pay without a billing role. */
export function billingAccountCapabilities(
  role: BillingAccountMemberRole | null,
  status: BillingAccountStatus,
  isWorkspaceManager: boolean,
): IBillingAccountCapabilities {
  const canAdmin = billingAccountRoleSatisfies(
    role,
    BillingAccountMemberRole.ADMINISTRATOR,
  );
  const canOwn = billingAccountRoleSatisfies(
    role,
    BillingAccountMemberRole.OWNER,
  );
  const isUsable =
    status === BillingAccountStatus.ACTIVE ||
    status === BillingAccountStatus.UNPROVISIONED;
  return {
    canCheckout: (canAdmin || isWorkspaceManager) && isUsable,
    canDetachOrganization: canOwn,
    canLinkOrganization: canOwn,
    canManageBudgets: canAdmin,
    canManageMembers: canOwn,
    canOpenPortal: canAdmin && status === BillingAccountStatus.ACTIVE,
  };
}
