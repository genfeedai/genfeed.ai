import {
  findBillingRole,
  isOwnerOrAdmin,
} from '@api/collections/billing-accounts/services/billing-role.util';
import { marketplaceAccess } from '@api/marketplace-integration/marketplace-access';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import {
  BillingAccountMemberRole,
  billingAccountRoleSatisfies,
} from '@genfeedai/contracts';
import { Traced } from '@libs/tracing/traced';
import {
  ConflictException,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';

const OWNER_OR_ADMIN_MESSAGE =
  'An owner or admin of this workspace can do this.';

/** Decides who may spend an organization's money or credits. */
@Traced()
@Injectable()
export class BillingPayerService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * A direct purchase follows the workspace switch. An approval always requires
   * a manager and a requester who still has access and still needs permission.
   */
  async requirePurchaser(
    organizationId: string,
    userId: string,
    requesterId?: string,
  ): Promise<void> {
    const actor = await marketplaceAccess(this.prisma, organizationId, userId);
    if (requesterId) {
      if (!actor.canManage)
        throw new ForbiddenException(OWNER_OR_ADMIN_MESSAGE);
      const requester = await marketplaceAccess(
        this.prisma,
        organizationId,
        requesterId,
      );
      if (requester.canBuy) {
        throw new ConflictException('This member can now buy directly.');
      }
    } else if (!actor.canBuy) {
      throw new ForbiddenException(OWNER_OR_ADMIN_MESSAGE);
    }
  }

  /**
   * Who may pay for an organization's plan and credits: its owners and admins,
   * and whoever administers its billing account. Paying gives no billing role,
   * so the portal and invoices stay with those who have one.
   */
  async requirePayer(input: {
    billingAccountId: string | null | undefined;
    organizationId: string;
    userId: string;
  }): Promise<void> {
    const { billingAccountId, organizationId, userId } = input;
    if (await isOwnerOrAdmin(this.prisma, organizationId, userId)) return;
    if (
      !billingAccountId ||
      !(await this.canAdminister(billingAccountId, userId))
    ) {
      throw new ForbiddenException(OWNER_OR_ADMIN_MESSAGE);
    }
  }

  /** Whether somebody may change how an account pays, not only pay for it. */
  async canAdminister(
    billingAccountId: string,
    userId: string,
  ): Promise<boolean> {
    return billingAccountRoleSatisfies(
      await findBillingRole(this.prisma, billingAccountId, userId),
      BillingAccountMemberRole.ADMINISTRATOR,
    );
  }
}
